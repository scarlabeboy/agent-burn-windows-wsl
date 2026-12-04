//! The few values the app reads and writes under `HKEY_CURRENT_USER`: its startup entry, and
//! what the move from Agent Burn Windows looks at. Always the current user's, never the
//! machine's, even when the app runs as an administrator.

use std::io;

/// The startup entries: a name and the command Windows runs at sign-in.
pub const RUN_KEY: &str = r"Software\Microsoft\Windows\CurrentVersion\Run";
/// Where the Task Manager keeps a startup entry turned off (odd first byte) or on again.
pub const STARTUP_APPROVED_KEY: &str = r"Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run";

/// Whether the startup entry `name` starts its app: it exists and the Task Manager did not
/// turn it off.
pub fn starts_with_windows(name: &str) -> bool {
    text(RUN_KEY, name).is_some()
        && !bytes(STARTUP_APPROVED_KEY, name).is_some_and(|value| value.first().is_some_and(|first| first & 1 == 1))
}

/// A text value, up to its first NUL.
pub fn text(subkey: &str, name: &str) -> Option<String> {
    let bytes = bytes(subkey, name)?;
    let units: Vec<u16> = bytes
        .chunks_exact(2)
        .map(|pair| u16::from_le_bytes([pair[0], pair[1]]))
        .take_while(|&unit| unit != 0)
        .collect();
    Some(String::from_utf16_lossy(&units))
}

fn wide(text: &str) -> Vec<u16> {
    text.encode_utf16().chain(Some(0)).collect()
}

/// A value of any type, as raw bytes.
#[cfg(windows)]
pub fn bytes(subkey: &str, name: &str) -> Option<Vec<u8>> {
    use windows_sys::Win32::{
        Foundation::ERROR_SUCCESS,
        System::Registry::{RegGetValueW, HKEY_CURRENT_USER, RRF_RT_ANY},
    };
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

/// Writes a text value, creating its key when missing.
#[cfg(windows)]
pub fn set_text(subkey: &str, name: &str, value: &str) -> io::Result<()> {
    use windows_sys::Win32::{
        Foundation::ERROR_SUCCESS,
        System::Registry::{RegSetKeyValueW, HKEY_CURRENT_USER, REG_SZ},
    };
    let (key, name, data) = (wide(subkey), wide(name), wide(value));
    // SAFETY: NUL-terminated names and data, its size given in bytes.
    let result = unsafe {
        RegSetKeyValueW(
            HKEY_CURRENT_USER,
            key.as_ptr(),
            name.as_ptr(),
            REG_SZ,
            data.as_ptr().cast(),
            (data.len() * 2) as u32,
        )
    };
    match result {
        ERROR_SUCCESS => Ok(()),
        code => Err(io::Error::from_raw_os_error(code as i32)),
    }
}

/// Removes a value; one that is not there is already removed.
#[cfg(windows)]
pub fn delete(subkey: &str, name: &str) -> io::Result<()> {
    use windows_sys::Win32::{
        Foundation::{ERROR_FILE_NOT_FOUND, ERROR_SUCCESS},
        System::Registry::{RegDeleteKeyValueW, HKEY_CURRENT_USER},
    };
    let (key, name) = (wide(subkey), wide(name));
    // SAFETY: NUL-terminated names.
    match unsafe { RegDeleteKeyValueW(HKEY_CURRENT_USER, key.as_ptr(), name.as_ptr()) } {
        ERROR_SUCCESS | ERROR_FILE_NOT_FOUND => Ok(()),
        code => Err(io::Error::from_raw_os_error(code as i32)),
    }
}

#[cfg(not(windows))]
pub fn bytes(_subkey: &str, _name: &str) -> Option<Vec<u8>> {
    None
}

#[cfg(not(windows))]
pub fn set_text(_subkey: &str, _name: &str, _value: &str) -> io::Result<()> {
    Err(io::ErrorKind::Unsupported.into())
}

#[cfg(not(windows))]
pub fn delete(_subkey: &str, _name: &str) -> io::Result<()> {
    Ok(())
}
