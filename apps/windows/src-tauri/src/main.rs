#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod archive;
mod backfill;
mod background;
mod cli;
mod devices;
#[cfg(windows)]
mod job;
mod keepalive;
mod migration;
mod registry;
mod sources;
mod updates;

use serde_json::Value;

#[tauri::command]
async fn detect_sources() -> sources::Detected {
    tauri::async_runtime::spawn_blocking(sources::detect)
        .await
        .unwrap_or_default()
}

/// "Keep WSL awake" on or off (see `keepalive`). Called again every few seconds while it is on,
/// so a distribution that was shut down gets its keeping process back.
#[tauri::command]
async fn set_wsl_keepalive(enabled: bool) {
    keepalive::want(enabled);
    let _ = tauri::async_runtime::spawn_blocking(keepalive::ensure).await;
}

/// Run the CLI for one source and return its JSON report.
/// `distro` is `None` for native Windows, or a WSL distribution name.
#[tauri::command]
async fn load_usage(
    distro: Option<String>,
    offline: bool,
    quotas: bool,
    since: Option<String>,
    until: Option<String>,
    agents: Option<Vec<String>>,
    folders: Option<cli::ExtraFolders>,
) -> Result<Value, String> {
    let scope = cli::Scope {
        since,
        until,
        agents: agents.unwrap_or_default(),
        folders: folders.unwrap_or_default(),
    };
    tauri::async_runtime::spawn_blocking(move || {
        cli::run_summary(distro.as_deref(), offline, quotas, &scope)
    })
    .await
    .map_err(|error| error.to_string())?
}

/// Whether `path` holds the data of `harness` ("claude" or "codex"), for an extra folder chosen in
/// the settings. Run apart: a folder on a network share that does not answer must not freeze the app.
#[tauri::command]
async fn check_data_folder(harness: String, path: String) -> bool {
    tauri::async_runtime::spawn_blocking(move || cli::holds_data(&harness, &path))
        .await
        .unwrap_or(false)
}

/// Whether `path` can be added as another device of `kind` ("windows" or "hermes"); the error is
/// a code the page words (`devices.rs`). Run apart, like `check_data_folder`.
#[tauri::command]
async fn check_device_folder(kind: String, path: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        devices::check_folder(&kind, &path, &archive::data_directory())
    })
    .await
    .map_err(|error| error.to_string())?
}

/// The archive files another AI Usage Radar left in `folder`, with the date of the copy.
#[tauri::command]
async fn read_device_files(folder: String) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || devices::read_files(&folder))
        .await
        .map_err(|error| error.to_string())?
}

/// A scan of the Hermes copy in `folder`: `{ report, copiedAt }`, the date of the copy in ms.
#[tauri::command]
async fn load_device_usage(
    folder: String,
    offline: bool,
    since: Option<String>,
    until: Option<String>,
) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let copied_at = devices::hermes_copied_at(&folder)?;
        let report = cli::run_device_summary(&folder, offline, since.as_deref(), until.as_deref())?;
        Ok(serde_json::json!({ "report": report, "copiedAt": copied_at }))
    })
    .await
    .map_err(|error| error.to_string())?
}

/// Live subscription limits (5-hour session and weekly) for one harness and source.
#[tauri::command]
async fn load_quota(harness: String, distro: Option<String>, force: bool) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || cli::run_quota(&harness, distro.as_deref(), force))
        .await
        .map_err(|error| error.to_string())?
}

/// Weekly Codex limit used per day, by surface and model, for one source (a list, maybe empty).
#[tauri::command]
async fn load_limit_usage(distro: Option<String>) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || cli::run_limit_usage(distro.as_deref()))
        .await
        .map_err(|error| error.to_string())?
}

/// Previously saved app data (quota history, report cache), or null when there is none.
#[tauri::command]
fn archive_read(name: String) -> Result<Option<Value>, String> {
    archive::read(&name)
}

#[tauri::command]
fn archive_write(name: String, value: Value) -> Result<(), String> {
    archive::write(&name, &value)
}

/// Codex limit history rebuilt from session logs modified since `since_ms`.
#[tauri::command]
async fn backfill_codex(
    distro: Option<String>,
    since_ms: i64,
) -> Result<Vec<backfill::BackfillSeries>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        backfill::codex_rate_limits_bounded(distro, since_ms)
    })
    .await
    .map_err(|error| error.to_string())?
}

/// Native message box, used when the web view cannot start and nothing else can be shown.
#[cfg(windows)]
fn show_error(message: &str) {
    #[link(name = "user32")]
    extern "system" {
        fn MessageBoxW(hwnd: *mut (), text: *const u16, caption: *const u16, kind: u32) -> i32;
    }
    const MB_OK_ICONERROR: u32 = 0x10;
    let wide = |text: &str| -> Vec<u16> { text.encode_utf16().chain(Some(0)).collect() };
    let (text, caption) = (wide(message), wide("AI Usage Radar"));
    // SAFETY: both buffers are NUL-terminated and outlive the call.
    unsafe {
        MessageBoxW(std::ptr::null_mut(), text.as_ptr(), caption.as_ptr(), MB_OK_ICONERROR);
    }
}

#[cfg(not(windows))]
fn show_error(message: &str) {
    eprintln!("{message}");
}

const WEBVIEW2_HELP: &str = "AI Usage Radar cannot start: the Microsoft Edge WebView2 component \
is missing or damaged.\n\nRepair it in Settings > Apps > Microsoft Edge WebView2 Runtime > Modify, \
or install it from:\nhttps://developer.microsoft.com/microsoft-edge/webview2/\n\n\
If an antivirus quarantined WebView2 files by mistake, restore them from its quarantine, \
then repair.";

const WEBVIEW2_HELP_FR: &str = "AI Usage Radar ne peut pas démarrer : le composant Microsoft Edge \
WebView2 est absent ou endommagé.\n\nRéparez-le dans Paramètres > Applications > Microsoft Edge \
WebView2 Runtime > Modifier, ou installez-le depuis :\nhttps://developer.microsoft.com/microsoft-edge/webview2/\n\n\
Si un antivirus a mis par erreur des fichiers de WebView2 en quarantaine, restaurez-les depuis \
sa quarantaine, puis réparez.";

const STILL_COPYING: &str = "AI Usage Radar is still copying your data from Agent Burn Windows \
in another window. Try again in a moment.";

const STILL_COPYING_FR: &str = "AI Usage Radar copie encore vos données d'Agent Burn Windows dans \
une autre fenêtre. Réessayez dans un instant.";

/// Whether Windows is in French. The page is not running yet, so its language setting is unknown.
#[cfg(windows)]
fn windows_in_french() -> bool {
    #[link(name = "kernel32")]
    extern "system" {
        fn GetUserDefaultUILanguage() -> u16;
    }
    const LANG_FRENCH: u16 = 0x0C;
    // SAFETY: no arguments, returns a language identifier.
    unsafe { GetUserDefaultUILanguage() & 0x3FF == LANG_FRENCH }
}

#[cfg(not(windows))]
fn windows_in_french() -> bool {
    false
}

fn main() {
    updates::restore_temp_after_update();
    if tauri::webview_version().is_err() {
        show_error(if windows_in_french() { WEBVIEW2_HELP_FR } else { WEBVIEW2_HELP });
        std::process::exit(1);
    }
    let context = tauri::generate_context!();
    let identifier = context.config().identifier.clone();
    archive::set_identifier(&identifier);
    // Before the web view opens the data folder: the first launch after Agent Burn Windows
    // copies its data (settings and history). A failed copy leaves a fresh start. Starting with
    // Windows carries over with the data, once; never from the test build, as the startup entry
    // name is shared with the real app.
    let test_build = identifier.ends_with(".test");
    let carry_autostart = !test_build && migration::old_started_with_windows();
    if let Ok(migration::Outcome::StillCopying) =
        migration::copy_old_data(&archive::local_data(), &identifier, carry_autostart)
    {
        // Another launch has been copying for minutes: going on would open an empty data
        // folder under it and spoil its copy. That launch is the app.
        show_error(if windows_in_french() { STILL_COPYING_FR } else { STILL_COPYING });
        std::process::exit(0);
    }
    tauri::Builder::default()
        // A second launch only brings the existing window forward, unless it is a background one.
        .plugin(tauri_plugin_single_instance::init(|app, args, _cwd| {
            background::on_second_launch(app, args);
        }))
        // Updates come signed from the GitHub releases; the page checks and installs them.
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        // Opens the release notes and the repository in the browser (github.com only).
        .plugin(tauri_plugin_opener::init())
        // Picks the extra data folders in Settings (folders only, nothing is read or written by it).
        .plugin(tauri_plugin_dialog::init())
        .manage(background::CloseToTray::default())
        .on_window_event(|window, event| background::on_window_event(window, event))
        .setup(move |app| {
            // Leftovers of a run that was stopped mid-scan; off the startup path.
            std::thread::spawn(cli::clean_stale_temp);
            // The installers of earlier updates (see updates.rs).
            updates::clean_later();
            // Before anything can show the window (the tray's menu included).
            #[cfg(windows)]
            background::set_window_identity(app.handle());
            background::build_tray(app.handle())?;
            // Here, in the launch that goes on running: with two first launches, the one that
            // copied may be the one that leaves.
            let data = archive::data_directory();
            if let Some(step) = migration::autostart_pending(&data).filter(|_| !test_build) {
                background::carry_over_autostart(&data, step);
            }
            // The window starts hidden; a startup launch keeps it in the notification area,
            // unless the launch follows an update installed from the window.
            let after_update = archive::take_update_marker();
            if after_update || !background::started_in_background() {
                background::show_main(app.handle());
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            detect_sources,
            load_usage,
            check_data_folder,
            check_device_folder,
            read_device_files,
            load_device_usage,
            load_quota,
            load_limit_usage,
            archive_read,
            archive_write,
            backfill_codex,
            set_wsl_keepalive,
            background::set_close_to_tray,
            cli::set_claude_renew,
            background::set_restart_on_crash,
            background::get_autostart,
            background::set_autostart,
            background::set_tray_tooltip,
            background::set_tray_icon,
            background::set_app_logo,
            background::set_tray_labels,
            background::mark_update,
            background::quit_app,
            migration::old_app,
            migration::uninstall_old_app,
            updates::set_update_folder
        ])
        .run(context)
        .unwrap_or_else(|error| {
            // The page and its language setting are not there yet: both languages.
            show_error(&format!(
                "AI Usage Radar ne peut pas démarrer.\nAI Usage Radar cannot start.\n\n{error}"
            ));
            std::process::exit(1);
        });
}
