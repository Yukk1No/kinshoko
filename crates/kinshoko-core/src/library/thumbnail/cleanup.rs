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
    root.join(CACHE_DIR)
        .join(THUMBS_DIR)
        .join(PIPELINE)
        .join("retire")
}

fn finish(root: &Path, sha: &str) -> io::Result<()> {
    let marker = queue(root).join(sha);
    if !original_exists(root, sha)? {
        pack(root).remove_prefix(&format!("{sha}-"))?;
        let dir = placeholder_dir(root, sha);
        if dir.try_exists()? {
            for entry in fs::read_dir(dir)? {
                let entry = entry?;
                let path = entry.path();
                let known_label = path
                    .file_stem()
                    .and_then(|n| n.to_str())
                    .and_then(|n| n.strip_prefix(sha))
                    .and_then(|s| s.strip_prefix('-'))
                    .is_some_and(|v| matches!(v, "p32" | "full") || v.parse::<u32>().is_ok());
                if known_label
                    && matches!(
                        path.extension().and_then(|n| n.to_str()),
                        Some("png" | "webp")
                    )
                {
                    fs::remove_file(path)?;
                }
            }
        }
    }
    fs::remove_file(marker)
}

pub(super) fn remove(root: &Path, sha: &str) -> io::Result<()> {
    let _publication = PUBLISH.lock().unwrap_or_else(|e| e.into_inner());
    let dir = queue(root);
    fs::create_dir_all(&dir)?;
    fs::File::create(dir.join(sha))?.sync_all()?;
    finish(root, sha)
}

pub(super) fn retry(root: &Path) {
    let Ok(entries) = fs::read_dir(queue(root)) else {
        return;
    };
    for entry in entries.flatten() {
        let name = entry.file_name();
        if let Some(sha) = name.to_str().filter(|s| valid_sha(s)) {
            let _publication = PUBLISH.lock().unwrap_or_else(|e| e.into_inner());
            let _ = finish(root, sha);
        }
    }
}
