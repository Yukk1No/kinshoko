use super::reader::safe_name;
use super::*;
use std::io::Write;
use std::path::Path;

fn manifest(features: &[&str], sections: Vec<Section>) -> RootManifest {
    RootManifest::new(
        PackageKind::Backup,
        1_791_158_400_000,
        480,
        features.iter().map(|f| f.to_string()).collect(),
        sections,
    )
}

fn section(name: &str, required: bool) -> Section {
    Section {
        name: name.into(),
        required,
        entry: format!("{name}/"),
        size: None,
        sha256: None,
    }
}

fn no_tick(_: u64) -> Result<(), PackageError> {
    Ok(())
}

fn write_package(target: &Path, m: &RootManifest, zip64: bool) {
    let mut w = PackageWriter::create(target).unwrap();
    if zip64 {
        w.force_zip64();
    }
    w.add_deflated("a/清单.json", b"{\"x\":1}").unwrap();
    let body = vec![7u8; 3 << 20];
    let sha = w
        .add_stored(
            "a/原图",
            &mut body.as_slice(),
            body.len() as u64,
            &mut no_tick,
        )
        .unwrap();
    assert_eq!(sha.len(), 64);
    w.publish(m).unwrap();
}

/// 写到原始 ZIP：根清单任意改写，用来模拟别的版本写出的包。
fn raw_zip(target: &Path, files: &[(&str, &[u8])]) {
    let mut zip = zip::ZipWriter::new(std::fs::File::create(target).unwrap());
    for (name, bytes) in files {
        zip.start_file(*name, zip::write::SimpleFileOptions::default())
            .unwrap();
        zip.write_all(bytes).unwrap();
    }
    zip.finish().unwrap();
}

#[test]
fn round_trip_keeps_bytes_and_compression_methods() {
    let dir = tempfile::tempdir().unwrap();
    let target = dir.path().join("备份.ksk");
    let m = manifest(&["f"], vec![section("a", true)]);
    write_package(&target, &m, false);

    let reader = PackageReader::open(&target).unwrap();
    assert_eq!(reader.manifest(), &m);
    assert_eq!(reader.kind().unwrap(), PackageKind::Backup);
    assert_eq!(reader.read("a/清单.json", 100).unwrap(), b"{\"x\":1}");
    let mut out = Vec::new();
    assert_eq!(
        reader.copy_into("a/原图", &mut out, 3 << 20).unwrap(),
        3 << 20
    );
    assert!(out.iter().all(|b| *b == 7));
    // 超出给定上限时不读。
    assert!(reader.read("a/原图", 10).is_err());

    let mut raw = zip::ZipArchive::new(std::fs::File::open(&target).unwrap()).unwrap();
    assert_eq!(
        raw.by_name("a/原图").unwrap().compression(),
        zip::CompressionMethod::Stored
    );
    assert_eq!(
        raw.by_name("a/清单.json").unwrap().compression(),
        zip::CompressionMethod::Deflated
    );
    // 临时文件已改名发布，文件夹里只有成品。
    let names: Vec<_> = std::fs::read_dir(dir.path())
        .unwrap()
        .map(|e| e.unwrap().file_name())
        .collect();
    assert_eq!(names, vec![std::ffi::OsString::from("备份.ksk")]);
}

#[test]
fn a_target_name_at_the_length_limit_still_publishes() {
    let dir = tempfile::tempdir().unwrap();
    let target = dir.path().join(format!("{}.ksk", "a".repeat(250)));
    write_package(&target, &manifest(&[], vec![]), false);
    assert!(PackageReader::open(&target).is_ok());
    assert_eq!(std::fs::read_dir(dir.path()).unwrap().count(), 1);
}

#[test]
fn zip64_records_and_more_than_65535_entries_read_back() {
    let dir = tempfile::tempdir().unwrap();
    let target = dir.path().join("大.ksk");
    let mut w = PackageWriter::create(&target).unwrap();
    w.force_zip64();
    for i in 0..=u16::MAX as u32 + 1 {
        let body = i.to_le_bytes();
        w.add_stored(&format!("o/{i}"), &mut body.as_slice(), 4, &mut no_tick)
            .unwrap();
    }
    let m = manifest(&[], Vec::new());
    w.publish(&m).unwrap();

    let reader = PackageReader::open(&target).unwrap();
    assert_eq!(reader.entry_sizes().len(), u16::MAX as usize + 3);
    assert_eq!(reader.read("o/65536", 4).unwrap(), 65536u32.to_le_bytes());
}

#[test]
fn dropping_an_unfinished_package_leaves_the_existing_file() {
    let dir = tempfile::tempdir().unwrap();
    let target = dir.path().join("备份.ksk");
    std::fs::write(&target, b"old").unwrap();
    let mut w = PackageWriter::create(&target).unwrap();
    let temp = w.temp_path().to_path_buf();
    assert!(!temp.to_string_lossy().ends_with(".ksk"));
    let body = vec![1u8; 4 << 20];
    let mut ticks = 0;
    let stopped = w.add_stored("x", &mut body.as_slice(), body.len() as u64, &mut |_| {
        ticks += 1;
        if ticks == 2 {
            Err(PackageError::Cancelled)
        } else {
            Ok(())
        }
    });
    assert!(matches!(stopped, Err(PackageError::Cancelled)));
    drop(w);
    assert!(!temp.exists());
    assert_eq!(std::fs::read(&target).unwrap(), b"old");
}

#[test]
fn a_source_that_changed_size_is_refused() {
    let dir = tempfile::tempdir().unwrap();
    let mut w = PackageWriter::create(&dir.path().join("x.ksk")).unwrap();
    let body = vec![1u8; 10];
    assert!(matches!(
        w.add_stored("big", &mut body.as_slice(), 9, &mut no_tick),
        Err(PackageError::Damaged(_))
    ));
    assert!(matches!(
        w.add_stored("small", &mut body.as_slice(), 11, &mut no_tick),
        Err(PackageError::Damaged(_))
    ));
}

#[test]
fn newer_versions_kinds_and_required_features_need_an_update() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("p.ksk");

    let mut newer = manifest(&[], Vec::new());
    newer.format_version = FORMAT_VERSION + 1;
    let mut value = serde_json::to_value(&newer).unwrap();
    // 更新的版本可以带这个版本读不懂的字段。
    value["sections"] = serde_json::json!("将来的写法");
    raw_zip(&path, &[(ROOT_MANIFEST, value.to_string().as_bytes())]);
    assert!(matches!(
        PackageReader::open(&path),
        Err(PackageError::NeedsUpdate)
    ));
    assert!(looks_like_package(&path));

    let mut kind = manifest(&[], Vec::new());
    kind.kind = "将来".into();
    raw_zip(
        &path,
        &[(ROOT_MANIFEST, &serde_json::to_vec(&kind).unwrap())],
    );
    let reader = PackageReader::open(&path).unwrap();
    assert!(matches!(reader.kind(), Err(PackageError::NeedsUpdate)));

    let features = manifest(&["f", "将来的能力"], Vec::new());
    assert!(matches!(
        features.require(&["f"], &[]),
        Err(PackageError::NeedsUpdate)
    ));
    assert!(features.require(&["f", "将来的能力"], &[]).is_ok());

    let sections = manifest(&[], vec![section("a", true), section("将来必需", true)]);
    assert!(matches!(
        sections.require(&[], &["a"]),
        Err(PackageError::NeedsUpdate)
    ));
    let optional = manifest(&[], vec![section("a", true), section("将来可选", false)]);
    assert!(optional.require(&[], &["a"]).is_ok());
    assert_eq!(optional.unknown_optional_sections(&["a"]), vec!["将来可选"]);
}

#[test]
fn ordinary_zips_and_other_files_are_not_packages() {
    let dir = tempfile::tempdir().unwrap();
    let plain = dir.path().join("散图.zip");
    raw_zip(&plain, &[("a.png", b"png")]);
    assert!(matches!(
        PackageReader::open(&plain),
        Err(PackageError::NotAPackage)
    ));
    let other = dir.path().join("manifest.zip");
    raw_zip(
        &other,
        &[(ROOT_MANIFEST, b"{\"format\":\"kinshoko.backup\"}")],
    );
    assert!(matches!(
        PackageReader::open(&other),
        Err(PackageError::NotAPackage)
    ));
    let text = dir.path().join("x.ksk");
    std::fs::write(&text, b"not a zip").unwrap();
    assert!(!looks_like_package(&text));
}

#[test]
fn unsafe_or_duplicate_entry_names_reject_the_whole_package() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("p.ksk");
    let m = serde_json::to_vec(&manifest(&[], Vec::new())).unwrap();
    for bad in [
        "../逃出",
        "a/../../b",
        "a\\b",
        "C:/x",
        "a/CON.txt",
        "a/b.",
        "/abs",
    ] {
        raw_zip(&path, &[(ROOT_MANIFEST, &m), (bad, b"x")]);
        assert!(
            matches!(PackageReader::open(&path), Err(PackageError::Damaged(_))),
            "{bad}"
        );
    }
    raw_zip(&path, &[(ROOT_MANIFEST, &m), ("a/X", b"1"), ("a/x", b"2")]);
    assert!(matches!(
        PackageReader::open(&path),
        Err(PackageError::Damaged(_))
    ));
    assert!(safe_name("originals/ab/abcdef"));
    assert!(safe_name("snapshot/groups/g.captures/截图 1.png"));
}

#[test]
fn volume_limits_are_checked_before_writing() {
    let fat32 = VolumeLimits {
        free_bytes: Some(100 << 30),
        max_file_size: Some(FAT32_MAX_FILE),
    };
    assert!(fat32.check(FAT32_MAX_FILE, 0).is_ok());
    assert!(matches!(
        fat32.check(FAT32_MAX_FILE + 1, 0),
        Err(PackageError::TooLargeForVolume { .. })
    ));
    let small = VolumeLimits {
        free_bytes: Some(1000),
        max_file_size: None,
    };
    assert!(small.check(900, 100).is_ok());
    assert!(matches!(
        small.check(900, 101),
        Err(PackageError::NoSpace {
            needed: 1001,
            free: 1000
        })
    ));
    assert!(VolumeLimits::default().check(u64::MAX, u64::MAX).is_ok());
}

#[test]
fn copy_to_removes_target_file_on_overflow() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("p.ksk");
    let m = serde_json::to_vec(&manifest(&[], Vec::new())).unwrap();
    let payload = vec![b'x'; 4096];
    raw_zip(&path, &[(ROOT_MANIFEST, &m), ("data.bin", &payload)]);

    let reader = PackageReader::open(&path).unwrap();
    let target = dir.path().join("out.bin");
    let err = reader.copy_to("data.bin", &target, 1024).unwrap_err();
    assert_eq!(err.kind(), std::io::ErrorKind::InvalidData);
    assert!(!target.exists(), "overflowed target file must be removed");
}

/// 记下读了多少字节的来源。
struct Counted<R> {
    inner: R,
    read: u64,
}

impl<R: std::io::Read> std::io::Read for Counted<R> {
    fn read(&mut self, buf: &mut [u8]) -> std::io::Result<usize> {
        let n = self.inner.read(buf)?;
        self.read += n as u64;
        Ok(n)
    }
}

#[test]
fn reading_gives_exactly_the_recorded_size_or_fails() {
    use std::io::Read;
    for (size, recorded, read) in [
        (0, 0, Some(0)),
        (4096, 4096, Some(4096)),
        // 多出来：多读一字节就停。
        (4097, 4096, None),
        (1, 0, None),
        (u64::MAX, 100_000, None),
        // 不够。
        (4095, 4096, None),
        (0, 1, None),
        (4096, u64::MAX, None),
    ] {
        let mut source = Counted {
            inner: std::io::repeat(7).take(size),
            read: 0,
        };
        let mut out = Vec::new();
        let result = std::io::copy(&mut Exactly::new(&mut source, recorded), &mut out);
        assert_eq!(out.len() as u64, size.min(recorded), "多出来的不写出");
        assert_eq!(source.read, size.min(recorded.saturating_add(1)));
        match read {
            Some(read) => assert_eq!(result.unwrap(), read),
            None => assert_eq!(result.unwrap_err().kind(), std::io::ErrorKind::InvalidData),
        }
    }
}

#[test]
fn copy_to_removes_a_file_shorter_than_recorded() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("p.ksk");
    let m = serde_json::to_vec(&manifest(&[], Vec::new())).unwrap();
    raw_zip(&path, &[(ROOT_MANIFEST, &m), ("data.bin", &[b'x'; 4096])]);
    let reader = PackageReader::open(&path).unwrap();
    let target = dir.path().join("out.bin");
    let err = reader.copy_to("data.bin", &target, 4097).unwrap_err();
    assert_eq!(err.kind(), std::io::ErrorKind::InvalidData);
    assert!(!target.exists());
    assert_eq!(reader.copy_to("data.bin", &target, 4096).unwrap(), 4096);
}
