//! Other devices (Settings › Other devices): folders where the user puts copies made on another
//! computer, by the means of their choice. Another AI Usage Radar on Windows leaves its own
//! archive files there; a Hermes server or VM leaves a copy of its `state.db`, which the CLI reads.

use std::{
    fs,
    io::Read,
    path::{Path, PathBuf},
    time::UNIX_EPOCH,
};

use serde_json::{json, Value};

/// The archive files of another AI Usage Radar, as it names them in its `archive` folder.
const DAILY: &str = "daily-metrics.json";
const REPORTS: &str = "report-cache.json";
/// Hermes keeps its usage in this database, at the root of its home folder.
const HERMES_DB: &str = "state.db";
/// Far above what years of use write: a bigger file is not one of ours.
const MAX_FILE_BYTES: u64 = 20 * 1024 * 1024;

/// What the page words in its language when a folder is refused or a copy cannot be read.
pub const NOT_ABSOLUTE: &str = "device-not-absolute";
pub const COMMA: &str = "device-comma";
pub const OWN_DATA: &str = "device-own-data";
pub const NOT_FOUND: &str = "device-not-found";
pub const UNKNOWN_KIND: &str = "device-unknown-kind";
pub const TOO_LARGE: &str = "device-too-large";
pub const UNREADABLE: &str = "device-unreadable";

/// The file a folder of `kind` must hold.
fn mark(kind: &str) -> Result<&'static str, String> {
    match kind {
        "windows" => Ok(DAILY),
        "hermes" => Ok(HERMES_DB),
        _ => Err(UNKNOWN_KIND.to_string()),
    }
}

/// A path written the same way whatever its case or trailing separators, to compare two folders.
fn comparable(path: &Path) -> String {
    let resolved = fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf());
    resolved.to_string_lossy().trim_end_matches(['\\', '/']).to_lowercase()
}

/// Whether `folder` is this app's data folder or inside it: its own files read as another
/// device's would count every day twice.
fn is_own_data(folder: &Path, own: &Path) -> bool {
    let folder = comparable(folder);
    let own = comparable(own);
    folder == own || folder.starts_with(&format!("{own}\\"))
}

/// Whether `folder` can be added as a device of `kind`. A path with a comma is refused: the CLI
/// splits `HERMES_HOME` on commas.
pub fn check_folder(kind: &str, folder: &str, own: &Path) -> Result<(), String> {
    let file = mark(kind)?;
    let path = Path::new(folder);
    if !path.is_absolute() {
        return Err(NOT_ABSOLUTE.to_string());
    }
    if folder.contains(',') {
        return Err(COMMA.to_string());
    }
    if is_own_data(path, own) {
        return Err(OWN_DATA.to_string());
    }
    if !path.join(file).is_file() {
        return Err(NOT_FOUND.to_string());
    }
    Ok(())
}

fn modified_ms(path: &Path) -> Option<u64> {
    let modified = fs::metadata(path).and_then(|meta| meta.modified()).ok()?;
    modified.duration_since(UNIX_EPOCH).ok().map(|elapsed| elapsed.as_millis() as u64)
}

/// One archive file: `None` when it is not there, an error when it cannot be used.
fn read_json(path: &Path) -> Result<Option<Value>, String> {
    let meta = match fs::metadata(path) {
        Ok(meta) => meta,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(_) => return Err(UNREADABLE.to_string()),
    };
    if meta.len() > MAX_FILE_BYTES {
        return Err(TOO_LARGE.to_string());
    }
    let bytes = fs::read(path).map_err(|_| UNREADABLE.to_string())?;
    serde_json::from_slice(&bytes).map(Some).map_err(|_| UNREADABLE.to_string())
}

/// The archive files of another AI Usage Radar, as they are: the page checks their content.
/// `daily-metrics.json` is required; `report-cache.json` only adds the detail of the last scans.
/// `modifiedAt`: the latest of their dates, in ms, which tells how fresh the copy is.
pub fn read_files(folder: &str) -> Result<Value, String> {
    let folder = PathBuf::from(folder);
    let daily_path = folder.join(DAILY);
    let reports_path = folder.join(REPORTS);
    let daily = read_json(&daily_path)?.ok_or_else(|| NOT_FOUND.to_string())?;
    let reports = read_json(&reports_path)?;
    let modified_at = [modified_ms(&daily_path), reports.as_ref().and(modified_ms(&reports_path))]
        .into_iter()
        .flatten()
        .max();
    Ok(json!({ "dailyMetrics": daily, "reportCache": reports, "modifiedAt": modified_at }))
}

/// The first bytes of every SQLite database.
const SQLITE_HEADER: &[u8; 16] = b"SQLite format 3\0";

/// When the Hermes copy in `folder` was last written, in ms, or an error when it is missing or is
/// not a database: the CLI would read such a file as an empty one, and its empty report would
/// replace the last one read.
pub fn hermes_copied_at(folder: &str) -> Result<Option<u64>, String> {
    let path = Path::new(folder).join(HERMES_DB);
    if !path.is_file() {
        return Err(NOT_FOUND.to_string());
    }
    let mut header = [0u8; 16];
    let read = fs::File::open(&path).and_then(|mut file| file.read_exact(&mut header));
    if read.is_err() || &header != SQLITE_HEADER {
        return Err(UNREADABLE.to_string());
    }
    Ok(modified_ms(&path))
}

#[cfg(test)]
mod tests {
    use std::time::SystemTime;

    use super::*;

    fn now_ms() -> u64 {
        SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |elapsed| elapsed.as_millis() as u64)
    }

    fn temp_folder(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("abf-devices-test-{}-{name}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn a_folder_is_refused_for_what_it_is() {
        let own = temp_folder("own");
        let other = temp_folder("other");
        let text = |path: &Path| path.to_string_lossy().into_owned();
        assert_eq!(check_folder("windows", "relative\\folder", &own), Err(NOT_ABSOLUTE.to_string()));
        assert_eq!(check_folder("mac", &text(&other), &own), Err(UNKNOWN_KIND.to_string()));
        assert_eq!(check_folder("windows", &text(&other), &own), Err(NOT_FOUND.to_string()));
        fs::write(other.join(DAILY), "{}").unwrap();
        assert_eq!(check_folder("windows", &text(&other), &own), Ok(()));
        assert_eq!(check_folder("hermes", &text(&other), &own), Err(NOT_FOUND.to_string()));
        fs::write(other.join(HERMES_DB), "").unwrap();
        assert_eq!(check_folder("hermes", &text(&other), &own), Ok(()));

        let with_comma = temp_folder("a,b");
        fs::write(with_comma.join(HERMES_DB), "").unwrap();
        assert_eq!(check_folder("hermes", &text(&with_comma), &own), Err(COMMA.to_string()));

        // This app's own data folder, written any way, and any folder inside it.
        let archive = own.join("archive");
        fs::create_dir_all(&archive).unwrap();
        fs::write(archive.join(DAILY), "{}").unwrap();
        fs::write(own.join(DAILY), "{}").unwrap();
        assert_eq!(check_folder("windows", &text(&archive), &own), Err(OWN_DATA.to_string()));
        let shouted = format!("{}\\", text(&own).to_uppercase());
        assert_eq!(check_folder("windows", &shouted, &own), Err(OWN_DATA.to_string()));
        // A sibling whose name only starts like it is another folder.
        let sibling = PathBuf::from(format!("{}-copy", text(&own)));
        fs::create_dir_all(&sibling).unwrap();
        fs::write(sibling.join(DAILY), "{}").unwrap();
        assert_eq!(check_folder("windows", &text(&sibling), &own), Ok(()));

        for dir in [own, other, with_comma, sibling] {
            let _ = fs::remove_dir_all(dir);
        }
    }

    #[test]
    fn the_files_of_another_app_are_read_as_they_are() {
        let folder = temp_folder("read");
        let path = folder.to_string_lossy().into_owned();
        assert_eq!(read_files(&path), Err(NOT_FOUND.to_string()));

        fs::write(folder.join(DAILY), r#"{"version":1,"sources":{}}"#).unwrap();
        let read = read_files(&path).unwrap();
        assert_eq!(read["dailyMetrics"]["version"], 1);
        assert!(read["reportCache"].is_null());
        let modified = read["modifiedAt"].as_u64().unwrap();
        assert!(modified <= now_ms() + 1000 && modified + 60_000 > now_ms());

        fs::write(folder.join(REPORTS), "not json").unwrap();
        assert_eq!(read_files(&path), Err(UNREADABLE.to_string()));
        fs::write(folder.join(REPORTS), r#"{"version":1,"sources":{}}"#).unwrap();
        assert_eq!(read_files(&path).unwrap()["reportCache"]["version"], 1);

        let large = fs::File::create(folder.join(DAILY)).unwrap();
        large.set_len(MAX_FILE_BYTES + 1).unwrap();
        assert_eq!(read_files(&path), Err(TOO_LARGE.to_string()));
        let _ = fs::remove_dir_all(folder);
    }

    #[test]
    fn a_hermes_copy_is_dated_by_its_database() {
        let folder = temp_folder("hermes");
        let path = folder.to_string_lossy().into_owned();
        assert_eq!(hermes_copied_at(&path), Err(NOT_FOUND.to_string()));
        // Empty, cut short or not a database: refused, never read as an empty one.
        fs::write(folder.join(HERMES_DB), "").unwrap();
        assert_eq!(hermes_copied_at(&path), Err(UNREADABLE.to_string()));
        fs::write(folder.join(HERMES_DB), "SQLite form").unwrap();
        assert_eq!(hermes_copied_at(&path), Err(UNREADABLE.to_string()));
        fs::write(folder.join(HERMES_DB), "{\"not\": \"a database at all\"}").unwrap();
        assert_eq!(hermes_copied_at(&path), Err(UNREADABLE.to_string()));
        let mut database = SQLITE_HEADER.to_vec();
        database.extend_from_slice(&[0; 84]);
        fs::write(folder.join(HERMES_DB), database).unwrap();
        assert!(hermes_copied_at(&path).unwrap().is_some());
        let _ = fs::remove_dir_all(folder);
    }
}
