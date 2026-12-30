//! Exercise package boundaries with real libraries, files and restore journals.
//! All interruptions are triggered by progress or a publication checkpoint.

#[path = "support/backup_device.rs"]
mod backup_device;
#[path = "support/restore.rs"]
mod restore_support;
#[path = "support/zip_archive.rs"]
mod zip_archive;

use std::cell::Cell;
use std::fs;
use std::io::{Cursor, Read, Write};
use std::path::{Path, PathBuf};
use std::process::Command;

use backup_device::{Device, at, import};
use kinshoko_core::application_settings_backup::ApplicationSettingsBackup;
use kinshoko_core::backup::{
    BackupError, BackupPackage, BackupSource, BackupSources, PackageExport, PackageExportReport,
    RestoreControl, RestoreProblem, RestoreRequest, RestoreSelection, ScopeSelection,
    compute_scope, export_backup_package, pending_restores, recover_restores, settle_restores,
};
use kinshoko_core::library::{
    ImageEdit, ShareExportOptions, SharePackageError, import_share_package, read_share_package,
};
use kinshoko_core::package::{PackageError, PackageReader, VolumeLimits};
use kinshoko_core::reference_groups::ReferenceGroups;
use kinshoko_core::tag_catalog::{CatalogInspection, TagCatalog};
use kinshoko_core::{AppSettings, DeviceLibraries, Library, ViewerBackground};
use restore_support::fresh_catalog;
use sha2::{Digest, Sha256};
use zip_archive::write_zip;

fn backup(device: &Device, path: &Path, settings: Option<&[u8]>) -> PackageExportReport {
    export(device, path, settings, &|| false, &mut |_| {}).unwrap()
}

fn export(
    device: &Device,
    path: &Path,
    settings: Option<&[u8]>,
    cancelled: &dyn Fn() -> bool,
    progress: &mut dyn FnMut(kinshoko_core::package::WriteProgress),
) -> Result<PackageExportReport, BackupError> {
    let libraries = device.registry();
    let scope = compute_scope(
        &libraries,
        &device.groups.list().unwrap(),
        &ScopeSelection::All,
    );
    export_backup_package(
        &PackageExport {
            scope: &scope,
            sources: &BackupSources {
                libraries: &libraries,
                groups: &device.groups,
            },
            catalog: None,
            settings,
            at: at(0, 1),
            volume: VolumeLimits::default(),
        },
        path,
        cancelled,
        progress,
    )
}

#[test]
fn cancelled_backup_replacement_releases_leases_and_keeps_the_previous_snapshot() {
    let dir = tempfile::tempdir().unwrap();
    let file = dir.path().join("backup.ksk");
    let device = Device::new();
    let first = backup(&device, &file, None);
    let before = fs::read(&file).unwrap();
    device.curate();
    let stop = Cell::new(false);
    let result = export(&device, &file, None, &|| stop.get(), &mut |p| {
        if p.done_bytes > 0 && p.done_bytes < p.total_bytes {
            stop.set(true);
        }
    });
    assert!(stop.get());
    assert!(matches!(
        result,
        Err(BackupError::Package(PackageError::Cancelled))
    ));
    assert!(!device.main.originals_leased());
    assert!(!device.old.originals_leased());
    assert_eq!(fs::read_dir(dir.path()).unwrap().count(), 1);
    assert_eq!(fs::read(&file).unwrap(), before);
    let dest = Destination::open(dir.path());
    let previous = BackupSource::open(&file)
        .unwrap()
        .restore(dest.request(&first.snapshot_id))
        .unwrap();
    assert!(previous.check.passed());
    assert!(previous.groups.is_empty());
    let replacement = backup(&device, &file, None);
    assert_ne!(replacement.package_id, first.package_id);
    assert_eq!(
        BackupPackage::open(&file).unwrap().summary().groups.len(),
        2
    );
}

struct Destination {
    into: PathBuf,
    groups: ReferenceGroups,
    catalog: CatalogInspection,
}

impl Destination {
    fn open(root: &Path) -> Self {
        let into = root.join("copies");
        fs::create_dir_all(&into).unwrap();
        Self {
            into,
            groups: ReferenceGroups::open(&root.join("groups")).unwrap(),
            catalog: fresh_catalog(),
        }
    }

    fn request<'a>(&'a self, id: &'a str) -> RestoreRequest<'a> {
        RestoreRequest::new(id, &self.into, &self.groups, at(1, 1), &self.catalog)
    }

    fn assert_empty(&self) {
        assert_eq!(fs::read_dir(&self.into).unwrap().count(), 0);
        assert!(self.groups.list().unwrap().is_empty());
        assert!(pending_restores(&self.groups).unwrap().is_empty());
    }
}

// Only materialize small fixtures. The ZIP64 stress case adds its entries separately.
fn entries(path: &Path) -> Vec<(String, Vec<u8>)> {
    let mut zip = zip::ZipArchive::new(fs::File::open(path).unwrap()).unwrap();
    (0..zip.len())
        .map(|index| {
            let mut entry = zip.by_index(index).unwrap();
            let mut bytes = Vec::new();
            entry.read_to_end(&mut bytes).unwrap();
            (entry.name().to_owned(), bytes)
        })
        .collect()
}

#[test]
fn settings_only_survives_missing_originals_and_preserves_local_preferences() {
    let dir = tempfile::tempdir().unwrap();
    let file = dir.path().join("backup.ksk");
    let exported = {
        let device = Device::new();
        let mut settings = AppSettings::open(&device.dir.path().join("config")).unwrap();
        settings
            .set_viewer_background(ViewerBackground::Light)
            .unwrap();
        settings.set_wall_density(400).unwrap();
        let mut tags = TagCatalog::open(&device.dir.path().join("tags")).unwrap();
        tags.create_group("Portable", None).unwrap();
        let bytes = ApplicationSettingsBackup::export_bytes(&settings, &tags).unwrap();
        backup(&device, &file, Some(&bytes))
    };
    let mut files = entries(&file);
    files.retain(|(name, _)| !name.starts_with("originals/"));
    write_zip(&file, &files);

    let dest = Destination::open(dir.path());
    let package = BackupPackage::open(&file).unwrap();
    assert_eq!(package.package_id(), exported.package_id);
    let bytes = package.settings().unwrap().unwrap();
    let preview = ApplicationSettingsBackup::inspect(&bytes).unwrap();
    let config = dir.path().join("config");
    let mut local = AppSettings::open(&config).unwrap();
    local
        .set_viewer_background(ViewerBackground::Checker)
        .unwrap();
    local.set_wall_density(200).unwrap();
    let mut catalog = TagCatalog::open(&dir.path().join("tags")).unwrap();
    catalog.create_group("Previous", None).unwrap();
    ApplicationSettingsBackup::restore_checked(
        &mut local,
        &mut catalog,
        &bytes,
        &preview.fingerprint,
    )
    .unwrap();
    let saved = AppSettings::open(&config).unwrap();
    assert_eq!(saved.viewer_background(), Some(ViewerBackground::Light));
    assert_eq!(saved.wall_density(), 200);
    let groups = catalog.group_definitions().unwrap();
    assert_eq!(groups.len(), 1);
    assert_eq!(groups[0].name, "Portable");
    dest.assert_empty();

    let error = BackupSource::Package(Box::new(package))
        .restore(dest.request(&exported.snapshot_id))
        .unwrap_err();
    assert!(
        matches!(error, BackupError::Incomplete(e) if matches!(*e, RestoreProblem::OriginalMissing { .. }))
    );
    dest.assert_empty();
}

#[test]
fn legacy_snapshot_without_database_sizes_restores_only_the_intact_library() {
    let dir = tempfile::tempdir().unwrap();
    let file = dir.path().join("legacy.ksk");
    let device = Device::new();
    device.curate();
    let exported = backup(&device, &file, None);
    let main = device.main.info().id.clone();
    let old = device.old.info().id.clone();
    let cross = device
        .groups
        .list()
        .unwrap()
        .into_iter()
        .find(|g| g.library_ids.len() == 2)
        .unwrap();
    let first = device.main_images[0].clone();
    let original = fs::read(device.main.reveal_original(&first).unwrap()).unwrap();
    drop(device);

    let mut files = entries(&file);
    let (_, manifest) = files
        .iter_mut()
        .find(|(name, _)| name == "snapshot/manifest.json")
        .unwrap();
    let mut json: serde_json::Value = serde_json::from_slice(manifest).unwrap();
    for library in json["libraries"].as_array_mut().unwrap() {
        assert!(
            library
                .as_object_mut()
                .unwrap()
                .remove("databaseSize")
                .is_some()
        );
    }
    *manifest = serde_json::to_vec(&json).unwrap();
    let prefix = format!("snapshot/libraries/{old}/");
    let (_, db) = files
        .iter_mut()
        .find(|(name, _)| name.starts_with(&prefix))
        .unwrap();
    db[0] ^= 1;
    write_zip(&file, &files);
    let before = fs::read(&file).unwrap();

    let dest = Destination::open(dir.path());
    let source = BackupSource::open(&file).unwrap();
    let id = &exported.snapshot_id;
    let error = source.restore(dest.request(id)).unwrap_err();
    assert!(
        matches!(error, BackupError::Incomplete(e) if matches!(*e, RestoreProblem::LibraryMismatch { .. }))
    );
    dest.assert_empty();

    let mut selection = RestoreSelection {
        libraries: vec![main.clone()],
        names: [(main.clone(), "Recovered".into())].into(),
        groups: vec![cross.id],
    };
    let missing = source.restore(RestoreRequest {
        selection: Some(&selection),
        ..dest.request(id)
    });
    assert!(matches!(
        missing,
        Err(BackupError::GroupNeedsLibrary { group, .. }) if group == cross.name
    ));
    dest.assert_empty();

    selection.groups.clear();
    let report = source
        .restore(RestoreRequest {
            selection: Some(&selection),
            ..dest.request(id)
        })
        .unwrap();
    assert!(report.check.passed(), "{:?}", report.check);
    assert_eq!(report.check.originals.checked, 3);
    assert_eq!(report.libraries.len(), 1);
    assert!(report.groups.is_empty());
    let restored = &report.libraries[0];
    assert_eq!(restored.old_id, main);
    let copy = Library::open(&restored.library.root).unwrap();
    copy.set_safe_mode(false);
    assert_ne!(copy.info().id, main);
    assert_eq!(copy.info().name, "Recovered");
    let sidebar = copy.sidebar().unwrap();
    assert_eq!((sidebar.all, sidebar.trash), (2, 1));
    assert_eq!(
        fs::read(copy.reveal_original(&first).unwrap()).unwrap(),
        original
    );
    assert_eq!(fs::read(&file).unwrap(), before);
}

#[test]
fn naming_conflicts_reject_the_whole_batch_and_retry_preserves_the_existing_library() {
    let dir = tempfile::tempdir().unwrap();
    let dest = Destination::open(dir.path());
    let occupied = dest.into.join("Taken");
    let existing = Library::create(&occupied, "Taken").unwrap();
    let marker = occupied.join("keep");
    fs::write(&marker, b"local").unwrap();
    let existing_id = existing.info().id.clone();
    drop(existing);

    let file = dir.path().join("backup.ksk");
    let device = Device::new();
    device.curate();
    let exported = backup(&device, &file, None);
    let source = BackupSource::open(&file).unwrap();
    let a = device.main.info().id.clone();
    let b = device.old.info().id.clone();
    let restore = |left: &str, right: &str| {
        source.restore(RestoreRequest {
            selection: Some(&RestoreSelection {
                libraries: vec![a.clone(), b.clone()],
                groups: exported.groups.iter().map(|g| g.id.clone()).collect(),
                names: [(a.clone(), left.to_owned()), (b.clone(), right.to_owned())].into(),
            }),
            existing: &["Registered".into()],
            ..dest.request(&exported.snapshot_id)
        })
    };
    for name in ["Taken", " registered ", "sTuDy"] {
        assert!(
            matches!(
                restore("Study", name),
                Err(BackupError::LibraryNameTaken { .. })
            ),
            "{name}"
        );
        assert_eq!(fs::read_dir(&dest.into).unwrap().count(), 1);
        assert!(dest.groups.list().unwrap().is_empty());
        assert!(pending_restores(&dest.groups).unwrap().is_empty());
    }

    let report = restore("Study", "Archive").unwrap();
    assert!(report.check.passed(), "{:?}", report.check);
    assert_eq!((report.libraries.len(), report.groups.len()), (2, 2));
    assert_eq!(Library::inspect(&occupied).unwrap().id, existing_id);
    assert_eq!(fs::read(&marker).unwrap(), b"local");
    assert_eq!(fs::read_dir(&dest.into).unwrap().count(), 3);
    for (old, name) in [(a, "Study"), (b, "Archive")] {
        let restored = report.libraries.iter().find(|l| l.old_id == old).unwrap();
        assert_eq!(restored.library.name, name);
        assert_ne!(restored.library.id, old);
        assert_eq!(
            Library::inspect(&dest.into.join(name)).unwrap().id,
            restored.library.id
        );
    }
}

fn share(library: &Library, file: &Path) {
    library
        .export_share_package(
            file,
            ShareExportOptions {
                include_notes: false,
                include_source_links: false,
            },
            None,
            &[],
            VolumeLimits::default(),
            &mut |_| Ok(()),
        )
        .unwrap();
}

#[test]
fn share_cancel_preserves_the_previous_file_and_retry_excludes_trash_and_notes() {
    let dir = tempfile::tempdir().unwrap();
    let file = dir.path().join("share.ksk");
    let device = Device::new();
    share(&device.main, &file);
    let before = fs::read(&file).unwrap();
    let previous = read_share_package(&file).unwrap();
    assert_eq!(previous.image_count, 3);
    device.curate();
    device
        .main
        .edit(
            &device.main_images[..1],
            &[ImageEdit::SetNote {
                text: "private-note".into(),
            }],
        )
        .unwrap();

    let result = device.main.export_share_package(
        &file,
        ShareExportOptions::default(),
        None,
        &[],
        VolumeLimits::default(),
        &mut |p| {
            if p.done_files == 1 && p.done_files < p.total_files {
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
    assert_eq!(fs::read(&file).unwrap(), before);
    assert_eq!(fs::read_dir(dir.path()).unwrap().count(), 1);

    share(&device.main, &file);
    drop(device);
    let preview = read_share_package(&file).unwrap();
    assert_eq!(preview.image_count, 2);
    assert_ne!(preview.package_id, previous.package_id);
    assert!(
        PackageReader::open_confirmed_share(&file, previous.package_id.as_deref().unwrap())
            .unwrap()
            .is_none()
    );
    assert!(BackupPackage::open_preview(&file).unwrap().is_none());
    let reader = PackageReader::open_confirmed_share(&file, preview.package_id.as_deref().unwrap())
        .unwrap()
        .unwrap();
    assert!(!reader.names().any(|n| n.starts_with("settings/")));
    assert_eq!(
        reader
            .names()
            .filter(|n| n.starts_with("originals/"))
            .count(),
        2
    );
    let content = String::from_utf8(reader.read("library/content.json", 1 << 20).unwrap()).unwrap();
    assert!(!content.contains("private-note"));

    let copy = Library::create(&dir.path().join("imported"), "Imported").unwrap();
    reader
        .import_share_into(&file, &copy, None, &mut |_| Ok(()))
        .unwrap();
    let sidebar = copy.sidebar().unwrap();
    assert_eq!(
        (sidebar.all, sidebar.trash, sidebar.folders.len()),
        (2, 0, 1)
    );
}

#[test]
fn corrupt_last_share_original_is_detected_before_any_folder_or_image_is_written() {
    let dir = tempfile::tempdir().unwrap();
    let file = dir.path().join("share.ksk");
    let device = Device::new();
    device.curate();
    share(&device.main, &file);
    let mut files = entries(&file);
    let (_, last) = files
        .iter_mut()
        .rev()
        .find(|(name, _)| name.starts_with("originals/"))
        .unwrap();
    // Keep length and a valid ZIP CRC so this reaches original verification.
    last[0] ^= 1;
    write_zip(&file, &files);
    assert_eq!(read_share_package(&file).unwrap().image_count, 2);
    let copy = Library::create(&dir.path().join("copy"), "Copy").unwrap();
    let mut verified_bytes = 0;
    let result = import_share_package(&file, &copy, None, &mut |p| {
        verified_bytes = p.done_bytes;
        assert_eq!(p.done_files, 0);
        Ok(())
    });
    assert!(matches!(result, Err(SharePackageError::Damaged(_))));
    assert!(verified_bytes > 0);
    let sidebar = copy.sidebar().unwrap();
    assert_eq!(sidebar.all, 0);
    assert!(sidebar.folders.is_empty());
}

#[test]
fn truncated_archives_and_invalid_entry_names_fail_at_both_package_boundaries() {
    let dir = tempfile::tempdir().unwrap();
    let device = Device::new();
    let file = dir.path().join("input.ksk");
    let inbox = dir.path().join("inbox");
    fs::create_dir(&inbox).unwrap();
    let marker = dir.path().join("outside");
    fs::write(&marker, b"local").unwrap();
    let broken = inbox.join("broken.ksk");
    for is_backup in [true, false] {
        if is_backup {
            backup(&device, &file, None);
            BackupSource::open(&file).unwrap();
        } else {
            share(&device.main, &file);
            read_share_package(&file).unwrap();
        }
        let bytes = fs::read(&file).unwrap();
        for len in [0, 4, bytes.len() / 2, bytes.len() - 20] {
            fs::write(&broken, &bytes[..len]).unwrap();
            assert!(BackupSource::open(&broken).is_err(), "len={len}");
            assert!(read_share_package(&broken).is_err(), "len={len}");
        }
        let mut files = entries(&file);
        for name in [
            "../outside",
            "nested/../outside",
            r"..\outside",
            "MANIFEST.JSON",
        ] {
            files.push((name.into(), b"unused".to_vec()));
            write_zip(&broken, &files);
            files.pop();
            assert!(
                matches!(
                    BackupSource::open(&broken),
                    Err(BackupError::Package(PackageError::Damaged(_)))
                ),
                "{name}"
            );
            assert!(
                matches!(
                    read_share_package(&broken),
                    Err(SharePackageError::Package(PackageError::Damaged(_)))
                ),
                "{name}"
            );
            assert_eq!(fs::read(&marker).unwrap(), b"local");
            assert_eq!(fs::read_dir(&inbox).unwrap().count(), 1);
        }
    }
}

// Expand one real export into a ZIP64 file list. Reuse the payload so the test
// exercises indexing and verification without creating thousands of disk files.
fn large_share(file: &Path, count: u64) -> u64 {
    let source = tempfile::tempdir().unwrap();
    let library = Library::create(&source.path().join("source"), "Source").unwrap();
    import(&library, source.path(), &[1]);
    share(&library, file);
    let reader = PackageReader::open(file).unwrap();
    let mut root = reader.manifest().clone();
    let mut content: serde_json::Value =
        serde_json::from_slice(&reader.read("library/content.json", 1 << 20).unwrap()).unwrap();
    let images = content["images"].as_array_mut().unwrap();
    let template = images.pop().unwrap();
    let bytes = reader
        .read(template["file"].as_str().unwrap(), 1 << 20)
        .unwrap();
    drop(reader);

    let mut zip = zip::ZipWriter::new(Cursor::new(Vec::new()));
    let options =
        zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Stored);
    for i in 0..count {
        let name = format!("originals/{i}.png");
        zip.start_file(&name, options).unwrap();
        zip.write_all(&bytes).unwrap();
        let mut item = template.clone();
        item["id"] = i.to_string().into();
        item["file"] = name.into();
        images.push(item);
    }
    let body = serde_json::to_vec(&content).unwrap();
    drop(content);
    let section = root
        .sections
        .iter_mut()
        .find(|s| s.name == "content")
        .unwrap();
    section.size = Some(body.len() as u64);
    section.sha256 = Some(format!("{:x}", Sha256::digest(&body)));
    zip.start_file(&section.entry, options).unwrap();
    zip.write_all(&body).unwrap();
    zip.start_file("manifest.json", options).unwrap();
    serde_json::to_writer(&mut zip, &root).unwrap();
    fs::write(file, zip.finish().unwrap().into_inner()).unwrap();
    bytes.len() as u64 * count
}

#[test]
fn zip64_share_cancels_halfway_through_verification_without_writes() {
    const COUNT: u64 = 1 << 16;
    let dir = tempfile::tempdir().unwrap();
    let file = dir.path().join("large.ksk");
    let total = large_share(&file, COUNT);
    let copy = Library::create(&dir.path().join("copy"), "Copy").unwrap();
    let mut done = 0;
    let result = import_share_package(&file, &copy, None, &mut |p| {
        assert_eq!((p.total_files, p.total_bytes), (COUNT, total));
        assert_eq!(p.done_files, 0);
        assert!(p.done_bytes >= done);
        done = p.done_bytes;
        // Verification accounts for half of overall import progress.
        if done >= total / 4 {
            return Err(PackageError::Cancelled);
        }
        Ok(())
    });
    assert_eq!(done, total / 4);
    assert!(matches!(
        result,
        Err(SharePackageError::Package(PackageError::Cancelled))
    ));
    assert_eq!(copy.sidebar().unwrap().all, 0);
    assert!(copy.sidebar().unwrap().folders.is_empty());
}

#[test]
fn mid_restore_cancellation_allows_retry_on_the_same_reader() {
    let dir = tempfile::tempdir().unwrap();
    let file = dir.path().join("large.ksk");
    let device = Device::new();
    device.curate();
    let extra = (10..=137).collect::<Vec<u8>>();
    import(&device.main, &device.dir.path().join("extra"), &extra);
    let exported = backup(&device, &file, None);
    assert_eq!(exported.originals, 133);
    drop(device);

    let source = BackupSource::open(&file).unwrap();
    let dest = Destination::open(dir.path());
    let id = &exported.snapshot_id;
    let written = Cell::new(0);
    let stop = Cell::new(false);
    let cancelled = source.restore(RestoreRequest {
        control: RestoreControl {
            cancelled: &|| stop.get(),
            committing: &|| panic!("cancelled restore reached publication"),
            progress: &|p| {
                assert!(p.done_bytes >= written.replace(p.done_bytes));
                assert!(p.done_bytes < p.total_bytes);
                if p.done_bytes >= p.total_bytes / 2 {
                    stop.set(true);
                }
            },
        },
        ..dest.request(id)
    });
    assert!(stop.get());
    assert!(
        matches!(cancelled, Err(BackupError::Cancelled)),
        "{cancelled:?}"
    );
    dest.assert_empty();

    let retry = source.restore(dest.request(id)).unwrap();
    assert!(retry.check.passed(), "{:?}", retry.check);
    assert_eq!(retry.check.originals.checked, 133);
    assert_eq!((retry.libraries.len(), retry.groups.len()), (2, 2));
}

const CHILD_ROOT: &str = "KINSHOKO_SWARM_CHILD_ROOT";

fn crash_at(test: &str, root: &Path, point: &str) {
    let name = match module_path!().split_once("::") {
        Some((_, module)) => format!("{module}::{test}"),
        None => test.to_owned(),
    };
    let child = Command::new(std::env::current_exe().unwrap())
        .args([&name, "--exact", "--nocapture"])
        .env(CHILD_ROOT, root)
        .env("KINSHOKO_FAULT", point)
        .env_remove("KINSHOKO_FAULT_ACTION")
        .output()
        .unwrap();
    assert_eq!(
        child.status.code(),
        Some(99),
        "{point}: {}",
        String::from_utf8_lossy(&child.stderr)
    );
}

#[test]
fn interrupted_incremental_backup_keeps_the_previous_date_and_reuses_only_complete_files() {
    fn save(root: &Path, day: i64) -> kinshoko_core::backup::BackupReport {
        let info = Library::inspect(&root.join("source")).unwrap();
        let libraries = [kinshoko_core::RegisteredLibrary {
            id: info.id,
            name: info.name,
            root: info.root,
        }];
        let groups = ReferenceGroups::open(&root.join("source-groups")).unwrap();
        backup_device::target(root)
            .run(
                &compute_scope(&libraries, &[], &ScopeSelection::All),
                &BackupSources {
                    libraries: &libraries,
                    groups: &groups,
                },
                at(day, 1),
                &mut |_| {},
            )
            .unwrap()
    }

    if let Some(root) = std::env::var_os(CHILD_ROOT) {
        save(Path::new(&root), 1);
        panic!("backup unexpectedly finished");
    }
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path();
    let library = Library::create(&root.join("source"), "Source").unwrap();
    import(&library, root, &[1, 2]);
    let first = save(root, 0);
    assert!(first.complete);
    import(&library, root, &[3, 4, 5]);
    drop(library);
    crash_at(
        "interrupted_incremental_backup_keeps_the_previous_date_and_reuses_only_complete_files",
        root,
        "backup_after_copy@2",
    );

    let target = backup_device::target(root);
    let snapshots = target.dir().join("kinshoko-backup/snapshots");
    let partial = fs::read_dir(&snapshots)
        .unwrap()
        .map(|entry| entry.unwrap().path())
        .find(|p| p.extension().is_some_and(|e| e == "incomplete"))
        .unwrap();
    let source = BackupSource::Folder(target);
    let dates = source.snapshots().unwrap();
    assert_eq!(dates.len(), 1);
    assert_eq!(dates[0].id, first.snapshot_id);
    let dest = Destination::open(root);
    let name = partial.file_name().unwrap().to_str().unwrap();
    for id in [name, name.trim_end_matches(".incomplete")] {
        assert!(matches!(
            source.restore(dest.request(id)),
            Err(BackupError::Incomplete(_))
        ));
        dest.assert_empty();
    }
    let previous = source.restore(dest.request(&first.snapshot_id)).unwrap();
    assert!(previous.check.passed());
    assert_eq!(previous.check.originals.checked, 2);

    let retry = save(root, 2);
    assert!(retry.complete);
    assert_eq!((retry.reused, retry.copied), (4, 1));
    assert!(!partial.try_exists().unwrap());
    let current = source.restore(dest.request(&retry.snapshot_id)).unwrap();
    assert!(current.check.passed());
    assert_eq!(current.check.originals.checked, 5);
    assert_ne!(
        previous.libraries[0].library.id,
        current.libraries[0].library.id
    );
}

#[test]
fn interrupted_package_restore_recovers_at_each_publication_boundary() {
    const TEST: &str = "interrupted_package_restore_recovers_at_each_publication_boundary";
    if let Some(root) = std::env::var_os(CHILD_ROOT) {
        let root = PathBuf::from(root);
        let source = BackupSource::open(&root.join("backup.ksk")).unwrap();
        let id = &source.snapshots().unwrap()[0].id;
        let dest = Destination::open(&root);
        let mid_copy = std::env::var("KINSHOKO_FAULT").unwrap() == "mid_copy";
        source
            .restore(RestoreRequest {
                control: RestoreControl {
                    progress: &|p| {
                        if mid_copy && p.done_bytes > 0 && p.done_bytes < p.total_bytes {
                            std::process::exit(99);
                        }
                    },
                    ..RestoreControl::unattended()
                },
                ..dest.request(id)
            })
            .unwrap();
        panic!("did not reach the requested interruption");
    }

    let dir = tempfile::tempdir().unwrap();
    let root = dir.path();
    let file = root.join("backup.ksk");
    let device = Device::new();
    device.curate();
    device.main.rename("Study").unwrap();
    device.old.rename("Study").unwrap();
    let main_image = device.main_images[0].clone();
    let old_image = device.old_images[0].clone();
    backup(&device, &file, None);
    drop(device);
    let into = root.join("copies");
    fs::create_dir(&into).unwrap();
    let marker = into.join("untouched");
    fs::write(&marker, b"existing").unwrap();

    // Retry into the same destination. Only the last cut is past the commit point.
    for (point, published, groups) in [
        ("mid_copy", 0, 0),
        ("content_restore_library_published@1", 1, 0),
        ("content_restore_group_published@1", 2, 1),
        ("content_restore_committed", 2, 2),
    ] {
        crash_at(TEST, root, point);
        let dest = Destination::open(root);
        let paths: Vec<_> = fs::read_dir(&into)
            .unwrap()
            .map(|e| e.unwrap().path())
            .collect();
        assert_eq!(paths.len(), 2 + published, "{point}: {paths:?}");
        assert!(
            paths
                .iter()
                .any(|p| p.extension().is_some_and(|e| e == "incomplete"))
        );
        assert_eq!(dest.groups.list().unwrap().len(), groups, "{point}");
        let committed = point == "content_restore_committed";
        assert_eq!(
            recover_restores(&dest.groups).unwrap(),
            u32::from(!committed)
        );
        assert_eq!(recover_restores(&dest.groups).unwrap(), 0);
        assert_eq!(fs::read(&marker).unwrap(), b"existing");
        if !committed {
            assert_eq!(fs::read_dir(&into).unwrap().count(), 1, "{point}");
            assert!(pending_restores(&dest.groups).unwrap().is_empty());
            assert!(dest.groups.list().unwrap().is_empty());
        }
    }

    // A verified batch can be registered one library at a time with the backup offline.
    fs::remove_file(file).unwrap();
    let dest = Destination::open(root);
    let pending = pending_restores(&dest.groups).unwrap();
    assert_eq!(pending.len(), 1);
    assert_eq!(pending[0].libraries.len(), 2);
    let mut registry = DeviceLibraries::open(&root.join("app")).unwrap();
    for (index, library) in pending[0].libraries.iter().enumerate() {
        let (usable, errors) =
            DeviceLibraries::inspect_restored(registry.libraries(), std::slice::from_ref(library));
        assert!(errors.is_empty());
        assert_eq!(registry.add_registrations(usable).unwrap(), 1);
        settle_restores(&dest.groups, &|id| {
            registry.libraries().iter().any(|l| l.id == id)
        })
        .unwrap();
        let remaining = pending_restores(&dest.groups).unwrap();
        if index == 0 {
            assert_eq!(remaining.len(), 1);
            assert_eq!(remaining[0].libraries, pending[0].libraries[1..]);
        } else {
            assert!(remaining.is_empty());
        }
    }
    let groups = dest.groups.list().unwrap();
    assert_eq!(groups.len(), 2);
    let cross = groups.iter().find(|g| g.library_ids.len() == 2).unwrap();
    let registered = registry.libraries();
    assert_eq!(registered.len(), 2);
    assert_ne!(registered[0].name, registered[1].name);
    for (id, image) in cross.library_ids.iter().zip([main_image, old_image]) {
        let location = registered.iter().find(|l| l.id == *id).unwrap();
        let copy = Library::open(&location.root).unwrap();
        assert_eq!(copy.info().name, location.name);
        assert!(copy.reveal_original(&image).unwrap().is_file());
    }
    assert_eq!(fs::read_dir(&into).unwrap().count(), 3);
    assert_eq!(fs::read(&marker).unwrap(), b"existing");
}

#[test]
#[ignore = "BUG: share import writes images despite a mismatched content section digest"]
fn share_import_rejects_content_inconsistent_with_the_recorded_digest() {
    let dir = tempfile::tempdir().unwrap();
    let library = Library::create(&dir.path().join("source"), "Sample-A").unwrap();
    import(&library, dir.path(), &[1]);
    let file = dir.path().join("share.ksk");
    share(&library, &file);
    let mut files = entries(&file);
    let reader = PackageReader::open(&file).unwrap();
    let section = reader.manifest().section("content").unwrap();
    let expected = section.sha256.as_deref().unwrap();
    let (_, content) = files
        .iter_mut()
        .find(|(name, _)| name == &section.entry)
        .unwrap();
    assert_eq!(format!("{:x}", Sha256::digest(&*content)), expected);
    let index = content.windows(8).position(|s| s == b"Sample-A").unwrap();
    content[index + 7] = b'B';
    assert_ne!(format!("{:x}", Sha256::digest(&*content)), expected);
    drop(reader);
    write_zip(&file, &files);

    let copy = Library::create(&dir.path().join("copy"), "Copy").unwrap();
    let result = import_share_package(&file, &copy, None, &mut |_| Ok(()));
    let count = copy.sidebar().unwrap().all;
    assert!(
        matches!(result, Err(SharePackageError::Damaged(_))) && count == 0,
        "import={result:?}, images written={count}"
    );
}

#[test]
fn zipped_v24_history_upgrades_only_the_selected_date_in_a_new_copy() {
    fn collect(root: &Path, dir: &Path, files: &mut Vec<(String, Vec<u8>)>) {
        for entry in fs::read_dir(dir).unwrap() {
            let path = entry.unwrap().path();
            if path.is_dir() {
                collect(root, &path, files);
            } else {
                let relative = path.strip_prefix(root).unwrap().to_str().unwrap();
                files.push((relative.replace('\\', "/"), fs::read(path).unwrap()));
            }
        }
    }

    let dir = tempfile::tempdir().unwrap();
    let file = dir.path().join("history.zip");
    let device = Device::new();
    let source_id = device.main.info().id.clone();
    // As in backup_zipped_upgrade, model artist facts were legal before migration 25.
    let db = rusqlite::Connection::open(device.main.info().root.join("library.sqlite")).unwrap();
    db.execute_batch(
        "PRAGMA user_version = 24;
         INSERT INTO tag VALUES ('legacy','artist',0);
         INSERT INTO tag_name VALUES ('legacy','en','artist');
         INSERT INTO tag_fact SELECT id,'legacy','model:old',0.9 FROM image;
         INSERT INTO tag_fact SELECT id,'legacy','pixiv:1',NULL FROM image ORDER BY seq LIMIT 1;",
    )
    .unwrap();
    drop(db);
    let target = backup_device::target(device.dir.path());
    let first = device.backup(&target, at(0, 1));
    device.main.create_folder("Later", None).unwrap();
    let second = device.backup(&target, at(1, 1));
    assert!(first.complete && second.complete);
    let mut files = Vec::new();
    collect(target.dir(), target.dir(), &mut files);
    write_zip(&file, &files);
    let images = device.main_images.clone();
    drop(device);

    let before = fs::read(&file).unwrap();
    let dest = Destination::open(dir.path());
    let source = BackupSource::open(&file).unwrap();
    assert!(matches!(source, BackupSource::Zipped(_)));
    let dates = source.snapshots().unwrap();
    assert_eq!(dates.len(), 2);
    assert_eq!(dates[0].id, second.snapshot_id);
    assert_eq!(dates[1].id, first.snapshot_id);
    let report = source
        .restore(RestoreRequest {
            selection: Some(&RestoreSelection {
                libraries: vec![source_id],
                ..Default::default()
            }),
            ..dest.request(&first.snapshot_id)
        })
        .unwrap();
    assert!(report.check.passed(), "{:?}", report.check);
    assert_eq!(report.libraries.len(), 1);
    let copy = Library::open(&report.libraries[0].library.root).unwrap();
    assert!(copy.sidebar().unwrap().folders.is_empty());
    let mut sources = Vec::new();
    for id in images {
        for tag in copy.image_tags(&id, "en").unwrap().tags {
            sources.extend(tag.origins);
        }
    }
    assert!(
        matches!(
            sources.as_slice(),
            [kinshoko_core::library::TagOrigin::Source { source, .. }] if source == "pixiv:1"
        ),
        "{sources:?}"
    );
    assert_eq!(fs::read(file).unwrap(), before);
}
