//! 多资料库通过 Rust 核心公开接口验收；使用临时目录中的真 SQLite 和真文件。

use kinshoko_core::library::{
    BrowseQuery, ImageEdit, ImportSource, LibraryEvent, LibraryInfo, TagEdit, TagNamespace, TagRef,
};
use kinshoko_core::{DeviceLibraries, Library};

fn query() -> BrowseQuery {
    BrowseQuery {
        scope: Default::default(),
        conditions: Default::default(),
        cursor: None,
        limit: 100,
        thumbnail_px: 256,
    }
}

fn create(root: &std::path::Path, name: &str) -> LibraryInfo {
    Library::create(root, name).unwrap().info().clone()
}

#[test]
fn registered_libraries_can_be_switched_and_the_last_choice_survives_restart() {
    let dir = tempfile::tempdir().unwrap();
    let a = Library::create(&dir.path().join("工作参考"), "工作参考").unwrap();
    let b = Library::create(&dir.path().join("私人收藏"), "私人收藏").unwrap();
    let (a, b) = (a.info().clone(), b.info().clone());
    let device_dir = dir.path().join("app");
    let mut libraries = DeviceLibraries::open(&device_dir).unwrap();
    assert!(libraries.current().is_none());

    libraries.register(&a.root).unwrap();
    libraries.register(&b.root).unwrap();
    assert_eq!(libraries.current().unwrap().info().id, b.id);
    libraries.switch(&a.id).unwrap();
    assert_eq!(libraries.current().unwrap().info().id, a.id);
    assert_eq!(libraries.libraries().len(), 2);
    drop(libraries);

    let mut reopened = DeviceLibraries::open(&device_dir).unwrap();
    assert_eq!(
        reopened.restore_last_opened().unwrap().unwrap().info().id,
        a.id
    );
}

/// 恢复出的资料库（#69）登记到本设备，但不切换过去，也不改“上次打开”。
#[test]
fn a_restored_library_is_registered_without_switching_to_it() {
    let dir = tempfile::tempdir().unwrap();
    let a = create(&dir.path().join("工作参考"), "工作参考");
    let restored = create(&dir.path().join("工作参考（恢复）"), "工作参考（恢复）");
    let device_dir = dir.path().join("app");
    let mut libraries = DeviceLibraries::open(&device_dir).unwrap();
    libraries.register(&a.root).unwrap();
    libraries.add_registration(&restored.root).unwrap();
    assert_eq!(libraries.current().unwrap().info().id, a.id);
    assert_eq!(libraries.libraries().len(), 2);
    drop(libraries);

    let mut reopened = DeviceLibraries::open(&device_dir).unwrap();
    assert_eq!(
        reopened.restore_last_opened().unwrap().unwrap().info().id,
        a.id
    );
    reopened.switch(&restored.id).unwrap();
}

/// 与外壳相同的两步：先核对位置，再写登记表。
fn register_restored(
    device: &mut DeviceLibraries,
    restored: &[kinshoko_core::RestoredLocation],
) -> Result<(), kinshoko_core::DeviceLibraryError> {
    let inspected = DeviceLibraries::inspect_restored(device.libraries(), restored)?;
    device.add_registrations(inspected)
}

fn location(id: &str, root: &std::path::Path) -> kinshoko_core::RestoredLocation {
    kinshoko_core::RestoredLocation {
        id: id.to_owned(),
        root: root.to_path_buf(),
    }
}

/// 一次登记多个恢复出的资料库（#888）：第 2 个位置不可用时第 1 个也不登记，内存与盘上都没有
/// 写了一半的登记表。
#[test]
fn restoring_several_libraries_registers_none_when_one_is_unavailable() {
    let dir = tempfile::tempdir().unwrap();
    let a = create(&dir.path().join("工作参考"), "工作参考");
    let restored = create(&dir.path().join("工作参考（恢复）"), "工作参考（恢复）");
    let missing = dir.path().join("没有这个库");
    let device_dir = dir.path().join("app");
    let mut libraries = DeviceLibraries::open(&device_dir).unwrap();
    libraries.register(&a.root).unwrap();

    assert!(
        register_restored(
            &mut libraries,
            &[
                location(&restored.id, &restored.root),
                location("missing", &missing)
            ]
        )
        .is_err()
    );
    assert_eq!(libraries.libraries().len(), 1);
    drop(libraries);
    assert_eq!(
        DeviceLibraries::open(&device_dir)
            .unwrap()
            .libraries()
            .len(),
        1
    );

    let mut libraries = DeviceLibraries::open(&device_dir).unwrap();
    let other = create(&dir.path().join("私人收藏（恢复）"), "私人收藏（恢复）");
    register_restored(
        &mut libraries,
        &[
            location(&restored.id, &restored.root),
            location(&other.id, &other.root),
        ],
    )
    .unwrap();
    drop(libraries);
    let reopened = DeviceLibraries::open(&device_dir).unwrap();
    assert_eq!(
        reopened
            .libraries()
            .iter()
            .map(|l| &l.id)
            .collect::<Vec<_>>(),
        [&a.id, &restored.id, &other.id]
    );
}

/// 补登记按恢复时定下的身份：画师已自己打开并换过位置的不改回去，位置上换成别的资料库时不登记它。
#[test]
fn registering_restored_libraries_again_follows_their_identity() {
    let dir = tempfile::tempdir().unwrap();
    let restored = create(&dir.path().join("主库（恢复）"), "主库（恢复）");
    let moved = dir.path().join("搬走的主库");
    std::fs::rename(&restored.root, &moved).unwrap();
    let mut libraries = DeviceLibraries::open(&dir.path().join("app")).unwrap();
    libraries.add_registration(&moved).unwrap();
    let registered = libraries.libraries().to_vec();

    let as_restored = location(&restored.id, &restored.root);
    register_restored(&mut libraries, std::slice::from_ref(&as_restored)).unwrap();
    assert_eq!(libraries.libraries(), registered);

    libraries.unregister(&restored.id).unwrap();
    create(&restored.root, "别的图库");
    assert!(register_restored(&mut libraries, &[as_restored]).is_err());
    assert!(libraries.libraries().is_empty());
}

#[test]
fn a_restored_library_registered_during_its_inspection_is_not_added_again() {
    let dir = tempfile::tempdir().unwrap();
    let restored = create(&dir.path().join("主库（恢复）"), "主库（恢复）");
    let mut libraries = DeviceLibraries::open(&dir.path().join("app")).unwrap();

    let inspected = DeviceLibraries::inspect_restored(
        libraries.libraries(),
        &[location(&restored.id, &restored.root)],
    )
    .unwrap();
    // 核对时不持锁：画师可能正好在这期间搬走并自己打开了它。
    let moved = dir.path().join("搬走的主库");
    std::fs::rename(&restored.root, &moved).unwrap();
    libraries.add_registration(&moved).unwrap();
    let registered = libraries.libraries().to_vec();

    libraries.add_registrations(inspected).unwrap();
    assert_eq!(libraries.libraries(), registered);
}

#[test]
fn a_failed_registry_write_registers_none_of_several_restored_libraries() {
    let dir = tempfile::tempdir().unwrap();
    let a = create(&dir.path().join("工作参考"), "工作参考");
    let b = create(&dir.path().join("私人收藏"), "私人收藏");
    let device_dir = dir.path().join("app");
    let mut libraries = DeviceLibraries::open(&device_dir).unwrap();
    // 用真文件系统制造登记表不可写，避免 mock 存储。
    std::fs::create_dir_all(device_dir.join("device.json.tmp")).unwrap();

    assert!(
        register_restored(
            &mut libraries,
            &[location(&a.id, &a.root), location(&b.id, &b.root)]
        )
        .is_err()
    );
    assert!(libraries.libraries().is_empty());
    std::fs::remove_dir(device_dir.join("device.json.tmp")).unwrap();
    assert!(
        DeviceLibraries::open(&device_dir)
            .unwrap()
            .libraries()
            .is_empty()
    );
}

#[test]
fn unavailable_libraries_stay_registered_and_a_failed_switch_keeps_the_current_library() {
    let dir = tempfile::tempdir().unwrap();
    let a = create(&dir.path().join("工作参考"), "工作参考");
    let b = create(&dir.path().join("移动盘参考"), "移动盘参考");
    let mut libraries = DeviceLibraries::open(&dir.path().join("app")).unwrap();
    libraries.register(&b.root).unwrap();
    libraries.register(&a.root).unwrap();
    std::fs::rename(&b.root, dir.path().join("盘已拔出")).unwrap();

    let entries = libraries.registrations();
    let missing = entries
        .iter()
        .find(|entry| entry.library.id == b.id)
        .unwrap();
    assert!(matches!(
        missing.unavailable.as_ref().unwrap().kind,
        kinshoko_core::error_projection::ErrorKind::LibraryUnavailable { .. }
    ));
    let error = libraries.switch(&b.id).err().unwrap().to_string();
    assert!(error.contains("移动盘已连接"));
    assert!(error.contains("重新登记"));
    assert_eq!(libraries.current().unwrap().info().id, a.id);
    assert_eq!(libraries.libraries().len(), 2);
    drop(libraries);
    let mut reopened = DeviceLibraries::open(&dir.path().join("app")).unwrap();
    assert_eq!(
        reopened.restore_last_opened().unwrap().unwrap().info().id,
        a.id
    );
}

/// 在资源管理器中打开图库（#114）：给出登记的位置；位置上不再是这个图库时报原因，不给路径。
#[test]
fn the_folder_to_open_is_the_registered_location_while_the_library_is_there() {
    let dir = tempfile::tempdir().unwrap();
    let a = create(&dir.path().join("工作参考"), "工作参考");
    let b = create(&dir.path().join("移动盘参考"), "移动盘参考");
    let c = create(&dir.path().join("私人收藏"), "私人收藏");
    let mut libraries = DeviceLibraries::open(&dir.path().join("app")).unwrap();
    libraries.register(&b.root).unwrap();
    libraries.register(&c.root).unwrap();
    libraries.register(&a.root).unwrap();
    // b、c 已不是活动图库，句柄已关，可以移走（Windows 上开着句柄的目录不能改名）。
    std::fs::rename(&b.root, dir.path().join("盘已拔出")).unwrap();
    std::fs::rename(&c.root, dir.path().join("已搬家")).unwrap();
    create(&c.root, "另一个库");
    let registered = libraries.libraries().to_vec();

    assert_eq!(
        DeviceLibraries::library_folder(&registered, &a.id).unwrap(),
        a.root
    );
    let missing = DeviceLibraries::library_folder(&registered, &b.id)
        .unwrap_err()
        .to_string();
    assert!(missing.contains("暂时不可用"), "{missing}");
    let replaced = DeviceLibraries::library_folder(&registered, &c.id)
        .unwrap_err()
        .to_string();
    assert!(replaced.contains("另一个资料库"), "{replaced}");
    assert!(DeviceLibraries::library_folder(&registered, "没有这个").is_err());
}

#[test]
fn switching_refuses_a_different_library_at_the_registered_location() {
    let dir = tempfile::tempdir().unwrap();
    let a = create(&dir.path().join("工作参考"), "工作参考");
    let b = create(&dir.path().join("私人收藏"), "私人收藏");
    let mut libraries = DeviceLibraries::open(&dir.path().join("app")).unwrap();
    libraries.register(&b.root).unwrap();
    libraries.register(&a.root).unwrap();
    std::fs::rename(&b.root, dir.path().join("已搬家")).unwrap();
    create(&b.root, "另一个库");

    let error = libraries
        .switch(&b.id)
        .err()
        .expect("身份已变，不能打开别的库");
    assert!(error.to_string().contains("另一个资料库"));
    assert_eq!(libraries.current().unwrap().info().id, a.id);
    assert_eq!(libraries.libraries().len(), 2);
}

#[test]
fn relocating_a_library_and_registering_it_again_preserves_identity_originals_and_curation() {
    let dir = tempfile::tempdir().unwrap();
    let device_dir = dir.path().join("app");
    let root = dir.path().join("旧位置");
    let moved = dir.path().join("新位置");
    let mut libraries = DeviceLibraries::open(&device_dir).unwrap();
    let library = libraries.create(&root, "工作参考").unwrap();
    let id = library.info().id.clone();
    let png = dir.path().join("参考.png");
    image::RgbImage::from_pixel(8, 12, image::Rgb([20, 40, 60]))
        .save(&png)
        .unwrap();
    let bytes = std::fs::read(&png).unwrap();
    library.import(ImportSource { paths: vec![png] }).wait();
    let image_id = library.browse(&query()).unwrap().cards[0].id.clone();
    let folder = library.create_folder("人物", None).unwrap();
    library
        .edit(
            std::slice::from_ref(&image_id),
            &[
                ImageEdit::AddToFolder { folder_id: folder },
                ImageEdit::SetNote {
                    text: "留意左手".into(),
                },
            ],
        )
        .unwrap();
    library
        .edit_tags(
            std::slice::from_ref(&image_id),
            &[TagEdit::Add {
                tag: TagRef::Named {
                    namespace: TagNamespace::General,
                    name: "蓝瞳".into(),
                    lang: "zh".into(),
                },
            }],
        )
        .unwrap();
    let detail = library.image(&image_id).unwrap();
    let tags = library.image_tags(&image_id, "zh").unwrap();
    let side = library.sidebar().unwrap();
    drop(library);
    drop(libraries);
    std::fs::rename(&root, &moved).unwrap();

    let mut libraries = DeviceLibraries::open(&device_dir).unwrap();
    assert!(libraries.registrations()[0].unavailable.is_some());
    let library = libraries.register(&moved).unwrap();
    assert_eq!(library.info().id, id);
    assert_eq!(library.image(&image_id).unwrap(), detail);
    assert_eq!(library.image_tags(&image_id, "zh").unwrap(), tags);
    assert_eq!(library.sidebar().unwrap(), side);
    assert_eq!(
        std::fs::read(library.original_path(&image_id).unwrap()).unwrap(),
        bytes
    );
    // 再次登记更新位置，不重复创建身份；登记表可以重建。
    libraries.register(&moved).unwrap();
    assert_eq!(libraries.libraries().len(), 1);
    assert_eq!(libraries.libraries()[0].root, moved);
    drop(library);
    drop(libraries);
    let mut reopened = DeviceLibraries::open(&device_dir).unwrap();
    assert_eq!(
        reopened.restore_last_opened().unwrap().unwrap().info().id,
        id
    );
}

#[test]
fn a_failed_registry_write_keeps_the_current_library_and_registration_unchanged() {
    let dir = tempfile::tempdir().unwrap();
    let a = create(&dir.path().join("工作参考"), "工作参考");
    let b = create(&dir.path().join("私人收藏"), "私人收藏");
    let device_dir = dir.path().join("app");
    let mut libraries = DeviceLibraries::open(&device_dir).unwrap();
    libraries.register(&a.root).unwrap();
    // 用真文件系统制造登记表不可写，避免 mock 存储。
    std::fs::create_dir(device_dir.join("device.json.tmp")).unwrap();

    assert!(libraries.register(&b.root).is_err());
    assert_eq!(libraries.current().unwrap().info().id, a.id);
    assert_eq!(libraries.libraries().len(), 1);
    assert!(libraries.unregister(&a.id).is_err());
    assert_eq!(libraries.libraries()[0].id, a.id);
    assert_eq!(libraries.current().unwrap().info().id, a.id);
}

#[test]
fn switching_keeps_import_running_in_its_original_library() {
    let dir = tempfile::tempdir().unwrap();
    let a = Library::create(&dir.path().join("工作参考"), "工作参考").unwrap();
    let b = Library::create(&dir.path().join("私人收藏"), "私人收藏").unwrap();
    let png = dir.path().join("参考.png");
    image::RgbImage::from_pixel(8, 12, image::Rgb([20, 40, 60]))
        .save(&png)
        .unwrap();
    a.import(ImportSource {
        paths: vec![png.clone()],
    })
    .wait();
    let (a, b) = (a.info().clone(), b.info().clone());
    let mut libraries = DeviceLibraries::open(&dir.path().join("app")).unwrap();
    libraries.register(&a.root).unwrap();
    libraries.register(&b.root).unwrap();
    libraries.switch(&a.id).unwrap();
    let old = libraries.current().unwrap();
    let events = old.events();
    let task_id = libraries
        .start_import(
            &a.id,
            ImportSource {
                paths: vec![png; 120],
            },
        )
        .unwrap();

    libraries.switch(&b.id).unwrap();

    let report = events
        .iter()
        .find_map(|event| match event {
            LibraryEvent::TaskFinished {
                task_id: id,
                report,
                ..
            } if id == task_id => Some(report),
            _ => None,
        })
        .expect("原库任务继续运行并按原身份返回");
    assert!(!report.cancelled, "浏览切库不得取消原库导入");
    assert_eq!(report.items.len(), 120);
    assert_eq!(old.browse(&query()).unwrap().total, 1);
    assert_eq!(
        libraries.current().unwrap().browse(&query()).unwrap().total,
        0
    );
    assert!(libraries.require(&a.id).is_err(), "旧请求不能取得新库句柄");
    assert_eq!(libraries.require(&b.id).unwrap().info().id, b.id);
}

/// 图库改名：改的是图库里记的名字和本设备登记的名字，文件夹不动；开着的句柄、重启后都是新名字。
#[test]
fn renaming_a_library_changes_its_name_everywhere_but_keeps_its_folder() {
    let dir = tempfile::tempdir().unwrap();
    let a = create(&dir.path().join("工作参考"), "工作参考");
    let b = create(&dir.path().join("私人收藏"), "私人收藏");
    let device_dir = dir.path().join("app");
    let mut libraries = DeviceLibraries::open(&device_dir).unwrap();
    libraries.register(&a.root).unwrap();
    libraries.register(&b.root).unwrap();
    let open = libraries.write(&a.id).unwrap();

    libraries.rename(&a.id, "  人体参考 ").unwrap();

    assert_eq!(open.info().name, "人体参考");
    assert_eq!(open.info().root, a.root);
    let entry = libraries.libraries().iter().find(|l| l.id == a.id).unwrap();
    assert_eq!(entry.name, "人体参考");
    assert_eq!(
        libraries.current().unwrap().info().id,
        b.id,
        "改名不切换活动库"
    );
    assert!(a.root.is_dir());
    drop((open, libraries));

    let mut reopened = DeviceLibraries::open(&device_dir).unwrap();
    let entry = reopened.libraries().iter().find(|l| l.id == a.id).unwrap();
    assert_eq!(entry.name, "人体参考");
    assert_eq!(Library::open(&a.root).unwrap().info().name, "人体参考");
    let last = reopened.restore_last_opened().unwrap().unwrap();
    assert_eq!(last.info().id, b.id, "改名不改“上次打开”");
}

#[test]
fn a_blank_name_leaves_the_library_unchanged() {
    let dir = tempfile::tempdir().unwrap();
    let a = create(&dir.path().join("工作参考"), "工作参考");
    let mut libraries = DeviceLibraries::open(&dir.path().join("app")).unwrap();
    libraries.register(&a.root).unwrap();

    let error = libraries.rename(&a.id, "   ").unwrap_err();

    assert!(matches!(
        error,
        kinshoko_core::DeviceLibraryError::Library(kinshoko_core::library::Error::InvalidName)
    ));
    assert_eq!(libraries.libraries()[0].name, "工作参考");
    assert_eq!(Library::open(&a.root).unwrap().info().name, "工作参考");
}

/// 改名为没开着的库临时打开的可写句柄不留下：留下的句柄没经应用壳按设置装配，
/// 之后的读取会沿用它的默认安全模式，而不是调用方要的。
#[test]
fn renaming_a_library_that_was_not_open_leaves_no_writer_behind() {
    let dir = tempfile::tempdir().unwrap();
    let a = create(&dir.path().join("工作参考"), "工作参考");
    let b = create(&dir.path().join("私人收藏"), "私人收藏");
    let mut libraries = DeviceLibraries::open(&dir.path().join("app")).unwrap();
    libraries.register(&a.root).unwrap();
    libraries.register(&b.root).unwrap();

    libraries.rename(&a.id, "人体参考").unwrap();

    let read = libraries.resolve(&a.id, false).unwrap();
    assert!(!read.safe_mode(), "读取按调用方要的安全模式");
    assert_eq!(read.info().name, "人体参考");
}
