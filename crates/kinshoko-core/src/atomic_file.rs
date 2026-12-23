//! 整份替换一个文件：先写同目录的临时文件并落盘，再改名。断电、崩溃或写入失败时原来那份不动，
//! 失败时临时文件也清掉。
//!
//! 截图历史、钉图与缩略图缓存写得勤，只改名、不等落盘，不走这里。

use std::fs;
use std::io::{self, Write as _};
use std::path::Path;

use serde::Serialize;

/// 同一时刻只有一个写入方的文件。临时文件固定叫 `<文件名>.tmp`，崩溃留下的由下次写入盖掉。
pub(crate) fn replace(path: &Path, bytes: &[u8]) -> io::Result<()> {
    let name = path.file_name().unwrap_or_default().to_string_lossy();
    replace_via(&path.with_file_name(format!("{name}.tmp")), path, bytes)
}

/// 同 [`replace`]，内容是 `value` 的 JSON；上级目录不在时先建好。
pub(crate) fn replace_json(path: &Path, value: &impl Serialize) -> io::Result<()> {
    let bytes = serde_json::to_vec_pretty(value).map_err(io::Error::other)?;
    if let Some(dir) = path.parent() {
        fs::create_dir_all(dir)?;
    }
    replace(path, &bytes)
}

/// 可能有几方同时写的文件：每次用自己的临时文件，最后改名的那份生效。
pub(crate) fn replace_shared(path: &Path, bytes: &[u8]) -> io::Result<()> {
    let name = path.file_name().unwrap_or_default().to_string_lossy();
    let unique = uuid::Uuid::new_v4().simple();
    replace_via(
        &path.with_file_name(format!(".{name}.tmp-{unique}")),
        path,
        bytes,
    )
}

fn replace_via(tmp: &Path, path: &Path, bytes: &[u8]) -> io::Result<()> {
    let written = (|| {
        let mut file = fs::File::create(tmp)?;
        file.write_all(bytes)?;
        file.sync_all()?;
        drop(file);
        fs::rename(tmp, path)
    })();
    if written.is_err() {
        let _ = fs::remove_file(tmp);
    }
    written
}

#[cfg(test)]
mod tests {
    use super::*;

    fn names(dir: &Path) -> Vec<String> {
        let mut names: Vec<_> = fs::read_dir(dir)
            .unwrap()
            .map(|e| e.unwrap().file_name().into_string().unwrap())
            .collect();
        names.sort();
        names
    }

    #[test]
    fn replacing_leaves_only_the_new_content() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("a.json");
        fs::write(dir.path().join("a.json.tmp"), "上次崩溃留下的").unwrap();
        for write in [replace, replace_shared] {
            write(&path, b"old").unwrap();
            write(&path, b"new").unwrap();
            assert_eq!(fs::read(&path).unwrap(), b"new");
            assert_eq!(names(dir.path()), ["a.json"]);
        }
        let nested = dir.path().join("sub/b.json");
        replace_json(&nested, &[1]).unwrap();
        assert_eq!(
            serde_json::from_slice::<Vec<u8>>(&fs::read(&nested).unwrap()).unwrap(),
            [1]
        );
    }

    #[test]
    fn a_failed_replacement_keeps_the_target_and_removes_the_temporary_file() {
        let dir = tempfile::tempdir().unwrap();
        // 目标是有内容的文件夹，改名一定失败。
        let path = dir.path().join("a.json");
        fs::create_dir(&path).unwrap();
        fs::write(path.join("kept"), "").unwrap();
        for write in [replace, replace_shared] {
            assert!(write(&path, b"new").is_err());
            assert_eq!(names(dir.path()), ["a.json"]);
            assert_eq!(names(&path), ["kept"]);
        }
    }
}
