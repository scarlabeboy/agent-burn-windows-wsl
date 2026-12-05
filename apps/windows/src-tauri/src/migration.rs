//! The move from Agent Burn Windows, this app's earlier name. A new name means a new install
//! folder, data folder and startup entry, so the old app stays installed next to this one. On
//! the first launch its data is copied here and starting with Windows carries over (the old
//! entry is removed, so only this app starts); the page
//! then offers to uninstall it, which the user confirms in its own uninstaller.

use std::{
    fs, io,
    path::{Path, PathBuf},
    time::{Duration, Instant},
};

use serde::Serialize;

use crate::registry;

/// Where Agent Burn Windows kept its data: `%LOCALAPPDATA%\<this>`.
const OLD_IDENTIFIER: &str = "dev.scarlabeboy.agent-burn-windows";
/// Its name in the installed programs and in the startup entries.
const OLD_PRODUCT: &str = "Agent Burn Windows";
/// This app's name, and its default install folder in `%LOCALAPPDATA%`.
const PRODUCT: &str = "AI Usage Radar";
/// Written in this app's data folder once all the old data is copied into it.
const COPIED_MARKER: &str = "copied-from-agent-burn-windows";
/// The web view's caches: WebView2 rebuilds them, and leaving them out shortens the copy.
const CACHE_FOLDERS: [&str; 5] = ["Cache", "Code Cache", "GPUCache", "GrShaderCache", "ShaderCache"];
/// Written with the copied data when starting with Windows is to move over to this app; the
/// launch that goes on running takes it, whichever one copied.
const AUTOSTART_PENDING: &str = "move-startup-entry";
/// The note's text once only the old app's entry is left to remove.
const OLD_ENTRY_ONLY: &[u8] = b"old-entry-only";
/// How long a launch waits for another one that is copying.
const LOCK_WAIT: Duration = Duration::from_secs(120);
/// ERROR_SHARING_VIOLATION and ERROR_LOCK_VIOLATION: a file another process holds.
const HELD: [i32; 2] = [32, 33];

/// What the first launch did with the old data.
#[derive(Debug, PartialEq, Eq)]
pub enum Outcome {
    /// Copied into this app's data folder.
    Done,
    /// Nothing to copy: no old data, or this app's folder is already there.
    Nothing,
    /// Another launch has been copying for minutes: this one must not open the data folder.
    StillCopying,
}

/// Copies the old data folder (settings in the web view's data, history in `archive`) to this
/// app's one, `local\identifier`, when that one does not exist yet. Through a temporary folder,
/// so a copy cut short is never taken for the data. The old folder is left as it is, as a
/// backup. `carry_autostart` leaves the note read by `autostart_pending`.
pub fn copy_old_data(local: &Path, identifier: &str, carry_autostart: bool) -> io::Result<Outcome> {
    copy_waiting(local, identifier, carry_autostart, LOCK_WAIT)
}

fn copy_waiting(local: &Path, identifier: &str, carry_autostart: bool, wait: Duration) -> io::Result<Outcome> {
    // Agent Burn Windows itself, and its test build, keep their own folder.
    if identifier.starts_with(OLD_IDENTIFIER) {
        return Ok(Outcome::Nothing);
    }
    let (old, new) = (local.join(OLD_IDENTIFIER), local.join(identifier));
    let lock_path = local.join(format!("{identifier}.copying.lock"));
    if new.exists() {
        // A lock file left by a launch that ended before removing it (it holds nothing).
        if lock_path.exists() {
            let _ = fs::remove_file(&lock_path);
        }
        return Ok(Outcome::Nothing);
    }
    if !old.is_dir() {
        return Ok(Outcome::Nothing);
    }
    // This runs before the app knows whether it is the only one: a second launch during the
    // copy waits for it here, then finds the folder copied, instead of starting on an empty one.
    let Some(lock) = wait_for_lock(&lock_path, wait)? else {
        // The other launch may have put its copy in place just before the end of the wait.
        return Ok(if new.exists() { Outcome::Nothing } else { Outcome::StillCopying });
    };
    let copied = if new.exists() {
        Ok(Outcome::Nothing)
    } else {
        copy_into(&old, &new, local, identifier, carry_autostart).map(|()| Outcome::Done)
    };
    drop(lock);
    let _ = fs::remove_file(&lock_path);
    copied
}

/// What is left of moving starting with Windows over from the old app.
#[derive(Debug, PartialEq, Eq)]
pub enum StartupMove {
    /// Turn it on here, then take the old app out.
    Full,
    /// This app's entry was written once (or set by the user since): only take the old app out,
    /// so a later "off" from the user is never undone.
    OldEntryOnly,
}

/// The note stays until `clear_autostart_pending`, once the move is done: a failed step is tried
/// again next launch.
pub fn autostart_pending(data: &Path) -> Option<StartupMove> {
    let note = fs::read(data.join(AUTOSTART_PENDING)).ok()?;
    Some(if note == OLD_ENTRY_ONLY { StartupMove::OldEntryOnly } else { StartupMove::Full })
}

/// Narrows a note still there to `OldEntryOnly`; writes none.
pub fn only_old_entry_left(data: &Path) {
    let note = data.join(AUTOSTART_PENDING);
    if note.is_file() {
        let _ = fs::write(note, OLD_ENTRY_ONLY);
    }
}

pub fn clear_autostart_pending(data: &Path) {
    let _ = fs::remove_file(data.join(AUTOSTART_PENDING));
}

fn copy_into(old: &Path, new: &Path, local: &Path, identifier: &str, carry_autostart: bool) -> io::Result<()> {
    let temporary = local.join(format!("{identifier}.copying"));
    if temporary.exists() {
        fs::remove_dir_all(&temporary)?;
    }
    let mut complete = true;
    let copied = copy_tree(old, &temporary, &mut complete)
        // Only a full copy says so: the page then tells the user the old data may go.
        .and_then(|()| if complete { fs::write(temporary.join(COPIED_MARKER), b"") } else { Ok(()) })
        // In the same folder, so it appears with the data, before any launch can look for it.
        .and_then(|()| if carry_autostart { fs::write(temporary.join(AUTOSTART_PENDING), b"") } else { Ok(()) })
        .and_then(|()| fs::rename(&temporary, new));
    if copied.is_err() {
        let _ = fs::remove_dir_all(&temporary);
    }
    copied
}

/// Every folder and file, links and the web view's caches left out. A file held by a running
/// Agent Burn Windows cannot be read: it is skipped and the copy is no longer `complete`. Any
/// other failure stops the copy.
fn copy_tree(from: &Path, to: &Path, complete: &mut bool) -> io::Result<()> {
    fs::create_dir_all(to)?;
    for entry in fs::read_dir(from)? {
        let entry = entry?;
        let kind = entry.file_type()?;
        let name = entry.file_name();
        let target = to.join(&name);
        if kind.is_dir() {
            let cache = CACHE_FOLDERS.iter().any(|cache| name.to_string_lossy().eq_ignore_ascii_case(cache));
            if !cache {
                copy_tree(&entry.path(), &target, complete)?;
            }
        } else if kind.is_file() {
            if let Err(error) = fs::copy(entry.path(), &target) {
                if !error.raw_os_error().is_some_and(|code| HELD.contains(&code)) {
                    return Err(error);
                }
                *complete = false;
                let _ = fs::remove_file(&target);
            }
        }
    }
    Ok(())
}

/// The lock file, opened for this process alone; Windows releases it when the process ends,
/// even in a crash. Waits while another launch holds it, up to `wait`: then `None`.
fn wait_for_lock(path: &Path, wait: Duration) -> io::Result<Option<fs::File>> {
    let start = Instant::now();
    loop {
        match open_alone(path) {
            Err(error) if error.raw_os_error().is_some_and(|code| HELD.contains(&code)) => {
                if start.elapsed() >= wait {
                    return Ok(None);
                }
                std::thread::sleep(Duration::from_millis(200));
            }
            result => return result.map(Some),
        }
    }
}

#[cfg(windows)]
fn open_alone(path: &Path) -> io::Result<fs::File> {
    use std::os::windows::fs::OpenOptionsExt;
    fs::OpenOptions::new().write(true).create(true).truncate(false).share_mode(0).open(path)
}

#[cfg(not(windows))]
fn open_alone(path: &Path) -> io::Result<fs::File> {
    fs::OpenOptions::new().write(true).create(true).truncate(false).open(path)
}

/// Whether this app's data came from Agent Burn Windows, so its old folder is only a backup.
pub fn data_was_copied(data: &Path) -> bool {
    data.join(COPIED_MARKER).is_file()
}

const UNINSTALL_KEY: &str = r"Software\Microsoft\Windows\CurrentVersion\Uninstall\Agent Burn Windows";

/// The old app's uninstaller, from its entry in the installed programs.
fn old_uninstaller() -> Option<PathBuf> {
    let command = registry::text(UNINSTALL_KEY, "UninstallString")?;
    uninstaller_path(&command)
}

/// The path in `"C:\...\uninstall.exe"`, only if it is that program.
fn uninstaller_path(command: &str) -> Option<PathBuf> {
    let path = PathBuf::from(command.trim().trim_matches('"'));
    let name = path.file_name()?.to_string_lossy().to_ascii_lowercase();
    (name == "uninstall.exe").then_some(path)
}

/// Whether the old app was installed in a folder the user chose while this one runs from its
/// default folder, `%LOCALAPPDATA%\AI Usage Radar`: its installer does not know the old folder.
/// Once this app is moved, or installed elsewhere by hand, there is nothing to say.
fn in_chosen_folder(uninstaller: &Path, exe: &Path, local: &Path) -> bool {
    let folder = |path: Option<&Path>| path.map(|path| path.to_string_lossy().trim_end_matches('\\').to_lowercase());
    let default = |product: &str| folder(Some(&local.join(product)));
    folder(uninstaller.parent()).is_some_and(|old| Some(old) != default(OLD_PRODUCT))
        && folder(exe.parent()) == default(PRODUCT)
}

/// Whether Agent Burn Windows started with Windows: its startup entry exists and was not turned
/// off in the Task Manager.
pub fn old_started_with_windows() -> bool {
    registry::starts_with_windows(OLD_PRODUCT)
}

/// Takes Agent Burn Windows out of the startup programs once this app starts in its place: both
/// would start with Windows and read the quotas online twice.
pub fn remove_old_autostart() -> io::Result<()> {
    registry::delete(registry::RUN_KEY, OLD_PRODUCT)?;
    registry::delete(registry::STARTUP_APPROVED_KEY, OLD_PRODUCT)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OldApp {
    /// Agent Burn Windows is still in the installed programs.
    installed: bool,
    /// Its data was copied here, so its uninstaller may delete its own.
    data_copied: bool,
    /// It was installed in a folder the user chose, not where this app went.
    chosen_folder: bool,
}

#[tauri::command]
pub fn old_app() -> OldApp {
    let uninstaller = old_uninstaller().filter(|path| path.is_file());
    OldApp {
        installed: uninstaller.is_some(),
        data_copied: data_was_copied(&crate::archive::data_directory()),
        chosen_folder: uninstaller.zip(std::env::current_exe().ok()).is_some_and(|(old, exe)| {
            in_chosen_folder(&old, &exe, &crate::archive::local_data())
        }),
    }
}

/// Opens the old app's own uninstaller, where the user confirms; nothing is removed from here.
#[tauri::command]
pub fn uninstall_old_app() -> Result<(), String> {
    let path = old_uninstaller()
        .filter(|path| path.is_file())
        .ok_or("Agent Burn Windows is not installed.")?;
    std::process::Command::new(path)
        .spawn()
        .map(|_| ())
        .map_err(|error| error.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn scratch(name: &str) -> PathBuf {
        let root = std::env::temp_dir().join(format!("abf-migration-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(&root).unwrap();
        root
    }

    const NEW: &str = "dev.scarlabeboy.aiusageradar";

    #[test]
    fn the_old_data_is_copied_once_and_kept() {
        let root = scratch("copy");
        let old = root.join(OLD_IDENTIFIER);
        fs::create_dir_all(old.join("archive")).unwrap();
        fs::create_dir_all(old.join("EBWebView").join("Default")).unwrap();
        fs::write(old.join("archive").join("quota-history.json"), b"{\"a\":1}").unwrap();
        fs::write(old.join("EBWebView").join("Default").join("Preferences"), b"web").unwrap();

        assert_eq!(copy_old_data(&root, NEW, false).unwrap(), Outcome::Done);
        let new = root.join(NEW);
        assert_eq!(fs::read(new.join("archive").join("quota-history.json")).unwrap(), b"{\"a\":1}");
        assert_eq!(fs::read(new.join("EBWebView").join("Default").join("Preferences")).unwrap(), b"web");
        assert!(data_was_copied(&new));
        assert!(old.join("archive").join("quota-history.json").is_file(), "the old folder stays");
        assert!(!root.join(format!("{NEW}.copying")).exists());

        // Later launches leave the new folder alone, even after the user changed it.
        fs::write(new.join("archive").join("quota-history.json"), b"{\"b\":2}").unwrap();
        assert_eq!(copy_old_data(&root, NEW, false).unwrap(), Outcome::Nothing);
        assert_eq!(fs::read(new.join("archive").join("quota-history.json")).unwrap(), b"{\"b\":2}");
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn nothing_is_copied_without_old_data_or_for_the_old_app() {
        let root = scratch("none");
        assert_eq!(copy_old_data(&root, NEW, false).unwrap(), Outcome::Nothing);
        assert!(!root.join(NEW).exists());

        fs::create_dir_all(root.join(OLD_IDENTIFIER)).unwrap();
        assert_eq!(copy_old_data(&root, OLD_IDENTIFIER, false).unwrap(), Outcome::Nothing);
        assert_eq!(copy_old_data(&root, "dev.scarlabeboy.agent-burn-windows.test", false).unwrap(), Outcome::Nothing);

        // A new folder already there (a fresh install used before) is never replaced.
        fs::create_dir_all(root.join(NEW)).unwrap();
        assert_eq!(copy_old_data(&root, NEW, false).unwrap(), Outcome::Nothing);
        assert!(!data_was_copied(&root.join(NEW)));
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn a_copy_left_halfway_is_redone() {
        let root = scratch("halfway");
        fs::create_dir_all(root.join(OLD_IDENTIFIER).join("archive")).unwrap();
        fs::write(root.join(OLD_IDENTIFIER).join("archive").join("wsl-users.json"), b"[]").unwrap();
        let leftover = root.join(format!("{NEW}.copying"));
        fs::create_dir_all(&leftover).unwrap();
        fs::write(leftover.join("stray"), b"x").unwrap();

        assert_eq!(copy_old_data(&root, NEW, false).unwrap(), Outcome::Done);
        let new = root.join(NEW);
        assert!(new.join("archive").join("wsl-users.json").is_file());
        assert!(!new.join("stray").exists());
        assert!(!leftover.exists());
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn the_web_view_caches_are_left_out() {
        let root = scratch("caches");
        let default = root.join(OLD_IDENTIFIER).join("EBWebView").join("Default");
        fs::create_dir_all(default.join("Code Cache").join("js")).unwrap();
        fs::create_dir_all(default.join("Local Storage")).unwrap();
        fs::write(default.join("Code Cache").join("js").join("index"), b"cache").unwrap();
        fs::write(default.join("Local Storage").join("000003.log"), b"settings").unwrap();

        assert_eq!(copy_old_data(&root, NEW, false).unwrap(), Outcome::Done);
        let copied = root.join(NEW).join("EBWebView").join("Default");
        assert!(copied.join("Local Storage").join("000003.log").is_file());
        assert!(!copied.join("Code Cache").exists());
        assert!(!root.join(format!("{NEW}.copying.lock")).exists());
        fs::remove_dir_all(root).unwrap();
    }

    #[cfg(windows)]
    #[test]
    fn a_file_still_held_is_skipped_and_the_copy_not_called_complete() {
        let root = scratch("held");
        let archive = root.join(OLD_IDENTIFIER).join("archive");
        fs::create_dir_all(&archive).unwrap();
        fs::write(archive.join("wsl-users.json"), b"[]").unwrap();
        fs::write(archive.join("quota-history.json"), b"{}").unwrap();
        let held = open_alone(&archive.join("quota-history.json")).unwrap();

        assert_eq!(copy_old_data(&root, NEW, false).unwrap(), Outcome::Done);
        let new = root.join(NEW);
        assert!(new.join("archive").join("wsl-users.json").is_file());
        assert!(!new.join("archive").join("quota-history.json").exists());
        assert!(!data_was_copied(&new), "the page must not say the old data may go");
        drop(held);
        fs::remove_dir_all(root).unwrap();
    }

    /// Starts `copy_waiting` in another thread once the lock is held, and returns when that
    /// launch has had time to find no data folder and start waiting.
    #[cfg(windows)]
    fn launch_while_locked(
        root: &Path,
        carry_autostart: bool,
        wait: Duration,
    ) -> std::thread::JoinHandle<Outcome> {
        let other = root.to_path_buf();
        let ready = std::sync::Arc::new(std::sync::Barrier::new(2));
        let started = ready.clone();
        let launch = std::thread::spawn(move || {
            started.wait();
            copy_waiting(&other, NEW, carry_autostart, wait).unwrap()
        });
        ready.wait();
        std::thread::sleep(Duration::from_millis(400));
        launch
    }

    #[cfg(windows)]
    #[test]
    fn a_second_launch_waits_for_the_copy_under_way() {
        let root = scratch("second");
        fs::create_dir_all(root.join(OLD_IDENTIFIER).join("archive")).unwrap();
        fs::write(root.join(OLD_IDENTIFIER).join("archive").join("wsl-users.json"), b"[]").unwrap();
        let lock = open_alone(&root.join(format!("{NEW}.copying.lock"))).unwrap();

        let waiting = launch_while_locked(&root, false, LOCK_WAIT);
        assert!(!waiting.is_finished(), "it waits for the lock");
        assert!(!root.join(NEW).exists());
        drop(lock);
        assert_eq!(waiting.join().unwrap(), Outcome::Done);
        assert!(data_was_copied(&root.join(NEW)));
        fs::remove_dir_all(root).unwrap();
    }

    #[cfg(windows)]
    #[test]
    fn a_launch_that_waited_leaves_the_finished_copy_and_its_note_alone() {
        let root = scratch("finished");
        fs::create_dir_all(root.join(OLD_IDENTIFIER).join("archive")).unwrap();
        fs::write(root.join(OLD_IDENTIFIER).join("archive").join("wsl-users.json"), b"[]").unwrap();
        let lock = open_alone(&root.join(format!("{NEW}.copying.lock"))).unwrap();

        let waiting = launch_while_locked(&root, true, LOCK_WAIT);
        assert!(!waiting.is_finished(), "it waits for the lock");
        // The first launch publishes its copy, with the startup note, while the second one waits.
        let staged = root.join("staged");
        fs::create_dir_all(staged.join("archive")).unwrap();
        fs::write(staged.join("archive").join("wsl-users.json"), b"first").unwrap();
        fs::write(staged.join(AUTOSTART_PENDING), b"").unwrap();
        let new = root.join(NEW);
        fs::rename(&staged, &new).unwrap();
        drop(lock);
        assert_eq!(waiting.join().unwrap(), Outcome::Nothing, "nothing copied a second time");
        assert_eq!(fs::read(new.join("archive").join("wsl-users.json")).unwrap(), b"first");
        // Whichever launch goes on running still finds the startup entry to move.
        assert_eq!(autostart_pending(&new), Some(StartupMove::Full));
        fs::remove_dir_all(root).unwrap();
    }

    #[cfg(windows)]
    #[test]
    fn a_launch_that_waits_too_long_says_another_one_is_copying() {
        let root = scratch("timeout");
        fs::create_dir_all(root.join(OLD_IDENTIFIER).join("archive")).unwrap();
        let lock = open_alone(&root.join(format!("{NEW}.copying.lock"))).unwrap();

        let waiting = launch_while_locked(&root, false, Duration::from_millis(300));
        assert_eq!(waiting.join().unwrap(), Outcome::StillCopying);
        assert!(!root.join(NEW).exists(), "no empty data folder is made");
        assert!(wait_for_lock(&root.join(format!("{NEW}.copying.lock")), Duration::from_millis(300))
            .unwrap()
            .is_none());
        drop(lock);
        fs::remove_dir_all(root).unwrap();
    }

    #[cfg(windows)]
    #[test]
    fn a_copy_put_in_place_at_the_end_of_the_wait_is_taken() {
        let root = scratch("late");
        fs::create_dir_all(root.join(OLD_IDENTIFIER).join("archive")).unwrap();
        let lock = open_alone(&root.join(format!("{NEW}.copying.lock"))).unwrap();

        let waiting = launch_while_locked(&root, false, Duration::from_millis(1500));
        assert!(!waiting.is_finished(), "it waits for the lock");
        // The other launch publishes its copy but still holds the lock when the wait ends.
        fs::create_dir_all(root.join(NEW)).unwrap();
        assert_eq!(waiting.join().unwrap(), Outcome::Nothing);
        drop(lock);
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn a_lock_file_left_behind_is_removed() {
        let root = scratch("stale");
        let lock = root.join(format!("{NEW}.copying.lock"));
        fs::create_dir_all(root.join(OLD_IDENTIFIER)).unwrap();
        fs::create_dir_all(root.join(NEW)).unwrap();
        fs::write(&lock, b"").unwrap();
        assert_eq!(copy_old_data(&root, NEW, false).unwrap(), Outcome::Nothing);
        assert!(!lock.exists());

        // Also once the old data is gone.
        fs::remove_dir_all(root.join(OLD_IDENTIFIER)).unwrap();
        fs::write(&lock, b"").unwrap();
        assert_eq!(copy_old_data(&root, NEW, false).unwrap(), Outcome::Nothing);
        assert!(!lock.exists());
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn the_startup_note_stays_until_the_move_is_done() {
        let root = scratch("autostart");
        fs::create_dir_all(root.join(OLD_IDENTIFIER).join("archive")).unwrap();
        assert_eq!(copy_old_data(&root, NEW, true).unwrap(), Outcome::Done);
        let new = root.join(NEW);
        assert_eq!(autostart_pending(&new), Some(StartupMove::Full));
        // Once this app's entry is written, only the old one is left: never turned on again.
        only_old_entry_left(&new);
        assert_eq!(autostart_pending(&new), Some(StartupMove::OldEntryOnly));
        only_old_entry_left(&new);
        assert_eq!(autostart_pending(&new), Some(StartupMove::OldEntryOnly));
        clear_autostart_pending(&new);
        assert_eq!(autostart_pending(&new), None);
        only_old_entry_left(&new);
        assert_eq!(autostart_pending(&new), None, "the user's choice writes no note");

        let other = scratch("no-autostart");
        fs::create_dir_all(other.join(OLD_IDENTIFIER).join("archive")).unwrap();
        assert_eq!(copy_old_data(&other, NEW, false).unwrap(), Outcome::Done);
        assert_eq!(autostart_pending(&other.join(NEW)), None);
        fs::remove_dir_all(root).unwrap();
        fs::remove_dir_all(other).unwrap();
    }

    #[test]
    fn only_the_uninstaller_is_taken_from_the_registry() {
        assert_eq!(
            uninstaller_path(r#""C:\Users\me\AppData\Local\Agent Burn Windows\uninstall.exe""#),
            Some(PathBuf::from(r"C:\Users\me\AppData\Local\Agent Burn Windows\uninstall.exe"))
        );
        assert_eq!(uninstaller_path(r"C:\Apps\Agent Burn Windows\Uninstall.exe").is_some(), true);
        assert_eq!(uninstaller_path(r#""C:\Windows\System32\cmd.exe" /c del""#), None);
        assert_eq!(uninstaller_path(""), None);
    }

    #[test]
    fn a_folder_other_than_the_default_one_was_chosen() {
        let local = Path::new(r"C:\Users\me\AppData\Local");
        let exe = Path::new(r"C:\Users\me\AppData\Local\AI Usage Radar\ai-usage-radar.exe");
        let default = Path::new(r"C:\Users\me\AppData\Local\Agent Burn Windows\uninstall.exe");
        let chosen = Path::new(r"D:\Apps\Agent Burn Windows\uninstall.exe");
        assert!(!in_chosen_folder(default, exe, local));
        // The registry may spell it with another case.
        assert!(!in_chosen_folder(Path::new(r"c:\users\ME\appdata\local\agent burn windows\uninstall.exe"), exe, local));
        assert!(in_chosen_folder(chosen, exe, local));
        assert!(in_chosen_folder(Path::new(r"C:\Users\me\AppData\Local\Tools\uninstall.exe"), exe, local));
        // This app already moved, or installed elsewhere by hand: nothing to say.
        assert!(!in_chosen_folder(chosen, Path::new(r"D:\Apps\AI Usage Radar\ai-usage-radar.exe"), local));
        assert!(!in_chosen_folder(chosen, Path::new(r"D:\dev\target\debug\ai-usage-radar.exe"), local));
    }
}
