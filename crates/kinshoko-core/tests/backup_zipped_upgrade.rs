use super::*;

fn legacy_backup(device: &Device, edit: &Edit<'_>) -> (PathBuf, String) {
    let db = rusqlite::Connection::open(device.main.info().root.join("library.sqlite")).unwrap();
    db.execute_batch(
        "PRAGMA user_version = 24;
         INSERT INTO tag VALUES ('artist-id','artist',0);
         INSERT INTO tag_name VALUES ('artist-id','en','artist');
         INSERT INTO tag_fact SELECT id,'artist-id','model:old',0.9 FROM image;
         INSERT INTO tag_fact SELECT id,'artist-id','pixiv:1',NULL FROM image LIMIT 1;",
    )
    .unwrap();
    drop(db);
    let target = target(device.dir.path());
    let snapshot = device.backup(&target, at(0, 1));
    assert!(snapshot.complete);
    let zip = zip_folder(
        &device.dir.path().join("old.zip"),
        Zipping {
            dir: &target.dir().join("kinshoko-backup"),
            prefix: "",
            method: CompressionMethod::Stored,
            large_file: false,
            edit,
        },
    );
    (zip, snapshot.snapshot_id)
}

#[test]
fn v24_zip_restores_with_the_current_artist_rules() {
    let device = Device::new();
    let (zip, id) = legacy_backup(&device, &keep);
    let before = std::fs::read(&zip).unwrap();
    let into = device.dir.path().join("restored");
    let report = BackupSource::open(&zip)
        .unwrap()
        .restore(RestoreRequest::new(
            &id,
            &into,
            &device.groups,
            at(2, 1),
            &fresh_catalog(),
        ))
        .unwrap();
    assert!(report.check.passed());
    assert_eq!(report.check.originals.checked, 5);
    let copy = report
        .libraries
        .iter()
        .find(|l| l.old_id == device.main.info().id)
        .unwrap();
    let library = Library::open(&copy.library.root).unwrap();
    let origins: Vec<_> = device
        .main_images
        .iter()
        .flat_map(|id| {
            library
                .image_tags(id, "en")
                .unwrap()
                .tags
                .into_iter()
                .flat_map(|tag| tag.origins)
        })
        .collect();
    assert!(matches!(
        origins.as_slice(),
        [kinshoko_core::library::TagOrigin::Source { .. }]
    ));
    assert_eq!(std::fs::read(zip).unwrap(), before);
}

#[test]
fn mismatched_pre_upgrade_tag_digest_cannot_be_laundered_by_upgrade() {
    use kinshoko_core::backup::RestoreProblem;
    let device = Device::new();
    let (zip, id) = legacy_backup(&device, &|path, bytes| {
        if !path.ends_with("/manifest.json") {
            return Some(bytes);
        }
        let mut manifest: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
        let entry = manifest["libraries"]
            .as_array_mut()
            .unwrap()
            .iter_mut()
            .find(|v| v["id"] == device.main.info().id)
            .unwrap();
        let facts = entry["curation"]
            .as_array_mut()
            .unwrap()
            .iter_mut()
            .find(|v| v["table"] == "tag_fact")
            .unwrap();
        facts["sha256"] = serde_json::Value::String("0".repeat(64));
        Some(serde_json::to_vec(&manifest).unwrap())
    });
    let into = device.dir.path().join("restored");
    let result = BackupSource::open(&zip)
        .unwrap()
        .restore(RestoreRequest::new(
            &id,
            &into,
            &device.groups,
            at(2, 1),
            &fresh_catalog(),
        ));
    assert!(
        matches!(result, Err(BackupError::Incomplete(e)) if matches!(*e, RestoreProblem::LibraryMismatch {..}))
    );
    assert!(entries(&into).is_empty());
}
