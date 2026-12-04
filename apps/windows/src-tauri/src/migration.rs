//! The move from Agent Burn Windows, this app's earlier name. A new name means a new install
//! folder, data folder and startup entry, so the old app stays installed next to this one. On
//! the first launch its data is copied here and starting with Windows carries over; the page
//! then offers to uninstall it, which the user confirms in its own uninstaller.

use std::{
    fs, io,
    path::{Path, PathBuf},
};

use serde::Serialize;

/// Where Agent Burn Windows kept its data: `%LOCALAPPDATA%\<this>`.
const OLD_IDENTIFIER: &str = "dev.scarlabeboy.agent-burn-windows";
/// Its name in the installed programs and in the startup entries.
const OLD_PRODUCT: &str = "Agent Burn Windows";
/// Written in this app's data folder once the old data is copied into it.
const COPIED_MARKER: &str = "copied-from-agent-burn-windows";

/// Copies the old data folder (settings in the web view's data, history in `archive`) to this
/// app's one, `local\identifier`, when that one does not exist yet. Through a temporary folder,
/// so a copy cut short is never taken for the data. The old folder is left as it is, as a
/// backup. Returns whether it copied.
pub fn copy_old_data(local: &Path, identifier: &str) -> io::Result<bool> {
    // Agent Burn Windows itself, and its test build, keep their own folder.
    if identifier.starts_with(OLD_IDENTIFIER) {
        return Ok(false);
    }
    let (old, new) = (local.join(OLD_IDENTIFIER), local.join(identifier));
    if !old.is_dir() || new.exists() {
        return Ok(false);
    }
    let temporary = local.join(format!("{identifier}.copying"));
    if temporary.exists() {
        fs::remove_dir_all(&temporary)?;
    }
    let copied = copy_tree(&old, &temporary)
        .and_then(|()| fs::write(temporary.join(COPIED_MARKER), b""))
        .and_then(|()| fs::rename(&temporary, &new));
    if copied.is_err() {
        let _ = fs::remove_dir_all(&temporary);
    }
    copied.map(|()| true)
}

/// Every folder and file, links left out. A file held by a running Agent Burn Windows (the web
/// view's lock files) cannot be read and is skipped; any other failure stops the copy.
fn copy_tree(from: &Path, to: &Path) -> io::Result<()> {
    fs::create_dir_all(to)?;
    for entry in fs::read_dir(from)? {
        let entry = entry?;
        let kind = entry.file_type()?;
        let target = to.join(entry.file_name());
        if kind.is_dir() {
            copy_tree(&entry.path(), &target)?;
        } else if kind.is_file() {
            if let Err(error) = fs::copy(entry.path(), &target) {
                // ERROR_SHARING_VIOLATION and ERROR_LOCK_VIOLATION.
                if !matches!(error.raw_os_error(), Some(32 | 33)) {
                    return Err(error);
                }
                let _ = fs::remove_file(&target);
            }
        }
    }
    Ok(())
}

/// Whether this app's data came from Agent Burn Windows, so its old folder is only a backup.
pub fn data_was_copied(data: &Path) -> bool {
    data.join(COPIED_MARKER).is_file()
}

const UNINSTALL_KEY: &str = r"Software\Microsoft\Windows\CurrentVersion\Uninstall\Agent Burn Windows";

/// The old app's uninstaller, from its entry in the installed programs.
fn old_uninstaller() -> Option<PathBuf> {
    let command = registry_text(UNINSTALL_KEY, "UninstallString")?;
    uninstaller_path(&command)
}

/// The path in `"C:\...\uninstall.exe"`, only if it is that program.
fn uninstaller_path(command: &str) -> Option<PathBuf> {
    let path = PathBuf::from(command.trim().trim_matches('"'));
    let name = path.file_name()?.to_string_lossy().to_ascii_lowercase();
    (name == "uninstall.exe").then_some(path)
}

/// Whether Agent Burn Windows started with Windows: its startup entry exists and was not turned
/// off in the Task Manager, which keeps that state apart (odd first byte means off).
pub fn old_started_with_windows() -> bool {
    if registry_text(r"Software\Microsoft\Windows\CurrentVersion\Run", OLD_PRODUCT).is_none() {
        return false;
    }
    let approved = registry_bytes(
        r"Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run",
        OLD_PRODUCT,
    );
    !approved.is_some_and(|bytes| bytes.first().is_some_and(|first| first & 1 == 1))
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OldApp {
    /// Agent Burn Windows is still in the installed programs.
    installed: bool,
    /// Its data was copied here, so its uninstaller may delete its own.
    data_copied: bool,
}

#[tauri::command]
pub fn old_app() -> OldApp {
    OldApp {
        installed: old_uninstaller().is_some_and(|path| path.is_file()),
        data_copied: data_was_copied(&crate::archive::data_directory()),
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

fn registry_text(subkey: &str, name: &str) -> Option<String> {
    let bytes = registry_bytes(subkey, name)?;
    let units: Vec<u16> = bytes
        .chunks_exact(2)
        .map(|pair| u16::from_le_bytes([pair[0], pair[1]]))
        .take_while(|&unit| unit != 0)
        .collect();
    Some(String::from_utf16_lossy(&units))
}

/// A value under `HKEY_CURRENT_USER`, as raw bytes.
#[cfg(windows)]
fn registry_bytes(subkey: &str, name: &str) -> Option<Vec<u8>> {
    use windows_sys::Win32::{
        Foundation::ERROR_SUCCESS,
        System::Registry::{RegGetValueW, HKEY_CURRENT_USER, RRF_RT_ANY},
    };
    let wide = |text: &str| -> Vec<u16> { text.encode_utf16().chain(Some(0)).collect() };
    let (key, value) = (wide(subkey), wide(name));
    let mut size = 0u32;
    // SAFETY: NUL-terminated names; a null buffer only asks for the size.
    let found = unsafe {
        RegGetValueW(
            HKEY_CURRENT_USER,
            key.as_ptr(),
            value.as_ptr(),
            RRF_RT_ANY,
            std::ptr::null_mut(),
            std::ptr::null_mut(),
            &mut size,
        )
    };
    if found != ERROR_SUCCESS {
        return None;
    }
    let mut buffer = vec![0u8; size as usize];
    // SAFETY: the buffer and its size in bytes match.
    let read = unsafe {
        RegGetValueW(
            HKEY_CURRENT_USER,
            key.as_ptr(),
            value.as_ptr(),
            RRF_RT_ANY,
            std::ptr::null_mut(),
            buffer.as_mut_ptr().cast(),
            &mut size,
        )
    };
    (read == ERROR_SUCCESS).then(|| {
        buffer.truncate(size as usize);
        buffer
    })
}

#[cfg(not(windows))]
fn registry_bytes(_subkey: &str, _name: &str) -> Option<Vec<u8>> {
    None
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

    #[test]
    fn the_old_data_is_copied_once_and_kept() {
        let root = scratch("copy");
        let old = root.join(OLD_IDENTIFIER);
        fs::create_dir_all(old.join("archive")).unwrap();
        fs::create_dir_all(old.join("EBWebView").join("Default")).unwrap();
        fs::write(old.join("archive").join("quota-history.json"), b"{\"a\":1}").unwrap();
        fs::write(old.join("EBWebView").join("Default").join("Preferences"), b"web").unwrap();

        assert!(copy_old_data(&root, "dev.scarlabeboy.aiusageradar").unwrap());
        let new = root.join("dev.scarlabeboy.aiusageradar");
        assert_eq!(fs::read(new.join("archive").join("quota-history.json")).unwrap(), b"{\"a\":1}");
        assert_eq!(fs::read(new.join("EBWebView").join("Default").join("Preferences")).unwrap(), b"web");
        assert!(data_was_copied(&new));
        assert!(old.join("archive").join("quota-history.json").is_file(), "the old folder stays");
        assert!(!root.join("dev.scarlabeboy.aiusageradar.copying").exists());

        // Later launches leave the new folder alone, even after the user changed it.
        fs::write(new.join("archive").join("quota-history.json"), b"{\"b\":2}").unwrap();
        assert!(!copy_old_data(&root, "dev.scarlabeboy.aiusageradar").unwrap());
        assert_eq!(fs::read(new.join("archive").join("quota-history.json")).unwrap(), b"{\"b\":2}");
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn nothing_is_copied_without_old_data_or_for_the_old_app() {
        let root = scratch("none");
        assert!(!copy_old_data(&root, "dev.scarlabeboy.aiusageradar").unwrap());
        assert!(!root.join("dev.scarlabeboy.aiusageradar").exists());

        fs::create_dir_all(root.join(OLD_IDENTIFIER)).unwrap();
        assert!(!copy_old_data(&root, OLD_IDENTIFIER).unwrap());
        assert!(!copy_old_data(&root, "dev.scarlabeboy.agent-burn-windows.test").unwrap());

        // A new folder already there (a fresh install used before) is never replaced.
        fs::create_dir_all(root.join("dev.scarlabeboy.aiusageradar")).unwrap();
        assert!(!copy_old_data(&root, "dev.scarlabeboy.aiusageradar").unwrap());
        assert!(!data_was_copied(&root.join("dev.scarlabeboy.aiusageradar")));
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn a_copy_left_halfway_is_redone() {
        let root = scratch("halfway");
        fs::create_dir_all(root.join(OLD_IDENTIFIER).join("archive")).unwrap();
        fs::write(root.join(OLD_IDENTIFIER).join("archive").join("wsl-users.json"), b"[]").unwrap();
        let leftover = root.join("dev.scarlabeboy.aiusageradar.copying");
        fs::create_dir_all(&leftover).unwrap();
        fs::write(leftover.join("stray"), b"x").unwrap();

        assert!(copy_old_data(&root, "dev.scarlabeboy.aiusageradar").unwrap());
        let new = root.join("dev.scarlabeboy.aiusageradar");
        assert!(new.join("archive").join("wsl-users.json").is_file());
        assert!(!new.join("stray").exists());
        assert!(!leftover.exists());
        fs::remove_dir_all(root).unwrap();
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
}
