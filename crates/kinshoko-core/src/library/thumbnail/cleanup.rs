use super::*;
use std::{fs, io};

// Imports and cleanup may arrive in either order after the library transaction commits.
pub(super) fn original_exists(root: &Path, sha: &str) -> io::Result<bool> {
    let dir = root.join(super::super::ORIGINALS_DIR).join(&sha[..2]);
    for ext in ["jpg", "png", "webp", "gif"] {
        if dir.join(format!("{sha}.{ext}")).try_exists()? {
            return Ok(true);
        }
    }
    Ok(false)
}

fn queue(root: &Path) -> PathBuf {
    pipeline_dir(root).join("retire")
}

fn remove_loose(root: &Path, shas: &[&str], failed: &mut [bool]) -> io::Result<()> {
    let entries = match fs::read_dir(placeholder_dir(root, shas[0])) {
        Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(()),
        result => result?,
    };
    for entry in entries {
        let entry = entry?;
        let name = entry.file_name();
        if let Some((sha, suffix)) = name.to_str().and_then(|s| s.split_once('-'))
            && let Ok(index) = shas.binary_search(&sha)
            && let Some((label, "png" | "webp")) = suffix.rsplit_once('.')
            && (matches!(label, "p32" | "full") || label.parse::<u32>().is_ok())
            && let Err(error) = fs::remove_file(entry.path())
            && error.kind() != io::ErrorKind::NotFound
        {
            failed[index] = true;
        }
    }
    Ok(())
}

// Called with PUBLISH held. Failed probes and failed deletions keep their own markers.
fn finish<'a>(root: &Path, shas: impl IntoIterator<Item = &'a str>) {
    let dir = queue(root);
    let mut absent = Vec::new();
    for sha in shas {
        match original_exists(root, sha) {
            Ok(false) => absent.push(sha),
            Ok(true) => {
                let _ = fs::remove_file(dir.join(sha));
            }
            Err(_) => {}
        }
    }
    let prefixes: Vec<_> = absent.iter().map(|sha| format!("{sha}-")).collect();
    if pack(root).remove_prefixes(&prefixes).is_err() {
        return;
    }
    absent.sort_unstable();
    for shard in absent.chunk_by(|a, b| a[..2] == b[..2]) {
        let mut failed = vec![false; shard.len()];
        if remove_loose(root, shard, &mut failed).is_ok() {
            for (sha, blocked) in shard.iter().zip(failed) {
                if !blocked {
                    let _ = fs::remove_file(dir.join(sha));
                }
            }
        }
    }
}

pub(super) fn remove<'a>(root: &Path, shas: impl IntoIterator<Item = &'a str>) {
    let _publication = PUBLISH.lock().unwrap_or_else(|e| e.into_inner());
    let dir = queue(root);
    if fs::create_dir_all(&dir).is_err() {
        return;
    }
    let mut seen = std::collections::HashSet::new();
    let registered = shas.into_iter().filter(|sha| {
        valid_sha(sha)
            && seen.insert(*sha)
            && fs::File::create(dir.join(sha))
                .and_then(|file| file.sync_all())
                .is_ok()
    });
    finish(root, registered);
}

pub(super) fn retry(root: &Path) {
    let _publication = PUBLISH.lock().unwrap_or_else(|e| e.into_inner());
    let Ok(entries) = fs::read_dir(queue(root)) else {
        return;
    };
    let shas: Vec<_> = entries
        .flatten()
        .filter_map(|entry| entry.file_name().into_string().ok())
        .filter(|sha| valid_sha(sha))
        .collect();
    finish(root, shas.iter().map(String::as_str));
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn permanent_delete_retries_failed_loose_cleanup_without_touching_neighbors() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path();
        let a = "aa".repeat(32);
        let b = format!("aa{}", "bb".repeat(31));
        let dir = placeholder_dir(root, &a);
        let blocked = dir.join(format!("{a}-128.png"));
        let loose = dir.join(format!("{b}-full.webp"));
        let keep = dir.join(format!("{b}-unknown.webp"));
        fs::create_dir_all(&blocked).unwrap();
        fs::write(&loose, []).unwrap();
        fs::write(&keep, []).unwrap();
        remove(root, [b.as_str(), a.as_str(), a.as_str()]);
        assert!(queue(root).join(&a).is_file());
        assert!(!queue(root).join(&b).exists());
        assert!(!loose.exists());
        fs::remove_dir(blocked).unwrap();
        retry(root);
        assert!(!loose.exists());
        assert!(keep.is_file());
        assert_eq!(fs::read_dir(queue(root)).unwrap().count(), 0);
    }

    #[test]
    fn failed_writer_lock_keeps_markers_and_retry_spares_reimported_files() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path();
        let deleted = "aa".repeat(32);
        let restored = "ab".repeat(32);
        let keys = [format!("{deleted}-128"), format!("{restored}-128")];
        let cache = pack(root);
        cache
            .put_missing(&[(keys[0].clone(), b"old"), (keys[1].clone(), b"restored")])
            .unwrap();
        let loose = placeholder_dir(root, &restored).join(format!("{}.png", keys[1]));
        fs::create_dir_all(loose.parent().unwrap()).unwrap();
        fs::write(&loose, b"restored").unwrap();

        // A directory at the lock path makes opening the writer fail on all platforms.
        let lock = queue(root)
            .parent()
            .unwrap()
            .join(SDR)
            .join("pack/writer.lock");
        fs::remove_file(&lock).unwrap();
        fs::create_dir(&lock).unwrap();
        remove(root, [deleted.as_str(), restored.as_str()]);
        for sha in [&deleted, &restored] {
            assert!(queue(root).join(sha).is_file());
        }
        fs::remove_dir(lock).unwrap();
        let originals = root
            .join(crate::library::ORIGINALS_DIR)
            .join(&restored[..2]);
        fs::create_dir_all(&originals).unwrap();
        fs::write(originals.join(format!("{restored}.png")), b"original").unwrap();
        retry(root);
        assert_eq!(cache.get(&keys[0]), None);
        assert_eq!(cache.get(&keys[1]).unwrap(), b"restored");
        assert!(loose.is_file());
        assert_eq!(fs::read_dir(queue(root)).unwrap().count(), 0);
    }
}
