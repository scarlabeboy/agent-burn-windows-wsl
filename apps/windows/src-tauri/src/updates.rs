//! Where the updater puts the installer it downloads. The plugin makes a new folder each time,
//! `<name>-<version>-updater-<random>`, in the temp folder. Pointing the temp folder at a fixed
//! one, `%TEMP%\ai-usage-radar\updates`, right before the install keeps them all in one place
//! an antivirus can exclude; the installer inherits it too. The next launch empties it.

use std::{
    env,
    ffi::OsString,
    fs, io,
    path::{Path, PathBuf},
    sync::Mutex,
    time::Duration,
};

use crate::cli;

/// The variables Windows reads the temp folder from.
const TEMP_VARIABLES: [&str; 2] = ["TMP", "TEMP"];
/// Lets the installer that started this launch exit before its folder is emptied.
const CLEAN_DELAY: Duration = Duration::from_secs(30);

pub fn directory() -> PathBuf {
    cli::temp_root().join("updates")
}

/// Called first at launch. The installer of an update starts the app with the temp folder it
/// inherited; the app and every program it runs go back to the usual one.
pub fn restore_temp_after_update() {
    for name in TEMP_VARIABLES {
        if let Some(usual) = env::var_os(name).and_then(|value| usual_temp(Path::new(&value))) {
            env::set_var(name, usual);
        }
    }
}

/// `…\Temp` for `…\Temp\ai-usage-radar\updates`, the folder set by `set_update_folder`.
fn usual_temp(path: &Path) -> Option<PathBuf> {
    let updates = path.file_name()?;
    let app = path.parent()?;
    (updates.eq_ignore_ascii_case("updates") && app.file_name()?.eq_ignore_ascii_case("ai-usage-radar"))
        .then(|| app.parent().map(Path::to_path_buf))
        .flatten()
}

/// The temp folder as it was before `set_update_folder(true)`, to put back if the install fails.
static SAVED: Mutex<Option<Vec<(&str, Option<OsString>)>>> = Mutex::new(None);

/// Set by the page right before it installs an update, and unset if the install fails.
#[tauri::command]
pub fn set_update_folder(on: bool) -> Result<(), String> {
    let mut saved = SAVED.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
    if on {
        let folder = directory();
        fs::create_dir_all(&folder).map_err(|error| error.to_string())?;
        if saved.is_none() {
            *saved = Some(TEMP_VARIABLES.iter().map(|&name| (name, env::var_os(name))).collect());
        }
        for name in TEMP_VARIABLES {
            env::set_var(name, &folder);
        }
    } else if let Some(previous) = saved.take() {
        for (name, value) in previous {
            match value {
                Some(value) => env::set_var(name, value),
                None => env::remove_var(name),
            }
        }
    }
    Ok(())
}

/// Empties the folder of the installers of earlier updates, a little after launch. A file still
/// held (an installer that has not exited yet) stays for the next launch.
pub fn clean_later() {
    let folder = directory();
    std::thread::spawn(move || {
        std::thread::sleep(CLEAN_DELAY);
        let _ = clean(&folder);
    });
}

fn clean(folder: &Path) -> io::Result<()> {
    for entry in fs::read_dir(folder)? {
        let entry = entry?;
        let _ = if entry.file_type()?.is_dir() {
            fs::remove_dir_all(entry.path())
        } else {
            fs::remove_file(entry.path())
        };
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_the_updates_folder_goes_back_to_the_usual_temp() {
        assert_eq!(
            usual_temp(Path::new(r"C:\Users\me\AppData\Local\Temp\ai-usage-radar\updates")),
            Some(PathBuf::from(r"C:\Users\me\AppData\Local\Temp"))
        );
        assert_eq!(
            usual_temp(Path::new(r"C:\Users\me\AppData\Local\Temp\AI-Usage-Radar\Updates")),
            Some(PathBuf::from(r"C:\Users\me\AppData\Local\Temp"))
        );
        assert_eq!(usual_temp(Path::new(r"C:\Users\me\AppData\Local\Temp")), None);
        assert_eq!(usual_temp(Path::new(r"C:\Temp\other\updates")), None);
        assert_eq!(usual_temp(Path::new(r"C:\Temp\ai-usage-radar")), None);
    }

    #[test]
    fn the_updates_folder_is_emptied_but_kept() {
        let folder = env::temp_dir().join(format!("abf-updates-test-{}", std::process::id()));
        let old = folder.join("AI Usage Radar-0.9.0-updater-AbC123");
        fs::create_dir_all(&old).unwrap();
        fs::write(old.join("AI Usage Radar_0.9.0_x64-setup.exe"), b"MZ").unwrap();
        fs::write(folder.join("stray.tmp"), b"x").unwrap();

        clean(&folder).unwrap();
        assert!(folder.is_dir());
        assert_eq!(fs::read_dir(&folder).unwrap().count(), 0);
        fs::remove_dir_all(folder).unwrap();
    }
}
