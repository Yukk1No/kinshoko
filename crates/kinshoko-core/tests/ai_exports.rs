use crate::{
    AppSettings, Library, RegisteredLibrary,
    application_settings_backup::ApplicationSettingsBackup,
    backup::{
        BackupSources, BackupTarget, PackageExport, ScopeSelection, Stamp, compute_scope,
        export_backup_package,
    },
    reference_groups::ReferenceGroups,
    tag_catalog::TagCatalog,
};
use std::{
    fs,
    io::{Cursor, Read},
    path::Path,
};

const TOKEN: &[u8] = b"sentinel-private-byok-12093";
const CIPHER: &[u8] = b"KSBYOK\x01device-bound-cipher-fingerprint";

fn inspect(bytes: &[u8]) {
    for forbidden in [TOKEN, CIPHER, b"profiles.v1.dpapi"] {
        assert!(!bytes.windows(forbidden.len()).any(|s| s == forbidden));
    }
    if bytes.starts_with(b"PK\x03\x04") {
        let mut archive = zip::ZipArchive::new(Cursor::new(bytes)).unwrap();
        for i in 0..archive.len() {
            let mut entry = archive.by_index(i).unwrap();
            assert!(!entry.name().contains("byok"));
            let mut buf = vec![];
            entry.read_to_end(&mut buf).unwrap();
            inspect(&buf);
        }
    }
}
fn inspect_tree(dir: &Path) {
    for file in fs::read_dir(dir).unwrap() {
        let path = file.unwrap().path();
        assert!(!path.file_name().unwrap().to_string_lossy().contains("byok"));
        if path.is_dir() {
            inspect_tree(&path)
        } else {
            inspect(&fs::read(path).unwrap())
        }
    }
}
#[test]
fn ai_device_files_never_enter_archives() {
    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path();
    let device = root.join("data");
    let out = root.join("out");
    fs::create_dir_all(device.join("byok")).unwrap();
    fs::create_dir_all(&out).unwrap();
    fs::write(device.join("byok/profiles.v1.dpapi"), CIPHER).unwrap();
    fs::write(device.join("byok/profiles.v1.dpapi.tmp"), TOKEN).unwrap();
    let mut settings = AppSettings::open(&device).unwrap();
    settings.set_show_approx_source(true).unwrap();
    inspect(&fs::read(device.join("settings.json")).unwrap());
    let catalog = TagCatalog::open(&device).unwrap();
    let prefs = out.join("preferences.kinshoko-settings");
    ApplicationSettingsBackup::export(&settings, &catalog, &prefs).unwrap();
    let bytes = ApplicationSettingsBackup::read_file(&prefs).unwrap();
    let library = Library::create(&root.join("library"), "Synthetic").unwrap();
    let input = root.join("sample.png");
    image::RgbaImage::new(5, 5).save(&input).unwrap();
    library
        .import(crate::library::ImportSource { paths: vec![input] })
        .wait();
    library
        .export_share_package(
            &out.join("share.ksk"),
            Default::default(),
            None,
            &[],
            Default::default(),
            &mut |_| Ok(()),
        )
        .unwrap();
    let registry = [RegisteredLibrary {
        id: library.info().id.clone(),
        name: library.info().name.clone(),
        root: library.info().root.clone(),
    }];
    let groups = ReferenceGroups::open(&device).unwrap();
    let scope = compute_scope(&registry, &groups.list().unwrap(), &ScopeSelection::All);
    let sources = BackupSources {
        libraries: &registry,
        groups: &groups,
    };
    let at = Stamp::new(1_791_158_400_000, 480);
    let auto = out.join("auto");
    fs::create_dir(&auto).unwrap();
    assert!(
        BackupTarget::new(&auto)
            .run(&scope, &sources, at, &mut |_| {})
            .unwrap()
            .complete
    );
    for (name, settings) in [
        ("ordinary.ksk", None),
        ("private.ksk", Some(bytes.as_slice())),
    ] {
        export_backup_package(
            &PackageExport {
                scope: &scope,
                sources: &sources,
                catalog: None,
                settings,
                at,
                volume: Default::default(),
            },
            &out.join(name),
            &|| false,
            &mut |_| {},
        )
        .unwrap();
    }
    inspect_tree(&out);
}
