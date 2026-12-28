//! 导入的中断恢复、去重、重试与长路径（#46）。
//! 全部通过 `Library` 的对外接口，用临时目录里的真 SQLite 与真文件。

use std::path::{Path, PathBuf};

use image::RgbaImage;
use kinshoko_core::Library;
use kinshoko_core::fidelity::{DEFAULT_DOWNSCALE, thumbnail_pipeline};
use kinshoko_core::library::{BrowseQuery, ImportOutcome};

#[path = "support/library.rs"]
mod support_library;
use support_library::{import_all, write_png};

fn count(library: &Library) -> u32 {
    library
        .browse(&BrowseQuery {
            scope: Default::default(),
            conditions: Default::default(),
            cursor: None,
            limit: 1,
            thumbnail_px: 256,
        })
        .unwrap()
        .total
}

fn kind(outcome: &ImportOutcome) -> &'static str {
    match outcome {
        ImportOutcome::Imported { .. } => "imported",
        ImportOutcome::Merged { .. } => "merged",
        ImportOutcome::Unsupported => "unsupported",
        ImportOutcome::EmptyFile => "emptyFile",
        ImportOutcome::ReadFailed { .. } => "failed",
        ImportOutcome::Refreshed { .. } => "refreshed",
        ImportOutcome::NewVersion { .. } => "newVersion",
        ImportOutcome::TrashDuplicate { .. } => "trashDuplicate",
        ImportOutcome::SkippedDeleted => "skippedDeleted",
    }
}

#[test]
fn retrying_after_a_partial_failure_only_processes_the_failed_items_and_never_duplicates() {
    let dir = tempfile::tempdir().unwrap();
    let library = Library::create(&dir.path().join("lib"), "库").unwrap();
    let src = dir.path().join("参考");
    let good = write_png(&src.join("好图.png"), 12, 8, 1);
    write_png(&src.join("子/另一张.png"), 12, 8, 2);
    let broken = src.join("子/坏图.png");
    let head = std::fs::read(&good).unwrap();
    std::fs::write(&broken, &head[..20]).unwrap();

    let first = import_all(&library, std::slice::from_ref(&src));
    assert_eq!(count(&library), 2);
    let retry = first.retry_source().expect("有失败项可重试");
    assert_eq!(retry.paths, vec![broken.clone()]);

    // 没修好就重试：仍然失败，不多出记录。
    let again = import_all(&library, &retry.paths);
    assert_eq!(again.items.len(), 1);
    assert_eq!(kind(&again.items[0].outcome), "failed");
    assert_eq!(count(&library), 2);

    // 修好后重试：只补上那一项。
    write_png(&broken, 12, 8, 3);
    let fixed = import_all(&library, &again.retry_source().unwrap().paths);
    assert_eq!(fixed.items.len(), 1);
    assert_eq!(kind(&fixed.items[0].outcome), "imported");
    assert_eq!(fixed.retry_source(), None);
    assert_eq!(count(&library), 3);

    // 整个文件夹再导一遍也不会重复。
    let whole = import_all(&library, std::slice::from_ref(&src));
    assert!(whole.items.iter().all(|i| kind(&i.outcome) == "merged"));
    assert_eq!(count(&library), 3);
}

/// PNG chunk 用的 CRC-32（IEEE）。
fn crc32(bytes: &[u8]) -> u32 {
    let mut crc = !0u32;
    for &b in bytes {
        crc ^= u32::from(b);
        for _ in 0..8 {
            crc = if crc & 1 == 1 {
                (crc >> 1) ^ 0xEDB8_8320
            } else {
                crc >> 1
            };
        }
    }
    !crc
}

/// 容器与尺寸都有效、但像素压缩流损坏的 PNG：IDAT 的 zlib 头改成 0，CRC 重算。
fn write_png_with_damaged_pixels(path: &Path) {
    write_png(path, 12, 8, 9);
    let mut bytes = std::fs::read(path).unwrap();
    let at = bytes.windows(4).position(|w| w == b"IDAT").unwrap();
    let len = u32::from_be_bytes(bytes[at - 4..at].try_into().unwrap()) as usize;
    bytes[at + 4] = 0;
    bytes[at + 5] = 0;
    let crc = crc32(&bytes[at..at + 4 + len]);
    bytes[at + 4 + len..at + 8 + len].copy_from_slice(&crc.to_be_bytes());
    std::fs::write(path, bytes).unwrap();
}

fn files_under(dir: &Path) -> usize {
    std::fs::read_dir(dir).map_or(0, |entries| {
        entries
            .map(|e| e.unwrap().path())
            .map(|p| if p.is_dir() { files_under(&p) } else { 1 })
            .sum()
    })
}

#[test]
fn damaged_compressed_pixels_are_a_read_failure() {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path().join("lib");
    let library = Library::create(&root, "库").unwrap();
    let src = dir.path().join("参考");
    write_png(&src.join("好图.png"), 12, 8, 1);
    let broken = src.join("坏像素.png");
    write_png_with_damaged_pixels(&broken);
    image::open(&broken).expect_err("像素确实不可解码");
    let (w, h) = image::image_dimensions(&broken).expect("容器与尺寸仍有效");
    assert_eq!((w, h), (12, 8));

    let first = import_all(&library, std::slice::from_ref(&src));
    let outcomes: Vec<_> = first.items.iter().map(|i| kind(&i.outcome)).collect();
    assert_eq!(outcomes, ["failed", "imported"], "{first:?}");
    assert_eq!(count(&library), 1, "坏像素不作为参考图发布");
    let retry = first.retry_source().expect("坏像素是可重试的读取失败");
    assert_eq!(retry.paths, vec![broken.clone()]);
    assert_eq!(
        files_under(&root.join("originals")),
        1,
        "不遗留坏图的原文件"
    );
    assert_eq!(files_under(&root.join(".staging")), 0, "不遗留暂存");

    // 不留 pending：重开没有要撤回的项。
    drop(library);
    let library = Library::open(&root).unwrap();
    assert!(library.recovery().interrupted.is_empty());
    assert_eq!(count(&library), 1);

    // 修好后只重试这一项。
    write_png(&broken, 12, 8, 3);
    let fixed = import_all(&library, &retry.paths);
    assert_eq!(fixed.items.len(), 1);
    assert_eq!(kind(&fixed.items[0].outcome), "imported");
    assert_eq!(fixed.retry_source(), None);
    assert_eq!(count(&library), 2);
}

#[cfg(windows)]
fn path_len(path: &Path) -> usize {
    use std::os::windows::ffi::OsStrExt;
    path.as_os_str().encode_wide().count()
}

#[cfg(not(windows))]
fn path_len(path: &Path) -> usize {
    path.as_os_str().len()
}

/// Extend the absolute path past the limit in the filesystem's path units.
fn deep_dir(base: &Path, min_len: usize) -> PathBuf {
    let mut dir = std::path::absolute(base).unwrap();
    let mut i = 0;
    while path_len(&dir) <= min_len {
        dir.push(format!(
            "很长的文件夹名称_{i:02}_abcdefghijklmnopqrstuvwxyz"
        ));
        i += 1;
    }
    dir
}

#[test]
fn files_and_libraries_deeper_than_260_characters_import_and_reopen() {
    let dir = tempfile::tempdir().unwrap();
    let src = deep_dir(&dir.path().join("来源"), 300);
    let file = write_png_long(&src.join("长路径里的图.png"), 9);
    assert!(path_len(&file) > 260);
    let root = deep_dir(&dir.path().join("库"), 270);
    let index = root
        .join("cache/thumbs")
        .join(thumbnail_pipeline(DEFAULT_DOWNSCALE))
        .join("sdr/pack/index.sqlite");
    assert!(path_len(&index) > 260);
    #[cfg(windows)]
    eprintln!(
        "Thumbnail index path: {} UTF-16 units, {} UTF-8 bytes",
        path_len(&index),
        index.to_str().unwrap().len()
    );

    let library = Library::create(&root, "深处的库").unwrap();
    let id = library.info().id;
    let report = import_all(&library, std::slice::from_ref(&src));
    let ImportOutcome::Imported { image_id } = &report.items[0].outcome else {
        panic!("{:?}", report.items[0].outcome)
    };
    let original = library.original_path(image_id).unwrap();
    assert!(path_len(&original) > 260);
    assert_eq!(
        std::fs::read(&original).unwrap(),
        std::fs::read(&file).unwrap()
    );
    let thumbnail = library.thumbnail(image_id, 256).unwrap();
    let bytes = std::fs::read(&thumbnail).unwrap();
    assert!(index.is_file());
    assert_eq!(image::load_from_memory(&bytes).unwrap().width(), 12);
    drop(library);

    // Force the reopened reader to use the pack, with neither the original nor
    // the loose compatibility thumbnail available.
    let offline = original.with_extension("offline");
    std::fs::rename(&original, &offline).unwrap();
    std::fs::remove_file(&thumbnail).unwrap();
    let read_only = Library::open_read_only(&root, &id).unwrap();
    let cached = read_only.thumbnail(image_id, 256).unwrap();
    assert_eq!(std::fs::read(cached).unwrap(), bytes);
    drop(read_only);
    std::fs::rename(&offline, &original).unwrap();

    let canonical_root = std::fs::canonicalize(&root).unwrap();
    #[cfg(windows)]
    assert!(canonical_root.to_str().unwrap().starts_with(r"\\?\"));
    let reopened = Library::open(&canonical_root).unwrap();
    let info = reopened.info();
    assert_eq!(info.id, id);
    assert_eq!(info.root, canonical_root);
    assert_eq!(count(&reopened), 1);
    // A fit derivative uses the same pack and is never prewarmed by import.
    let fit = reopened.display_scaled(image_id, 6).unwrap();
    let fit_bytes = std::fs::read(fit.path).unwrap();
    assert_eq!(image::load_from_memory(&fit_bytes).unwrap().width(), 6);
}

/// `image::save` 不一定支持长路径，先编码到内存再用标准库写。
fn write_png_long(path: &Path, seed: u8) -> PathBuf {
    std::fs::create_dir_all(path.parent().unwrap()).unwrap();
    let mut bytes = Vec::new();
    RgbaImage::from_fn(12, 8, |x, y| image::Rgba([seed, x as u8, y as u8, 255]))
        .write_to(
            &mut std::io::Cursor::new(&mut bytes),
            image::ImageFormat::Png,
        )
        .unwrap();
    std::fs::write(path, bytes).unwrap();
    path.to_path_buf()
}

#[test]
fn importing_the_same_bytes_twice_keeps_one_image_with_both_sources() {
    let dir = tempfile::tempdir().unwrap();
    let library = Library::create(&dir.path().join("lib"), "库").unwrap();
    let first = write_png(&dir.path().join("下载/原图.png"), 12, 8, 7);
    let second = dir.path().join("另一处/复制的.png");
    std::fs::create_dir_all(second.parent().unwrap()).unwrap();
    std::fs::copy(&first, &second).unwrap();

    let a = import_all(&library, std::slice::from_ref(&first));
    let b = import_all(&library, std::slice::from_ref(&second));

    let ImportOutcome::Imported { image_id } = &a.items[0].outcome else {
        panic!("{:?}", a.items[0].outcome)
    };
    assert_eq!(
        b.items[0].outcome,
        ImportOutcome::Merged {
            image_id: image_id.clone()
        }
    );
    assert_eq!(count(&library), 1);
    let mut locations: Vec<PathBuf> = library
        .image_sources(image_id)
        .unwrap()
        .into_iter()
        .map(|s| s.location)
        .collect();
    locations.sort();
    let mut expected = vec![
        std::path::absolute(&first).unwrap(),
        std::path::absolute(&second).unwrap(),
    ];
    expected.sort();
    assert_eq!(locations, expected);
}

#[test]
fn reimport_restores_the_missing_original_under_the_same_image_id() {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path().join("library");
    let library = Library::create(&root, "A").unwrap();
    let path = write_png(&dir.path().join("input.png"), 8, 6, 1);
    let id = support_library::import_one(&library, &path);
    library
        .edit(
            std::slice::from_ref(&id),
            &[kinshoko_core::library::ImageEdit::SetNote {
                text: "keep me".into(),
            }],
        )
        .unwrap();
    let original = library.original_path(&id).unwrap();
    std::fs::remove_file(&original).unwrap();

    let report = import_all(&library, std::slice::from_ref(&path));
    assert_eq!(
        report.items[0].outcome,
        ImportOutcome::Merged {
            image_id: id.clone()
        }
    );
    assert_eq!(
        std::fs::read(&original).unwrap(),
        std::fs::read(path).unwrap()
    );
    assert_eq!(count(&library), 1);
    assert_eq!(files_under(&root.join(".staging")), 0);
    drop(library);
    let reopened = Library::open(&root).unwrap();
    assert!(reopened.recovery().interrupted.is_empty());
    assert_eq!(reopened.original_path(&id).unwrap(), original);
    assert_eq!(
        reopened.image(&id).unwrap().note.manual.as_deref(),
        Some("keep me")
    );
}

#[test]
fn reimport_rejects_conflicting_or_unreadable_originals() {
    let dir = tempfile::tempdir().unwrap();
    let library = Library::create(&dir.path().join("library"), "A").unwrap();
    let path = write_png(&dir.path().join("input.png"), 8, 6, 2);
    let id = support_library::import_one(&library, &path);
    let original = library.original_path(&id).unwrap();
    let mut bad = std::fs::read(&path).unwrap();
    bad[0] ^= 1;
    std::fs::write(&original, &bad).unwrap();
    let retry = || import_all(&library, std::slice::from_ref(&path));
    assert_eq!(kind(&retry().items[0].outcome), "failed");
    assert_eq!(std::fs::read(&original).unwrap(), bad);
    std::fs::remove_file(&original).unwrap();
    std::fs::create_dir(&original).unwrap();
    assert_eq!(kind(&retry().items[0].outcome), "failed");
    assert!(original.is_dir());
    assert_eq!(count(&library), 1);
}
