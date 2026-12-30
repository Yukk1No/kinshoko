//! 分享包往返与排除项的行为测试。

use super::*;
use crate::library::{ContentRating, ImageEdit as Edit, ImportSource, Library, TagOrigin};
use crate::package::VolumeLimits;
use std::path::Path;

fn png(path: &Path, rgb: [u8; 3]) {
    image::RgbaImage::from_pixel(5, 4, image::Rgba([rgb[0], rgb[1], rgb[2], 255]))
        .save(path)
        .unwrap();
}

fn tick(_: ShareProgress) -> Result<(), PackageError> {
    Ok(())
}

fn fixture() -> (tempfile::TempDir, Library, String) {
    let dir = tempfile::tempdir().unwrap();
    let source = dir.path().join("source.png");
    png(&source, [20, 40, 90]);
    let library = Library::create(&dir.path().join("lib"), "角色参考").unwrap();
    let image = library
        .import(ImportSource {
            paths: vec![source],
        })
        .wait()
        .items[0]
        .outcome
        .image_id()
        .unwrap()
        .to_owned();
    (dir, library, image)
}

#[test]
fn swapped_same_size_share_packages_never_create_or_register_a_library() {
    let (dir, library, image) = fixture();
    let path = dir.path().join("share.ksk");
    let export = |note: &str| {
        library
            .edit(
                std::slice::from_ref(&image),
                &[Edit::SetNote { text: note.into() }],
            )
            .unwrap();
        library
            .export_share_package(
                &path,
                ShareExportOptions::default(),
                None,
                &[],
                VolumeLimits::default(),
                &mut tick,
            )
            .unwrap();
        // Store entries uncompressed so UUIDs and hashes cannot affect the archive length.
        let mut zip = zip::ZipArchive::new(std::fs::File::open(&path).unwrap()).unwrap();
        let mut writer = zip::ZipWriter::new(std::io::Cursor::new(Vec::new()));
        let options = zip::write::SimpleFileOptions::default()
            .compression_method(zip::CompressionMethod::Stored);
        for index in 0..zip.len() {
            let mut entry = zip.by_index(index).unwrap();
            writer.start_file(entry.name(), options).unwrap();
            std::io::copy(&mut entry, &mut writer).unwrap();
        }
        writer.finish().unwrap().into_inner()
    };
    let a = export("A");
    let b = export("B");
    assert_eq!(a.len(), b.len());
    let mut device = crate::DeviceLibraries::open(&dir.path().join("app")).unwrap();
    let target = tempfile::tempdir().unwrap();
    for (original, replacement) in [(&a, &b), (&b, &a)] {
        std::fs::write(&path, original).unwrap();
        let preview = read_share_package(&path).unwrap();
        let id = preview.package_id.as_deref().unwrap();
        assert!(
            PackageReader::open_confirmed_share(&path, id)
                .unwrap()
                .is_some()
        );
        std::fs::write(&path, replacement).unwrap();
        let other = read_share_package(&path).unwrap();
        assert_eq!(preview.library_name, other.library_name);
        assert_eq!(preview.image_count, other.image_count);
        assert_ne!(preview.package_id, other.package_id);
        let confirmed = PackageReader::open_confirmed_share(&path, id).unwrap();
        if let Some(reader) = confirmed {
            let copy = device.create(&target.path().join("copy"), "copy").unwrap();
            reader
                .import_share_into(&path, &copy, None, &mut tick)
                .unwrap();
        }
        assert!(device.libraries().is_empty());
        assert_eq!(std::fs::read_dir(target.path()).unwrap().count(), 0);
    }
}

fn cancel_when_archive_is_readable(dir: &Path) -> Result<(), PackageError> {
    // Wait for a readable root manifest and ZIP directory, regardless of package size.
    if std::fs::read_dir(dir).unwrap().any(|entry| {
        let path = entry.unwrap().path();
        path.extension().is_some_and(|ext| ext == "partial") && PackageReader::open(&path).is_ok()
    }) {
        return Err(PackageError::Cancelled);
    }
    Ok(())
}

#[test]
fn late_cancellation_preserves_an_existing_share_package() {
    let (_dir, library, image) = fixture();
    let exports = tempfile::tempdir().unwrap();
    let out = exports.path().join("share.ksk");
    let export = |progress: &mut dyn FnMut(ShareProgress) -> Result<(), PackageError>| {
        library.export_share_package(
            &out,
            ShareExportOptions::default(),
            None,
            &[],
            VolumeLimits::default(),
            progress,
        )
    };
    export(&mut tick).unwrap();
    let previous = std::fs::read(&out).unwrap();
    library
        .edit(
            &[image],
            &[Edit::SetNote {
                text: "Changed".into(),
            }],
        )
        .unwrap();

    let result = export(&mut |_| cancel_when_archive_is_readable(exports.path()));
    let kept_previous = std::fs::read(&out).unwrap() == previous;
    assert!(
        matches!(
            result,
            Err(SharePackageError::Package(PackageError::Cancelled))
        ) && kept_previous,
        "expected cancellation and the original package, got {result:?}; previous package preserved: {kept_previous}"
    );
    assert_eq!(std::fs::read_dir(exports.path()).unwrap().count(), 1);

    export(&mut tick).unwrap();
    assert!(std::fs::read(&out).unwrap() != previous);
    assert_eq!(read_share_package(&out).unwrap().image_count, 1);
    assert_eq!(std::fs::read_dir(exports.path()).unwrap().count(), 1);
}

#[test]
fn late_cancellation_leaves_no_first_share_package() {
    let (_dir, library, _) = fixture();
    let exports = tempfile::tempdir().unwrap();
    let out = exports.path().join("share.ksk");

    let result = library.export_share_package(
        &out,
        ShareExportOptions::default(),
        None,
        &[],
        VolumeLimits::default(),
        &mut |_| cancel_when_archive_is_readable(exports.path()),
    );

    let remaining = std::fs::read_dir(exports.path()).unwrap().count();
    assert!(
        matches!(
            result,
            Err(SharePackageError::Package(PackageError::Cancelled))
        ) && remaining == 0,
        "expected cancellation and no files, got {result:?}; remaining entries: {remaining}"
    );
}

#[test]
fn share_round_trip_restores_live_images_folders_notes_links_rating_and_tags() {
    let (dir, library, image) = fixture();
    library
        .edit(
            std::slice::from_ref(&image),
            &[Edit::SetNote {
                text: "手动备注".into(),
            }],
        )
        .unwrap();
    let folder = library.create_folder("姿势", None).unwrap();
    library
        .edit(
            std::slice::from_ref(&image),
            &[Edit::AddToFolder { folder_id: folder }],
        )
        .unwrap();
    let before = library.share_export_preview().unwrap();
    assert_eq!(before.image_count, 1);
    assert_eq!(library.sidebar().unwrap().all, 1);
    library.set_safe_mode(false);
    library
        .edit(
            std::slice::from_ref(&image),
            &[Edit::SetRating {
                rating: ContentRating::Explicit,
            }],
        )
        .unwrap();
    library.set_safe_mode(true);
    assert_eq!(library.sidebar().unwrap().all, 0);
    assert_eq!(library.share_export_preview().unwrap(), before);
    let out = dir.path().join("角色参考.ksk");
    library
        .export_share_package(
            &out,
            ShareExportOptions::default(),
            None,
            &[],
            VolumeLimits::default(),
            &mut tick,
        )
        .unwrap();
    let preview = read_share_package(&out).unwrap();
    assert_eq!(preview.library_name, "角色参考");
    assert_eq!(preview.image_count, 1);
    assert_eq!(preview.total_bytes, before.total_bytes);

    let restored = Library::create(&dir.path().join("restored"), "角色参考 2").unwrap();
    import_share_package(&out, &restored, None, &mut tick).unwrap();
    restored.set_safe_mode(true);
    assert_eq!(restored.sidebar().unwrap().all, 0);
    restored.set_safe_mode(false);
    let page = restored
        .browse(&crate::library::BrowseQuery {
            scope: Default::default(),
            conditions: Default::default(),
            cursor: None,
            limit: 10,
            thumbnail_px: 128,
        })
        .unwrap();
    assert_eq!(page.total, 1);
    let id = page.cards[0].id.clone();
    let detail = restored.image(&id).unwrap();
    assert_eq!(detail.rating.effective, Some(ContentRating::Explicit));
    assert_eq!(detail.note.manual, None);
    assert_eq!(
        detail
            .note
            .sources
            .iter()
            .map(|n| n.text.as_str())
            .collect::<Vec<_>>(),
        vec!["手动备注"]
    );
    assert_eq!(
        detail
            .folders
            .iter()
            .map(|f| f.name.as_str())
            .collect::<Vec<_>>(),
        vec!["姿势"]
    );
}

#[test]
fn trash_is_never_exported_and_optional_private_parts_can_be_left_out() {
    let (dir, library, image) = fixture();
    library
        .edit(std::slice::from_ref(&image), &[Edit::Delete])
        .unwrap();
    let preview = library.share_export_preview().unwrap();
    assert_eq!(preview.image_count, 0);
    let out = dir.path().join("empty.ksk");
    library
        .export_share_package(
            &out,
            ShareExportOptions {
                include_notes: false,
                include_source_links: false,
            },
            None,
            &[],
            VolumeLimits::default(),
            &mut tick,
        )
        .unwrap();
    let reader = PackageReader::open(&out).unwrap();
    assert_eq!(reader.kind().unwrap(), PackageKind::Library);
    assert!(
        !reader
            .names()
            .any(|name| name.starts_with(ORIGINALS) && name != ORIGINALS)
    );
}

#[test]
fn a_damaged_package_imports_nothing() {
    let (dir, library, _image) = fixture();
    let out = dir.path().join("share.ksk");
    library
        .export_share_package(
            &out,
            ShareExportOptions::default(),
            None,
            &[],
            VolumeLimits::default(),
            &mut tick,
        )
        .unwrap();
    let damaged_path = dir.path().join("damaged.ksk");
    let bytes = std::fs::read(&out).unwrap();
    let mut zip = zip::ZipArchive::new(std::io::Cursor::new(bytes)).unwrap();
    let mut content = String::new();
    use std::io::Read as _;
    zip.by_name(CONTENT)
        .unwrap()
        .read_to_string(&mut content)
        .unwrap();
    let damaged_content = content.replace("\"contentVersion\":1", "\"contentVersion\":0");
    let mut writer = zip::ZipWriter::new(std::fs::File::create(&damaged_path).unwrap());
    for index in 0..zip.len() {
        let mut entry = zip.by_index(index).unwrap();
        writer
            .start_file(
                entry.name(),
                zip::write::SimpleFileOptions::default().compression_method(entry.compression()),
            )
            .unwrap();
        use std::io::Write as _;
        if entry.name() == CONTENT {
            writer.write_all(damaged_content.as_bytes()).unwrap();
        } else {
            std::io::copy(&mut entry, &mut writer).unwrap();
        }
    }
    writer.finish().unwrap();
    let restored = Library::create(&dir.path().join("restored"), "新库").unwrap();
    assert!(import_share_package(&damaged_path, &restored, None, &mut tick).is_err());
    restored.set_safe_mode(false);
    assert_eq!(
        restored
            .browse(&crate::library::BrowseQuery {
                scope: Default::default(),
                conditions: Default::default(),
                cursor: None,
                limit: 10,
                thumbnail_px: 128,
            })
            .unwrap()
            .total,
        0
    );
}

#[test]
fn package_holds_only_content_and_originals_and_no_local_paths() {
    let (dir, library, image) = fixture();
    library
        .edit(
            std::slice::from_ref(&image),
            &[Edit::SetNote {
                text: "备注".into(),
            }],
        )
        .unwrap();
    let out = dir.path().join("角色参考.ksk");
    library
        .export_share_package(
            &out,
            ShareExportOptions::default(),
            None,
            &[],
            VolumeLimits::default(),
            &mut tick,
        )
        .unwrap();
    let reader = PackageReader::open(&out).unwrap();
    let names: Vec<String> = reader.names().map(str::to_owned).collect();
    // 只有容器清单、内容快照与原图：没有回收站、后台任务、其他图库或应用偏好的段。
    for name in &names {
        assert!(
            name == crate::package::ROOT_MANIFEST
                || name == CONTENT
                || (name.starts_with(ORIGINALS) && name != ORIGINALS),
            "unexpected entry: {name}"
        );
    }
    let bytes = reader.read(CONTENT, CONTENT_LIMIT).unwrap();
    let text = String::from_utf8(bytes).unwrap();
    // 本机绝对路径不进包：图库根目录与导入来源的目录都不能出现。
    let root = dir.path().to_string_lossy().replace(char::from(92), "/");
    assert!(
        !text.replace(char::from(92), "/").contains(&root),
        "content.json leaks a local path"
    );
}

mod smart_folders;

fn eagle_library(urls: &[&str]) -> (tempfile::TempDir, Library) {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path().join("sources.library");
    std::fs::create_dir(&root).unwrap();
    std::fs::write(
        root.join("metadata.json"),
        r#"{"folders":[],"applicationVersion":"4.0.0"}"#,
    )
    .unwrap();
    for (i, url) in urls.iter().enumerate() {
        let id = format!("ITEM{i:09}");
        let folder = root.join(format!("images/{id}.info"));
        std::fs::create_dir_all(&folder).unwrap();
        let path = folder.join("test.png");
        png(&path, [i as u8, 1, 2]);
        let metadata = serde_json::json!({
            "id":id, "name":"test","ext":"png","size":path.metadata().unwrap().len(),
            "width":5,"height":4,"tags":["blue","green"],"annotation":"note","url":url
        });
        std::fs::write(folder.join("metadata.json"), metadata.to_string()).unwrap();
    }
    let library = Library::create(&dir.path().join("lib"), "test").unwrap();
    let report = library.import(ImportSource { paths: vec![root] }).wait();
    assert!(
        report.from_eagle && report.items.len() == urls.len(),
        "{report:?}"
    );
    assert_eq!(library.sidebar().unwrap().all as usize, urls.len());
    (dir, library)
}

fn export_to(library: &Library, out: &Path) {
    library
        .export_share_package(
            out,
            ShareExportOptions::default(),
            None,
            &[],
            VolumeLimits::default(),
            &mut tick,
        )
        .unwrap();
}

#[test]
fn share_tags_identify_the_library_file() {
    let (dir, library) = eagle_library(&["https://example.org/a"]);
    let out = dir.path().join("tags.ksk");
    export_to(&library, &out);
    let target = Library::create(&dir.path().join("new"), "new").unwrap();
    import_share_package(&out, &target, None, &mut tick).unwrap();
    target.set_safe_mode(false);
    let page = target
        .browse(&crate::library::BrowseQuery {
            scope: Default::default(),
            conditions: Default::default(),
            cursor: None,
            limit: 10,
            thumbnail_px: 128,
        })
        .unwrap();
    let tags = target.image_tags(&page.cards[0].id, "en").unwrap();
    assert!(tags.tags.iter().flat_map(|t| &t.origins).any(|origin| {
        matches!(origin, TagOrigin::Source { source, .. } if source.starts_with("libraryFile:"))
    }));
}

#[test]
fn eagle_local_links_are_filtered_only_at_share_boundary() {
    let urls = [
        "file:///C:/Users/private",
        " FiLe:/private",
        r"C:\private",
        "d:/private",
        r"\\server\private",
        "//server/private",
        "/home/private",
        "https://example.org/a",
    ];
    let (dir, library) = eagle_library(&urls);
    let out = dir.path().join("links.ksk");
    export_to(&library, &out);
    let reader = PackageReader::open(&out).unwrap();
    let content = read_content(&reader).unwrap().content;
    assert_eq!(
        content
            .images
            .iter()
            .flat_map(|img| &img.snapshot.source_links)
            .collect::<Vec<_>>(),
        ["https://example.org/a"]
    );
    let conn = library.inner.readers.get();
    for image in content.images {
        let original = crate::library::package::snapshot(&conn, &image.id).unwrap();
        assert_eq!(original.source_links.len(), 1);
        assert_eq!(original.tags.len(), 2);
        assert_eq!(original.tags, image.snapshot.tags);
        assert_eq!(original.note, image.snapshot.note);
    }
}

#[test]
fn import_progress_advances_through_writes_and_allows_late_cancel() {
    let (dir, library, _) = fixture();
    let out = dir.path().join("test.ksk");
    export_to(&library, &out);
    let target = Library::create(&dir.path().join("new"), "new").unwrap();
    let mut events = Vec::new();
    let result = import_share_package(&out, &target, None, &mut |p| {
        let written = target.sidebar().unwrap().all;
        events.push((p, written));
        if written == 1 && p.done_bytes == p.total_bytes {
            return Err(PackageError::Cancelled);
        }
        Ok(())
    });
    assert!(
        matches!(
            result,
            Err(SharePackageError::Package(PackageError::Cancelled))
        ),
        "{events:?}"
    );
    assert!(
        events
            .windows(2)
            .all(|w| w[0].0.done_bytes <= w[1].0.done_bytes
                && w[0].0.done_files <= w[1].0.done_files)
    );
    assert!(
        events
            .iter()
            .any(|(p, n)| *n == 0 && p.done_bytes > 0 && p.done_bytes < p.total_bytes)
    );
    assert!(
        events
            .iter()
            .all(|(p, n)| *n == 1 || p.done_bytes < p.total_bytes)
    );
}

#[test]
fn batch_queries_scale_with_batches_and_reuse_tags() {
    use crate::library::package::{IMAGE_SQL, SnapshotBatch, TAG_SQL};
    use rusqlite::StatementStatus;
    let (_dir, library) = eagle_library(&["https://a.test"; 12]);
    let mut conn = library.inner.readers.get();
    let tx = conn.transaction().unwrap();
    let ids = tx
        .prepare("SELECT id FROM image ORDER BY seq")
        .unwrap()
        .query_map([], |r| r.get::<_, String>(0))
        .unwrap()
        .collect::<Result<Vec<_>, _>>()
        .unwrap();
    let mut batch = SnapshotBatch::default();
    for chunk in ids.chunks(4) {
        let images = batch
            .load(
                &tx,
                &library.info().id,
                chunk.iter().map(String::as_str),
                &mut |_| Ok(()),
            )
            .unwrap();
        assert_eq!(images.len(), 4);
        for image in images {
            assert_eq!(image.tags.len(), 2);
            assert_eq!(image.source_links, ["https://a.test"]);
            assert_eq!(image.note.as_deref(), Some("note"));
        }
    }
    assert_eq!(
        tx.prepare_cached(IMAGE_SQL)
            .unwrap()
            .get_status(StatementStatus::Run),
        3
    );
    assert_eq!(
        tx.prepare_cached(TAG_SQL)
            .unwrap()
            .get_status(StatementStatus::Run),
        1
    );
}

#[test]
fn metadata_can_cancel_before_writing_originals() {
    let (dir, library) = eagle_library(&["https://a.test"]);
    let out = dir.path().join("cancel.ksk");
    let mut checks = 0;
    let result = library.export_share_package(
        &out,
        ShareExportOptions::default(),
        None,
        &[],
        VolumeLimits::default(),
        &mut |p| {
            assert_eq!(p.done_bytes, 0);
            checks += 1;
            if checks == 2 {
                Err(PackageError::Cancelled)
            } else {
                Ok(())
            }
        },
    );
    assert!(matches!(
        result,
        Err(SharePackageError::Package(PackageError::Cancelled))
    ));
    assert!(!out.exists());
}

#[test]
fn export_size_errors_distinguish_content_and_drive_limits() {
    use crate::error_projection::ErrorKind;

    assert_eq!(
        ErrorKind::from(SharePackageError::ContentTooLarge),
        ErrorKind::ShareContentTooLarge
    );
    let volume = VolumeLimits {
        max_file_size: Some(512),
        free_bytes: None,
    };
    volume.check(512, 0).unwrap();
    let error = volume.check(513, 0).unwrap_err();
    assert_eq!(
        ErrorKind::from(error),
        ErrorKind::FileSizeLimit { limit: 512 }
    );
}

#[test]
fn entry_errors_preserve_media_failures_and_reject_corrupt_data() {
    use io::ErrorKind::*;
    // A device can also report a native file-not-found error after disconnecting.
    let missing = io::Error::from_raw_os_error(2);
    assert!(matches!(entry_error(CONTENT, missing),
        SharePackageError::Io(error) if error.raw_os_error() == Some(2)));
    for name in [CONTENT, "originals/a.png"] {
        for kind in [
            PermissionDenied,
            TimedOut,
            NotConnected,
            ConnectionReset,
            Other,
        ] {
            assert!(
                matches!(entry_error(name, io::Error::from(kind)),
                SharePackageError::Io(error) if error.kind() == kind),
                "{name}: {kind:?}"
            );
        }
        for kind in [InvalidData, InvalidInput, UnexpectedEof, NotFound] {
            assert!(matches!(entry_error(name, io::Error::from(kind)),
                SharePackageError::Damaged(detail) if detail.contains(name)));
        }
    }
}

fn sample_package(dir: &Path, count: usize, duplicate: bool, corrupt_tail: bool) -> PathBuf {
    use crate::package::{PackageWriter, RootManifest};
    use sha2::{Digest, Sha256};
    let path = dir.join("sample.ksk");
    let mut writer = PackageWriter::create(&path).unwrap();
    let mut images = Vec::new();
    for i in 0..count {
        let color = if duplicate { 0 } else { i };
        let mut bytes = std::io::Cursor::new(Vec::new());
        image::RgbImage::from_pixel(2, 2, image::Rgb([color as u8, (color >> 8) as u8, 0]))
            .write_to(&mut bytes, image::ImageFormat::Png)
            .unwrap();
        let bytes = bytes.into_inner();
        let file = format!("{ORIGINALS}{i}");
        let sha256 = if corrupt_tail && i + 1 == count {
            "0".repeat(64)
        } else {
            format!("{:x}", Sha256::digest(&bytes))
        };
        writer.add_deflated(&file, &bytes).unwrap();
        images.push(ShareImage {
            id: i.to_string(),
            file,
            size: bytes.len() as u64,
            folders: vec![],
            snapshot: ImageSnapshot {
                sha256,
                original_name: format!("{i}.png"),
                width: 2,
                height: 2,
                collected_at: 0,
                tags: vec![],
                note: Some(i.to_string()),
                source_links: vec![],
                rating: None,
            },
        });
    }
    let content = ShareContent {
        content_version: CONTENT_VERSION,
        library_id: "source".into(),
        library_name: "source".into(),
        exported_at: 0,
        images,
        folders: vec![],
        smart_folders: None,
    };
    writer
        .add_deflated(CONTENT, &serde_json::to_vec(&content).unwrap())
        .unwrap();
    writer
        .publish(&RootManifest::new(
            PackageKind::Library,
            0,
            0,
            vec![],
            vec![],
        ))
        .unwrap()
}

#[test]
fn private_share_batches_bound_both_commit_phases() {
    use rusqlite::functions::FunctionFlags;
    let dir = tempfile::tempdir().unwrap();
    let path = sample_package(dir.path(), 2048, false, false);
    let library = Library::create(&dir.path().join("new"), "new").unwrap();
    // A separate connection sees the same data_version throughout a writer transaction.
    library
        .inner
        .writer
        .run(|conn| {
            let observer = rusqlite::Connection::open(conn.path().unwrap())?;
            conn.create_scalar_function(
                "observed_version",
                0,
                FunctionFlags::SQLITE_UTF8,
                move |_| observer.query_row("PRAGMA data_version", [], |r| r.get::<_, i64>(0)),
            )?;
            conn.execute_batch(
                "CREATE TEMP TABLE phases(phase TEXT, version INTEGER);
             CREATE TEMP TRIGGER intent AFTER INSERT ON import_pending
             BEGIN INSERT INTO phases VALUES ('intent', observed_version()); END;
             CREATE TEMP TRIGGER content AFTER INSERT ON image
             BEGIN INSERT INTO phases VALUES ('content', observed_version()); END;",
            )
        })
        .unwrap();
    PackageReader::open(&path)
        .unwrap()
        .import_staged_share(&path, &library, None, &mut tick)
        .unwrap();
    let counts = library
        .inner
        .writer
        .run(|conn| {
            conn.query_row(
                "SELECT count(*),count(DISTINCT version) FILTER(WHERE phase='intent'),
            count(DISTINCT version) FILTER(WHERE phase='content') FROM phases",
                [],
                |r| {
                    Ok((
                        r.get::<_, i64>(0)?,
                        r.get::<_, i64>(1)?,
                        r.get::<_, i64>(2)?,
                    ))
                },
            )
        })
        .unwrap();
    assert_eq!(counts, (4096, 64, 64));
}

#[test]
fn private_share_checks_tail_before_writes_and_keeps_duplicate_sources() {
    for (count, corrupt) in [(3, true), (3, false), (33, false)] {
        let dir = tempfile::tempdir().unwrap();
        let path = sample_package(dir.path(), count, true, corrupt);
        let library = Library::create(&dir.path().join("new"), "new").unwrap();
        let result = PackageReader::open(&path)
            .unwrap()
            .import_staged_share(&path, &library, None, &mut tick);
        assert_eq!(result.is_err(), corrupt);
        let counts = library
            .inner
            .readers
            .get()
            .query_row(
                "SELECT count(*), (SELECT count(DISTINCT source) FROM image_source) FROM image",
                [],
                |r| Ok((r.get::<_, i64>(0)?, r.get::<_, i64>(1)?)),
            )
            .unwrap();
        assert_eq!(counts, if corrupt { (0, 0) } else { (1, count as i64) });
    }
}

#[test]
fn private_share_reports_the_failing_image_and_never_signals_completion() {
    let dir = tempfile::tempdir().unwrap();
    let path = sample_package(dir.path(), 3, false, false);
    for staged in [false, true] {
        let target = Library::create(&dir.path().join(staged.to_string()), "new").unwrap();
        target
            .inner
            .writer
            .run(|db| {
                db.execute_batch(
            "CREATE TRIGGER reject_middle BEFORE INSERT ON image WHEN NEW.original_name='1.png'
             BEGIN SELECT RAISE(ABORT,'middle rejected'); END;"
        )
            })
            .unwrap();
        let mut events = vec![];
        let mut report = |p| {
            events.push(p);
            Ok(())
        };
        let reader = PackageReader::open(&path).unwrap();
        let result = if staged {
            reader.import_staged_share(&path, &target, None, &mut report)
        } else {
            reader.import_share_into(&path, &target, None, &mut report)
        };
        assert!(
            matches!(result, Err(SharePackageError::ImageNotImported { file, .. }) if file == "originals/1")
        );
        assert!(events.iter().all(|p| p.done_bytes < p.total_bytes));
        if !staged {
            assert_eq!(target.sidebar().unwrap().all, 1);
        }
    }
}

#[test]
fn private_share_reserves_completion_until_members_and_smart_folders_commit() {
    use crate::library::{SmartFolderEdit, SmartFolderScope};
    use crate::search::{ConditionInput, SearchInput, TermInput};
    use crate::tag_catalog::TagCatalog;
    let (dir, source, image) = fixture();
    let folder = source.create_folder("folder", None).unwrap();
    source
        .edit(
            &[image],
            &[Edit::AddToFolder {
                folder_id: folder.clone(),
            }],
        )
        .unwrap();
    let catalog = TagCatalog::open(&dir.path().join("catalog")).unwrap();
    source
        .create_smart_folder(
            SmartFolderEdit {
                name: "recent".into(),
                parent: None,
                containing_folder_id: Some(folder.clone()),
                scope: SmartFolderScope::Folder { id: folder },
                query: SearchInput {
                    conditions: vec![ConditionInput {
                        any: vec![TermInput::Collected {
                            after: None,
                            before: None,
                            within_days: Some(7),
                        }],
                        negate: false,
                    }],
                    exact: false,
                },
            },
            catalog.inspect().unwrap(),
        )
        .unwrap();
    let path = dir.path().join("share.ksk");
    source
        .export_share_package(
            &path,
            ShareExportOptions::default(),
            Some(&catalog.inspect().unwrap()),
            &[],
            VolumeLimits::default(),
            &mut tick,
        )
        .unwrap();
    for table in ["folder_member", "smart_folder"] {
        let target = Library::create(&dir.path().join(table), "new").unwrap();
        target.inner.writer.run(move |db| db.execute_batch(&format!(
            "CREATE TRIGGER reject BEFORE INSERT ON {table} BEGIN SELECT RAISE(ABORT,'failed'); END;"
        ))).unwrap();
        let mut last = None;
        let result = PackageReader::open(&path).unwrap().import_staged_share(
            &path,
            &target,
            None,
            &mut |p| {
                assert!(p.done_bytes < p.total_bytes);
                last = Some(p);
                Ok(())
            },
        );
        assert!(
            matches!(result, Err(SharePackageError::Library(_))),
            "{result:?}"
        );
        assert_eq!(last.unwrap().done_files, 1);
    }
}

#[test]
fn share_export_rejects_original_paths_outside_the_store_before_opening_files() {
    let (dir, library, _) = fixture();
    let db = rusqlite::Connection::open(library.info().root.join(crate::library::DB_FILE)).unwrap();
    db.execute("UPDATE image SET rel_path='../source.png'", [])
        .unwrap();
    let out = dir.path().join("invalid.ksk");
    let result = library.export_share_package(
        &out,
        ShareExportOptions::default(),
        None,
        &[],
        VolumeLimits::default(),
        &mut tick,
    );
    assert!(result.is_err());
    assert!(!out.exists());
}
