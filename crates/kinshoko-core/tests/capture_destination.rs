//! 主窗口截图收藏的目标（#149）：显式目标只核对，直存按记忆、再按登记顺序兜底。
use kinshoko_core::library::SaveDestination;
use kinshoko_core::{CaptureDestinationBasis, DeviceLibraries, DeviceLibraryError};

fn at(library_id: &str, folder_id: Option<&str>) -> SaveDestination {
    SaveDestination {
        library_id: library_id.into(),
        folder_id: folder_id.map(Into::into),
    }
}

fn resolved(
    device: &mut DeviceLibraries,
    explicit: Option<&SaveDestination>,
) -> (SaveDestination, CaptureDestinationBasis) {
    let fixed = device.capture_destination(explicit).unwrap();
    assert_eq!(fixed.library.info().id, fixed.destination.library_id);
    (fixed.destination, fixed.basis)
}

#[test]
fn direct_save_uses_the_capture_memory_then_the_earliest_registered_library() {
    let dir = tempfile::tempdir().unwrap();
    let mut device = DeviceLibraries::open(&dir.path().join("app")).unwrap();
    let a = device.create(&dir.path().join("a"), "甲").unwrap();
    let b = device.create(&dir.path().join("b"), "乙").unwrap();
    let (a, b) = (a.info().id.clone(), b.info().id.clone());
    // 上次打开的是乙；没有记忆时仍取登记最早的甲。
    assert_eq!(
        resolved(&mut device, None),
        (at(&a, None), CaptureDestinationBasis::Earliest)
    );
    // 其他入口的记忆不算数。
    device.remember_import_destination(&at(&b, None)).unwrap();
    device.remember_pixiv_destination(&at(&b, None)).unwrap();
    assert_eq!(resolved(&mut device, None).0, at(&a, None));

    let folder = device
        .write(&b)
        .unwrap()
        .create_folder("手部", None)
        .unwrap();
    device
        .remember_capture_destination(&at(&b, Some(&folder)))
        .unwrap();
    assert_eq!(
        resolved(&mut device, None),
        (at(&b, Some(&folder)), CaptureDestinationBasis::Remembered)
    );
}

#[test]
fn a_deleted_remembered_folder_falls_back_to_that_librarys_unassigned() {
    let dir = tempfile::tempdir().unwrap();
    let mut device = DeviceLibraries::open(&dir.path().join("app")).unwrap();
    device.create(&dir.path().join("a"), "甲").unwrap();
    let b = device.create(&dir.path().join("b"), "乙").unwrap();
    let folder = b.create_folder("已删", None).unwrap();
    let b = b.info().id.clone();
    device
        .remember_capture_destination(&at(&b, Some(&folder)))
        .unwrap();
    device.write(&b).unwrap().delete_folder(&folder).unwrap();

    assert_eq!(
        resolved(&mut device, None),
        (at(&b, None), CaptureDestinationBasis::Remembered)
    );
}

#[test]
fn an_offline_remembered_library_keeps_its_memory_and_falls_back() {
    let dir = tempfile::tempdir().unwrap();
    let mut device = DeviceLibraries::open(&dir.path().join("app")).unwrap();
    let a = device
        .create(&dir.path().join("a"), "甲")
        .unwrap()
        .info()
        .id
        .clone();
    let b = device
        .create(&dir.path().join("b"), "乙")
        .unwrap()
        .info()
        .id
        .clone();
    device.remember_capture_destination(&at(&a, None)).unwrap();
    device.create(&dir.path().join("c"), "丙").unwrap();
    drop(device);
    std::fs::rename(dir.path().join("a"), dir.path().join("a-unplugged")).unwrap();

    let mut device = DeviceLibraries::open(&dir.path().join("app")).unwrap();
    assert_eq!(
        resolved(&mut device, None),
        (at(&b, None), CaptureDestinationBasis::Earliest)
    );
    assert_eq!(
        device.save_memory().capture_destination,
        Some(at(&a, None)),
        "暂时不可用的图库保留记忆"
    );
}

#[test]
fn an_explicit_destination_that_is_gone_reports_its_own_error_without_saving_elsewhere() {
    let dir = tempfile::tempdir().unwrap();
    let mut device = DeviceLibraries::open(&dir.path().join("app")).unwrap();
    let a = device.create(&dir.path().join("a"), "甲").unwrap();
    device.create(&dir.path().join("b"), "乙").unwrap();
    let folder = a.create_folder("要删", None).unwrap();
    let a = a.info().id.clone();
    device.write(&a).unwrap().delete_folder(&folder).unwrap();

    let explicit = at(&a, Some(&folder));
    assert!(matches!(
        device.capture_destination(Some(&explicit)),
        Err(DeviceLibraryError::Library(
            kinshoko_core::library::Error::UnknownFolder
        ))
    ));
    assert!(matches!(
        device.capture_destination(Some(&at("没登记", None))),
        Err(DeviceLibraryError::UnknownLibrary)
    ));
    let fixed = device.capture_destination(Some(&at(&a, None))).unwrap();
    assert_eq!(fixed.basis, CaptureDestinationBasis::Explicit);
}

#[test]
fn no_registered_or_no_available_library_reports_no_available_destination() {
    let dir = tempfile::tempdir().unwrap();
    let mut device = DeviceLibraries::open(&dir.path().join("app")).unwrap();
    assert!(matches!(
        device.capture_destination(None),
        Err(DeviceLibraryError::NoAvailableSaveDestination)
    ));
    device.create(&dir.path().join("a"), "甲").unwrap();
    drop(device);
    std::fs::rename(dir.path().join("a"), dir.path().join("a-unplugged")).unwrap();

    let mut device = DeviceLibraries::open(&dir.path().join("app")).unwrap();
    let error = device.capture_destination(None).unwrap_err();
    assert!(matches!(
        error,
        DeviceLibraryError::NoAvailableSaveDestination
    ));
    assert_eq!(
        serde_json::to_value(kinshoko_core::error_projection::ErrorKind::from(error)).unwrap(),
        serde_json::json!({ "code": "noAvailableSaveDestination" })
    );
}

#[test]
fn unregistering_the_remembered_library_forgets_it_in_the_same_write() {
    let dir = tempfile::tempdir().unwrap();
    let mut device = DeviceLibraries::open(&dir.path().join("app")).unwrap();
    let a = device
        .create(&dir.path().join("a"), "甲")
        .unwrap()
        .info()
        .id
        .clone();
    let b = device
        .create(&dir.path().join("b"), "乙")
        .unwrap()
        .info()
        .id
        .clone();
    device.remember_capture_destination(&at(&a, None)).unwrap();
    device.unregister(&a).unwrap();
    assert_eq!(device.save_memory().capture_destination, None);
    assert_eq!(resolved(&mut device, None).0, at(&b, None));
}
