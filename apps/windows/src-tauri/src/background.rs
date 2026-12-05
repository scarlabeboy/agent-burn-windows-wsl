use std::{
    sync::{
        atomic::{AtomicBool, AtomicUsize, Ordering},
        Mutex, MutexGuard,
    },
    time::Duration,
};

use tauri::{
    image::Image,
    menu::{Menu, MenuItem, PredefinedMenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    include_image, AppHandle, Emitter, Manager, WebviewWindow, WindowEvent,
};

use crate::registry;

const TRAY_ID: &str = "main";
/// Passed by the Windows startup entry so the app opens in the notification area only.
pub const BACKGROUND_FLAG: &str = "--background";
/// The startup entry's name; the uninstaller removes it by this name (windows/hooks.nsh).
pub const STARTUP_ENTRY: &str = "AI Usage Radar";
/// How long the page gets to save its data and confirm (`quit_app`) before the process ends anyway.
const QUIT_GRACE: Duration = Duration::from_secs(5);
static QUITTING: AtomicBool = AtomicBool::new(false);
/// The logos of the colour themes. Aquamarine, the default, shows the exe's own blue icon.
const THEME_LOGOS: [(&str, Image<'static>); 5] = [
    ("amber", include_image!("../src/assets/logo/amber-128.png")),
    ("emerald", include_image!("../src/assets/logo/emerald-128.png")),
    ("amethyst", include_image!("../src/assets/logo/amethyst-128.png")),
    ("ruby", include_image!("../src/assets/logo/ruby-128.png")),
    ("graphite", include_image!("../src/assets/logo/graphite-128.png")),
];
/// The current theme's place in `THEME_LOGOS`, or past its end for the blue icon.
static THEME_LOGO: AtomicUsize = AtomicUsize::new(usize::MAX);
/// Whether the tray shows the logo rather than a quota, so a theme change redraws it.
static TRAY_LOGO: AtomicBool = AtomicBool::new(true);
/// Windows truncates longer tooltips.
const MAX_TOOLTIP_CHARS: usize = 120;

/// Whether closing the window keeps the app running in the notification area.
#[derive(Default)]
pub struct CloseToTray(AtomicBool);

fn main_window(app: &AppHandle) -> Option<WebviewWindow> {
    app.get_webview_window("main")
}

pub fn show_main(app: &AppHandle) {
    if let Some(window) = main_window(app) {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}

/// Gives the window a taskbar identity of its own. Launched with a Start menu or desktop shortcut
/// that carries the app's identity, the window is tied to it and Windows shows the shortcut's blue
/// icon on its taskbar button, whatever `set_app_logo` sets; with its own, the button follows the
/// colour theme like the title bar. Set while the window is still hidden.
#[cfg(windows)]
pub fn set_window_identity(app: &AppHandle) {
    use std::mem::ManuallyDrop;
    use windows::{
        core::PWSTR,
        Win32::{
            Storage::EnhancedStorage::PKEY_AppUserModel_ID,
            System::{
                Com::StructuredStorage::{PROPVARIANT, PROPVARIANT_0, PROPVARIANT_0_0, PROPVARIANT_0_0_0},
                Variant::VT_LPWSTR,
            },
            UI::Shell::PropertiesSystem::{IPropertyStore, SHGetPropertyStoreForWindow},
        },
    };

    let Some(hwnd) = main_window(app).and_then(|window| window.hwnd().ok()) else {
        return;
    };
    let mut id: Vec<u16> = format!("{}.window", app.config().identifier)
        .encode_utf16()
        .chain(Some(0))
        .collect();
    // Points at `id`, which outlives it; never cleared, as Windows did not allocate the text.
    let value = ManuallyDrop::new(PROPVARIANT {
        Anonymous: PROPVARIANT_0 {
            Anonymous: ManuallyDrop::new(PROPVARIANT_0_0 {
                vt: VT_LPWSTR,
                wReserved1: 0,
                wReserved2: 0,
                wReserved3: 0,
                Anonymous: PROPVARIANT_0_0_0 { pwszVal: PWSTR(id.as_mut_ptr()) },
            }),
        },
    });
    // SAFETY: a live window of this process; the store copies the value before `id` is dropped.
    // A failure only leaves the blue icon on the taskbar button.
    unsafe {
        if let Ok(store) = SHGetPropertyStoreForWindow::<IPropertyStore>(hwnd) {
            let _ = store.SetValue(&PKEY_AppUserModel_ID, &*value);
        }
    }
}

/// The tray menu in the page's language; it starts in French until the page sends its words.
fn tray_menu(app: &AppHandle, open: &str, refresh: &str, quit: &str) -> tauri::Result<Menu<tauri::Wry>> {
    let open = MenuItem::with_id(app, "open", open, true, None::<&str>)?;
    let refresh = MenuItem::with_id(app, "refresh", refresh, true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", quit, true, None::<&str>)?;
    let separator = PredefinedMenuItem::separator(app)?;
    Menu::with_items(app, &[&open, &refresh, &separator, &quit])
}

/// Notification-area icon: click to open, menu to refresh quotas or quit.
pub fn build_tray(app: &AppHandle) -> tauri::Result<()> {
    let menu = tray_menu(app, "Open AI Usage Radar", "Refresh quotas", "Quit")?;

    let mut tray = TrayIconBuilder::with_id(TRAY_ID)
        .tooltip("AI Usage Radar")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id.as_ref() {
            "open" => show_main(app),
            "refresh" => {
                let _ = app.emit("tray-refresh", ());
            }
            "quit" => request_quit(app),
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                show_main(tray.app_handle());
            }
        });
    if let Some(icon) = logo(app) {
        tray = tray.icon(icon);
    }
    tray.build(app)?;
    Ok(())
}

/// Hide instead of closing when the user asked the app to stay in the notification area.
pub fn on_window_event(window: &tauri::Window, event: &WindowEvent) {
    if let WindowEvent::CloseRequested { api, .. } = event {
        let keep_running = window
            .app_handle()
            .state::<CloseToTray>()
            .0
            .load(Ordering::SeqCst);
        api.prevent_close();
        if keep_running {
            let _ = window.hide();
        } else {
            request_quit(window.app_handle());
        }
    }
}

/// Asks the page to save its archive; it answers with `quit_app` once saved. Should the page not
/// answer (stuck or crashed), the process ends after `QUIT_GRACE`.
fn request_quit(app: &AppHandle) {
    if QUITTING.swap(true, Ordering::SeqCst) {
        return;
    }
    let _ = app.emit("quit-requested", ());
    let handle = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(QUIT_GRACE);
        handle.exit(0);
    });
}

/// Set by the page right before it installs an update. The installer starts the app again with
/// the arguments it had, `--background` included: the marker shows the window anyway.
#[tauri::command]
pub fn mark_update(on: bool) -> Result<(), String> {
    crate::archive::mark_update(on)
}

/// The page saved its archive after `quit-requested`: the process can end.
#[tauri::command]
pub fn quit_app(app: AppHandle) {
    app.exit(0);
}

pub fn started_in_background() -> bool {
    in_background(std::env::args())
}

fn in_background(mut args: impl Iterator<Item = String>) -> bool {
    args.any(|argument| argument == BACKGROUND_FLAG)
}

/// A second launch while the app runs. A person opening the app again gets the window; a
/// launch in the background does not: after a Windows Update restart, Windows reopens the app
/// and its startup entry starts it too, and the second one must not pop the window up.
pub fn on_second_launch(app: &AppHandle, args: Vec<String>) {
    if !in_background(args.into_iter()) {
        show_main(app);
    }
}

#[tauri::command]
pub fn set_close_to_tray(state: tauri::State<CloseToTray>, enabled: bool) {
    state.0.store(enabled, Ordering::SeqCst);
}

/// Asks Windows to start the app again, in the notification area, after a crash or a hang, or
/// when an installer or Windows Update closed it. A "Quit" from the menu is never undone, and
/// Windows only does it for a run that lasted at least a minute.
#[tauri::command]
pub fn set_restart_on_crash(enabled: bool) {
    #[cfg(windows)]
    {
        #[link(name = "kernel32")]
        extern "system" {
            fn RegisterApplicationRestart(command_line: *const u16, flags: u32) -> i32;
            fn UnregisterApplicationRestart() -> i32;
        }
        let command_line: Vec<u16> = BACKGROUND_FLAG.encode_utf16().chain(Some(0)).collect();
        // SAFETY: the command line is NUL-terminated and Windows copies it during the call.
        unsafe {
            if enabled {
                RegisterApplicationRestart(command_line.as_ptr(), 0);
            } else {
                UnregisterApplicationRestart();
            }
        }
    }
    #[cfg(not(windows))]
    let _ = enabled;
}

// Async so the registry access never runs on the thread that draws the window: a slow
// write (an antivirus checking the startup entry) would otherwise freeze the interface.
#[tauri::command]
pub async fn get_autostart() -> Result<bool, String> {
    Ok(registry::starts_with_windows(STARTUP_ENTRY))
}

#[tauri::command]
pub async fn set_autostart(enabled: bool) -> Result<(), String> {
    let _guard = startup_entry_lock();
    let result = if enabled { enable_autostart() } else { disable_autostart() };
    if result.is_ok() {
        // The user's choice wins over a move from the old app still pending.
        crate::migration::only_old_entry_left(&crate::archive::data_directory());
    }
    result.map_err(|error| error.to_string())
}

/// Turns starting with Windows on, as Agent Burn Windows did, after its data was copied, and
/// takes the old app out of the startup programs, only once this entry is written so the user
/// keeps a start with Windows. Each step is noted as done in `data`; a failed one runs again
/// next launch, and turning on is never repeated once done.
pub fn carry_over_autostart(data: &std::path::Path, step: crate::migration::StartupMove) {
    use crate::migration;
    let _guard = startup_entry_lock();
    // Moved already, or the user turned the old entry off since: nothing left to carry over.
    if !migration::old_started_with_windows() {
        migration::clear_autostart_pending(data);
        return;
    }
    if step == migration::StartupMove::Full {
        if enable_autostart().is_err() {
            return;
        }
        migration::only_old_entry_left(data);
    }
    if migration::remove_old_autostart().is_ok() {
        migration::clear_autostart_pending(data);
    }
}

/// Held while the startup entry changes, so two changes never interleave.
static STARTUP_ENTRY_LOCK: Mutex<()> = Mutex::new(());

fn startup_entry_lock() -> MutexGuard<'static, ()> {
    STARTUP_ENTRY_LOCK.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
}

/// The current user's startup entry, written here rather than by a plugin: the plugin tried the
/// whole machine first and got it when the app ran as an administrator, where the uninstaller
/// and this switch no longer saw it.
fn enable_autostart() -> std::io::Result<()> {
    let exe = std::env::current_exe()?;
    registry::set_text(registry::RUN_KEY, STARTUP_ENTRY, &startup_command(&exe.display().to_string()))?;
    // An entry once turned off in the Task Manager would stay off.
    registry::delete(registry::STARTUP_APPROVED_KEY, STARTUP_ENTRY)
}

fn disable_autostart() -> std::io::Result<()> {
    registry::delete(registry::RUN_KEY, STARTUP_ENTRY)?;
    registry::delete(registry::STARTUP_APPROVED_KEY, STARTUP_ENTRY)
}

/// The exe in quotes: without them Windows tries `…\AI.exe` first, at the space in the path.
fn startup_command(exe: &str) -> String {
    format!("\"{exe}\" {BACKGROUND_FLAG}")
}

/// Quota summary shown when hovering the notification-area icon.
#[tauri::command]
pub fn set_tray_tooltip(app: AppHandle, text: String) {
    let text: String = text.chars().take(MAX_TOOLTIP_CHARS).collect();
    if let Some(tray) = app.tray_by_id(TRAY_ID) {
        let _ = tray.set_tooltip(Some(text));
    }
}

/// The remaining quota drawn by the page, as square RGBA bytes; none puts the logo back.
#[tauri::command]
pub fn set_tray_icon(app: AppHandle, rgba: Option<Vec<u8>>, size: u32) -> Result<(), String> {
    let Some(tray) = app.tray_by_id(TRAY_ID) else {
        return Ok(());
    };
    // The page draws 32 pixels; anything past this bound is not a tray picture.
    const MAX_SIZE: u32 = 256;
    let expected = (size <= MAX_SIZE).then(|| size as usize * size as usize * 4);
    let icon_is_logo = rgba.is_none();
    let icon = match rgba {
        Some(bytes) if Some(bytes.len()) == expected => Some(Image::new_owned(bytes, size, size)),
        Some(_) => return Err("The tray picture does not match its size.".into()),
        None => logo(&app),
    };
    TRAY_LOGO.store(icon_is_logo, Ordering::SeqCst);
    tray.set_icon(icon).map_err(|error| error.to_string())
}

/// The logo of the current colour theme, or the exe's blue icon.
fn logo(app: &AppHandle) -> Option<Image<'static>> {
    match THEME_LOGOS.get(THEME_LOGO.load(Ordering::SeqCst)) {
        Some((_, icon)) => Some(icon.clone()),
        None => app.default_window_icon().map(|icon| icon.clone().to_owned()),
    }
}

/// The colour theme chosen in the page. The title bar, the taskbar button (see
/// `set_window_identity`) and the tray logo follow it; the exe, Start menu and pinned taskbar
/// icons keep the blue one Windows reads from the exe, and a pinned app's button shows its pin's.
#[tauri::command]
pub fn set_app_logo(app: AppHandle, palette: String) -> Result<(), String> {
    let index = THEME_LOGOS.iter().position(|(name, _)| *name == palette);
    THEME_LOGO.store(index.unwrap_or(usize::MAX), Ordering::SeqCst);
    let Some(icon) = logo(&app) else {
        return Ok(());
    };
    // Each one is tried, so a failed title bar does not leave the tray on the old logo.
    let window = main_window(&app).map_or(Ok(()), |window| window.set_icon(icon.clone()));
    let tray = match app.tray_by_id(TRAY_ID) {
        Some(tray) if TRAY_LOGO.load(Ordering::SeqCst) => tray.set_icon(Some(icon)),
        _ => Ok(()),
    };
    window.and(tray).map_err(|error| error.to_string())
}

/// The words of the tray menu, sent by the page in its language.
#[tauri::command]
pub fn set_tray_labels(app: AppHandle, open: String, refresh: String, quit: String) -> Result<(), String> {
    let menu = tray_menu(&app, &open, &refresh, &quit).map_err(|error| error.to_string())?;
    if let Some(tray) = app.tray_by_id(TRAY_ID) {
        tray.set_menu(Some(menu)).map_err(|error| error.to_string())?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn args(list: &[&str]) -> impl Iterator<Item = String> {
        list.iter().map(|argument| argument.to_string()).collect::<Vec<_>>().into_iter()
    }

    #[test]
    fn only_a_background_launch_stays_hidden() {
        assert!(in_background(args(&[r"C:\app\ai-usage-radar.exe", "--background"])));
        assert!(!in_background(args(&[r"C:\app\ai-usage-radar.exe"])));
        assert!(!in_background(args(&[r"C:\app\ai-usage-radar.exe", "--backgroundx"])));
    }

    #[test]
    fn the_startup_entry_runs_this_exe_in_quotes_in_the_background() {
        assert_eq!(
            startup_command(r"C:\Users\me\AppData\Local\AI Usage Radar\ai-usage-radar.exe"),
            r#""C:\Users\me\AppData\Local\AI Usage Radar\ai-usage-radar.exe" --background"#
        );
    }
}
