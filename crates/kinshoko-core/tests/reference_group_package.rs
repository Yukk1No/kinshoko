//! 参考组包（#68，ADR-0002）：把参考组连同所用原图与标签、备注、来源、分级的快照导出成一个文件，
//! 在别的电脑上导入后直接可用。#8 中参考组包的往返检查改写为这里的核心 crate 测试：
//! 原文件 SHA-256 一致、同一原图只带一次、不带来源库其他素材、带上整理信息快照、
//! 另存为新组时生成新身份而成员与布局逐字一致。用临时目录里的真资料库，经对外接口。

#[allow(dead_code)]
#[path = "support/eagle.rs"]
mod eagle;

#[path = "support/group_package.rs"]
mod fixtures;
#[path = "support/zip_archive.rs"]
mod zip_archive;

use fixtures::*;
use zip_archive::{forge_size, write_zip};

use std::collections::BTreeSet;
use std::path::{Path, PathBuf};

use kinshoko_core::error_projection::ErrorKind;
use kinshoko_core::library::{
    ContentRating, ImageEdit, ImportOutcome, ImportSource, TagNamespace, TagOrigin,
};
use kinshoko_core::portable_tags::InvalidTagDefinition;
use kinshoko_core::reference_groups::{
    GroupError, MemberState, PackageDamage, ReferenceGroup, References, read_package, resolve,
};
use serde_json::json;

#[test]
fn imported_package_group_is_usable_elsewhere_with_identical_originals_and_layout() {
    let studio = Studio::new();
    let package = studio.export();

    let other = OtherComputer::new();
    let imported = other
        .groups
        .import_package(&package, &other.library)
        .unwrap();

    // 另存为新组：新身份；成员、局部与摆放逐字一致，只是改指向导入它的资料库。
    assert_ne!(imported.id, studio.group.id);
    assert_eq!(imported.name, studio.group.name);
    assert_eq!(imported.members.len(), studio.group.members.len());
    for (new, old) in imported.members.iter().zip(&studio.group.members) {
        assert_eq!(new.id, old.id);
        assert_eq!(new.crop, old.crop);
        assert_eq!(new.placement, old.placement);
        assert_eq!(
            (new.source_width, new.source_height),
            (old.source_width, old.source_height)
        );
        assert_eq!(new.library_id(), Some(other.library.info().id.as_str()));
        // 原图 SHA-256 与导出前一致。
        let after = sha256(
            &std::fs::read(other.lens.original_path(new.image_id().unwrap()).unwrap()).unwrap(),
        );
        assert_eq!(
            after,
            studio.original_sha(old.library_id().unwrap(), old.image_id().unwrap())
        );
    }
    // 同一张图的两块局部仍指向同一张参考图。
    assert_eq!(
        imported.members[0].image_id(),
        imported.members[1].image_id()
    );
    // 导入记录 imported_from_package。
    let provenance = imported.imported_from_package.as_ref().unwrap();
    assert_eq!(provenance.group_id, studio.group.id);
    // 参考组存进了本机的参考组目录，每个成员都能显示（分级随快照带来，安全模式下原位遮蔽）。
    let reread = other.groups.get(&imported.id).unwrap();
    assert_eq!(reread, imported);
    let states: Vec<MemberState> = resolve(&reread, &other.refs())
        .into_iter()
        .map(|m| m.state)
        .collect();
    assert_eq!(
        states,
        vec![
            MemberState::Available { sealed: true },
            MemberState::Available { sealed: true },
            MemberState::Available { sealed: false },
            MemberState::Available { sealed: false },
        ]
    );
    assert_eq!(reread.members.len(), 4);
}

#[test]
fn package_carries_only_used_originals_once_with_snapshots_of_their_organisation() {
    let studio = Studio::new();
    let package = studio.export();

    let entries = zip_entries(&package);
    let used = [
        studio.original_sha(&studio.a.info().id, &studio.a_images[0]),
        studio.original_sha(&studio.a.info().id, &studio.a_images[1]),
        studio.original_sha(&studio.registry[1].id, &studio.b_images[0]),
    ];
    // 4 个成员、3 张原图：同一原图只带一次；原文件逐字节放进包里。
    let originals: BTreeSet<String> = entries
        .iter()
        .filter(|(n, _)| n != "manifest.json")
        .map(|(n, bytes)| {
            assert!(n.starts_with("originals/"), "包里只有清单与原图：{n}");
            sha256(bytes)
        })
        .collect();
    assert_eq!(entries.len(), 4);
    assert_eq!(originals, used.iter().cloned().collect());
    // 不带来源库的其他素材。
    for unused in [
        studio.original_sha(&studio.a.info().id, &studio.a_images[2]),
        studio.original_sha(&studio.registry[1].id, &studio.b_images[1]),
    ] {
        assert!(!originals.contains(&unused));
    }

    let manifest = kinshoko_core::reference_groups::read_package(&package).unwrap();
    assert_eq!(manifest.group, studio.group);
    assert_eq!(manifest.images.len(), 3);
    let snap = |image_id: &str| {
        manifest
            .images
            .iter()
            .find(|i| i.image_id == image_id)
            .unwrap()
            .snapshot
            .clone()
    };
    // 画师的人工备注、人工标签、人工分级，以及 Eagle 来源的标签。
    let first = snap(&studio.a_images[0]);
    assert_eq!(first.note.as_deref(), Some("左眼的高光"));
    assert_eq!(first.rating, Some(ContentRating::Explicit));
    assert!(
        first
            .tags
            .iter()
            .any(|t| t.namespace == TagNamespace::Character
                && t.names.iter().any(|n| n.name == "初音未来"))
    );
    assert!(
        first
            .tags
            .iter()
            .any(|t| t.names.iter().any(|n| n.name == "蓝发"))
    );
    // Eagle 来源的备注、链接与模型标签。
    let second = snap(&studio.a_images[1]);
    assert_eq!(second.note.as_deref(), Some("看高光1"));
    assert_eq!(
        second.source_links,
        vec!["https://example.com/1".to_owned()]
    );
    assert!(
        second
            .tags
            .iter()
            .any(|t| t.external == vec!["blue_eyes".to_owned()])
    );
    assert_eq!(second.original_name, "图0001");
}

#[test]
fn importing_writes_the_snapshot_as_a_package_source_layer_and_reimport_does_not_duplicate() {
    let studio = Studio::new();
    let package = studio.export();
    let other = OtherComputer::new();
    other.library.set_safe_mode(false);

    let first = other
        .groups
        .import_package(&package, &other.library)
        .unwrap();
    let again = other
        .groups
        .import_package(&package, &other.library)
        .unwrap();

    // 重新导入同一个包：另存为另一个参考组，但原图合并到已进库的参考图上，不重复建图。
    assert_ne!(first.id, again.id);
    let ids = |g: &ReferenceGroup| {
        g.members
            .iter()
            .map(|m| m.image_id().unwrap().to_owned())
            .collect::<Vec<_>>()
    };
    assert_eq!(ids(&first), ids(&again));
    assert_eq!(image_count(&other.library), 3);

    let eye = &first.members[0].image_id().unwrap();
    let detail = other.library.image(eye).unwrap();
    assert_eq!(detail.note.manual, None);
    assert_eq!(detail.note.sources.len(), 1);
    assert_eq!(detail.note.sources[0].text, "左眼的高光");
    assert!(detail.note.sources[0].source.starts_with("package:"));
    assert_eq!(detail.original_name, "图0000");
    assert_eq!(
        other.library.image_rating(eye).unwrap().effective,
        Some(ContentRating::Explicit)
    );
    let tags = other.library.image_tags(eye, "zh-CN").unwrap();
    assert!(tags.tags.iter().flat_map(|t| &t.origins).any(|origin| {
        matches!(origin, TagOrigin::Source { source, .. } if source.starts_with("groupPackage:"))
    }));
    assert!(
        tags.tags
            .iter()
            .any(|t| t.tag.name == "初音未来" && t.tag.namespace == TagNamespace::Character)
    );

    let hair = &first.members[2].image_id().unwrap();
    let detail = other.library.image(hair).unwrap();
    assert_eq!(
        detail.source_links,
        vec!["https://example.com/1".to_owned()]
    );
    let tags = other.library.image_tags(hair, "zh-CN").unwrap();
    assert!(tags.tags.iter().any(|t| t.tag.has_external));
}

#[test]
fn importing_merges_into_an_existing_identical_original_without_touching_manual_organisation() {
    let studio = Studio::new();
    let package = studio.export();
    let other = OtherComputer::new();
    other.library.set_safe_mode(false);
    // 另一台电脑上已经有 B 的第 0 张（字节相同），画师在那里写过备注。
    let copy = studio.dir.path().join("copy.png");
    {
        let refs = studio.refs();
        let b_lens =
            kinshoko_core::reference_groups::ReferenceSource::lens(&refs, &studio.registry[1].id)
                .unwrap();
        std::fs::copy(b_lens.original_path(&studio.b_images[0]).unwrap(), &copy).unwrap();
        studio.detached.clear();
    }
    let report = other
        .library
        .import(ImportSource { paths: vec![copy] })
        .wait();
    let existing = match &report.items[0].outcome {
        ImportOutcome::Imported { image_id } => image_id.clone(),
        other => panic!("{other:?}"),
    };
    other
        .library
        .edit(
            std::slice::from_ref(&existing),
            &[ImageEdit::SetNote {
                text: "本机的备注".into(),
            }],
        )
        .unwrap();

    let group = other
        .groups
        .import_package(&package, &other.library)
        .unwrap();

    assert_eq!(group.members[3].image_id(), Some(existing.as_str()));
    assert_eq!(image_count(&other.library), 3);
    let detail = other.library.image(&existing).unwrap();
    assert_eq!(detail.note.manual.as_deref(), Some("本机的备注"));
}

#[test]
fn damaged_package_is_refused_before_anything_is_written() {
    let studio = Studio::new();
    let package = studio.export();
    // 把包里的一张原图换成别的字节，清单不变。
    let tampered = studio.dir.path().join("坏包.kinshoko-group");
    {
        let mut zip = zip::ZipWriter::new(std::fs::File::create(&tampered).unwrap());
        let options = zip::write::SimpleFileOptions::default()
            .compression_method(zip::CompressionMethod::Stored);
        let mut tampered_one = false;
        for (name, mut bytes) in zip_entries(&package) {
            if name.starts_with("originals/") && !tampered_one {
                let at = bytes.len() - 20;
                bytes[at] ^= 0xff;
                tampered_one = true;
            }
            zip.start_file(name, options).unwrap();
            std::io::Write::write_all(&mut zip, &bytes).unwrap();
        }
        zip.finish().unwrap();
    }
    let other = OtherComputer::new();
    other.library.set_safe_mode(false);

    let result = other.groups.import_package(&tampered, &other.library);

    assert!(
        matches!(result, Err(GroupError::PackageDamaged(_))),
        "{result:?}"
    );
    assert!(other.groups.list().unwrap().is_empty());
    assert_eq!(image_count(&other.library), 0);
    // 不是参考组包的文件。
    let not_a_package = studio.dir.path().join("随便.png");
    std::fs::write(&not_a_package, b"not a zip").unwrap();
    assert_eq!(
        other.groups.import_package(&not_a_package, &other.library),
        Err(GroupError::NotAPackage)
    );
}

#[test]
fn export_is_refused_when_a_member_original_is_unavailable() {
    let studio = Studio::new();
    // B 不在本设备的登记中：B 的成员取不到原图。
    let registry = vec![studio.registry[0].clone()];
    let refs = References {
        current: Some(studio.a_lens.clone()),
        registry: &registry,
        detached: &studio.detached,
        safe_mode: true,
    };
    let out = studio.package_path();
    std::fs::create_dir_all(out.parent().unwrap()).unwrap();

    let result = studio.groups.export_package(&studio.group.id, &refs, &out);

    match result {
        Err(GroupError::MembersUnavailable(members)) => {
            assert_eq!(members.len(), 1, "{members:?}");
            assert_eq!(
                members[0].member.as_deref(),
                Some(studio.group.members[3].id.as_str())
            );
        }
        other => panic!("{other:?}"),
    }
    assert_eq!(
        std::fs::read_dir(out.parent().unwrap()).unwrap().count(),
        0,
        "不写包，也不留临时文件"
    );
}

#[test]
fn package_import_uses_the_bound_destination_for_every_member_original() {
    use kinshoko_core::library::{BrowseQuery, BrowseScope, SaveDestination};
    let studio = Studio::new();
    let package = studio.export();
    let other = OtherComputer::new();
    other.library.set_safe_mode(false);
    let folder = other.library.create_folder("包的最终位置", None).unwrap();
    let destination = SaveDestination {
        library_id: other.library.info().id.clone(),
        folder_id: Some(folder.clone()),
    };
    let bound = other.library.for_destination(&destination).unwrap();
    let group = other.groups.import_package(&package, &bound).unwrap();
    assert!(
        group
            .members
            .iter()
            .all(|m| m.library_id() == Some(other.library.info().id.as_str()))
    );
    let page = other
        .library
        .browse(&BrowseQuery {
            scope: BrowseScope::Folder { id: folder },
            conditions: Default::default(),
            cursor: None,
            limit: 100,
            thumbnail_px: 256,
        })
        .unwrap();
    assert_eq!(page.total, 3);
    assert_eq!(image_count(&other.library), 3);
}

/// Package snapshots merge suggested ratings into existing content.
/// The app's final clipboard commit uses the same gate as this real destination library.
#[test]
fn package_rating_publication_waits_for_the_final_visibility_commit() {
    use kinshoko_core::PublicationGate;
    use std::sync::{Arc, Barrier, mpsc};
    use std::time::Duration;

    let studio = Studio::new();
    let package = studio.export();
    let other = OtherComputer::new();
    other.library.set_safe_mode(false);
    let source_id = &studio.a_images[0];
    let original = studio.a_lens.original_path(source_id).unwrap();
    let report = other
        .library
        .import(ImportSource {
            paths: vec![original],
        })
        .wait();
    let target_id = report.items[0].outcome.image_id().unwrap().to_owned();
    assert_eq!(
        other.library.image_rating(&target_id).unwrap().effective,
        None
    );

    let gate = PublicationGate::default();
    other.library.use_package_publication_gate(gate.clone());
    let ready = Arc::new(Barrier::new(2));
    let (done_tx, done_rx) = mpsc::channel();
    let permit = gate.lock();
    let (finished_while_held, rating_while_held) = std::thread::scope(|scope| {
        let worker_ready = ready.clone();
        let target = &other;
        let package = &package;
        let worker = scope.spawn(move || {
            worker_ready.wait();
            target
                .groups
                .import_package(package, &target.library)
                .unwrap();
            let _ = done_tx.send(());
        });
        ready.wait();
        let finished = done_rx.recv_timeout(Duration::from_millis(300)).is_ok();
        let rating = other.library.image_rating(&target_id).unwrap().effective;
        drop(permit);
        worker.join().unwrap();
        (finished, rating)
    });
    assert_eq!(
        other.library.image_rating(&target_id).unwrap().effective,
        Some(ContentRating::Explicit)
    );
    assert!(
        !finished_while_held,
        "rating publication completed while final commit held the gate; effective while held: {rating_while_held:?}"
    );
    assert_eq!(
        rating_while_held, None,
        "existing content became sealed during another authorized final commit"
    );
}

#[test]
fn imported_content_waits_for_definition_publication_before_saving_a_new_group() {
    let studio = Studio::new();
    let package = studio.export();
    let other = OtherComputer::new();
    other.library.set_safe_mode(false);
    let prepared = other
        .groups
        .prepare_package_import(&package, &other.library, None)
        .unwrap();
    assert!(other.groups.list().unwrap().is_empty());
    assert_eq!(
        other
            .library
            .browse(&kinshoko_core::library::BrowseQuery {
                scope: Default::default(),
                conditions: Default::default(),
                cursor: None,
                limit: 100,
                thumbnail_px: 100,
            })
            .unwrap()
            .total,
        3
    );
    // A failed application-definition publication drops this opaque result. Content remains
    // available for retry; no group file was saved prematurely.
    drop(prepared);
    assert!(other.groups.list().unwrap().is_empty());
    let imported = other
        .groups
        .prepare_package_import(&package, &other.library, None)
        .unwrap()
        .finish()
        .unwrap();
    assert_eq!(other.groups.list().unwrap().len(), 1);
    assert_eq!(imported.members.len(), studio.group.members.len());
}

/// 改写导出的包：`change` 可以改清单，也可以增删、替换包里的文件。
fn repackage(
    studio: &Studio,
    package: &Path,
    name: &str,
    change: impl FnOnce(&mut serde_json::Value, &mut Vec<(String, Vec<u8>)>),
) -> PathBuf {
    let mut entries = zip_entries(package);
    let at = entries
        .iter()
        .position(|(name, _)| name == "manifest.json")
        .unwrap();
    let mut manifest: serde_json::Value = serde_json::from_slice(&entries[at].1).unwrap();
    change(&mut manifest, &mut entries);
    if let Some((_, bytes)) = entries.iter_mut().find(|(name, _)| name == "manifest.json") {
        *bytes = serde_json::to_vec(&manifest).unwrap();
    }
    let out = studio.dir.path().join(format!("{name}.kinshoko-group"));
    let mut zip = zip::ZipWriter::new(std::fs::File::create(&out).unwrap());
    let options =
        zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Stored);
    for (name, bytes) in entries {
        zip.start_file(name, options).unwrap();
        std::io::Write::write_all(&mut zip, &bytes).unwrap();
    }
    zip.finish().unwrap();
    out
}

/// 送到界面的错误代码与参数，和运行日志里的原文。
fn wire(error: &GroupError) -> (serde_json::Value, String) {
    (
        serde_json::to_value(ErrorKind::from(error.clone())).unwrap(),
        error.to_string(),
    )
}

/// 包损坏时说明是哪里坏了（#876）；交给界面的代码、参数与日志原文和迁移前相同。
#[test]
fn a_damaged_package_names_what_is_wrong_and_keeps_its_code_and_text() {
    let studio = Studio::new();
    let package = studio.export();
    let other = OtherComputer::new();
    let first_original =
        |manifest: &serde_json::Value| manifest["images"][0]["file"].as_str().unwrap().to_owned();

    let tampered = repackage(&studio, &package, "原图被改", |manifest, entries| {
        let file = first_original(manifest);
        let (_, bytes) = entries.iter_mut().find(|(name, _)| *name == file).unwrap();
        let at = bytes.len() - 20;
        bytes[at] ^= 0xff;
    });
    let error = other
        .groups
        .import_package(&tampered, &other.library)
        .unwrap_err();
    let GroupError::PackageDamaged(PackageDamage::ImageMismatch { file }) = &error else {
        panic!("{error:?}");
    };
    assert_eq!(
        wire(&error),
        (
            json!({ "code": "packageDamaged", "cause": { "code": "packageImageMismatch", "file": file } }),
            format!("参考组包已损坏：原图 {file} 与清单记录不符")
        )
    );

    let missing = repackage(&studio, &package, "缺原图", |manifest, entries| {
        let file = first_original(manifest);
        entries.retain(|(name, _)| *name != file);
    });
    let error = other
        .groups
        .import_package(&missing, &other.library)
        .unwrap_err();
    let GroupError::PackageDamaged(PackageDamage::ImageMissing { file }) = &error else {
        panic!("{error:?}");
    };
    assert_eq!(
        wire(&error),
        (
            json!({ "code": "packageDamaged", "cause": { "code": "packageImageMissing", "file": file } }),
            format!("参考组包已损坏：缺少原图 {file}")
        )
    );

    let version = repackage(&studio, &package, "版本不对", |manifest, _| {
        manifest["formatVersion"] = json!(0);
    });
    let error = other
        .groups
        .import_package(&version, &other.library)
        .unwrap_err();
    assert_eq!(
        error,
        GroupError::PackageDamaged(PackageDamage::WrongFormatVersion)
    );
    assert_eq!(
        wire(&error),
        (
            json!({ "code": "packageDamaged", "cause": { "code": "wrongFormatVersion" } }),
            "参考组包已损坏：格式版本不对".to_owned()
        )
    );

    let definition = repackage(&studio, &package, "定义无效", |manifest, _| {
        let tag = manifest["images"]
            .as_array_mut()
            .unwrap()
            .iter_mut()
            .flat_map(|image| image["snapshot"]["tags"].as_array_mut().unwrap())
            .next()
            .expect("包里至少有一个标签");
        tag["definition"]["id"] = json!("不合法的身份");
    });
    let error = other
        .groups
        .import_package(&definition, &other.library)
        .unwrap_err();
    assert_eq!(
        error,
        GroupError::PackageDamaged(PackageDamage::InvalidDefinition(
            InvalidTagDefinition::Identity
        ))
    );
    assert_eq!(
        wire(&error),
        (
            json!({ "code": "packageDamaged", "cause": { "code": "invalidTagIdentity" } }),
            "参考组包已损坏：统一标签身份无效".to_owned()
        )
    );

    // 清单里的参考组本身不合要求：原因照旧嵌在“包已损坏”里。
    let member = studio.group.members[0].id.clone();
    let scale = repackage(&studio, &package, "缩放不对", |manifest, _| {
        manifest["group"]["members"][0]["placement"]["scale"] = json!(-1.0);
    });
    let error = other
        .groups
        .import_package(&scale, &other.library)
        .unwrap_err();
    assert!(
        matches!(error, GroupError::PackageDamaged(PackageDamage::Group(_))),
        "{error:?}"
    );
    assert_eq!(
        wire(&error),
        (
            json!({ "code": "packageDamaged", "cause": { "code": "groupMemberScale", "member": member } }),
            format!("参考组包已损坏：成员 {member} 的缩放不合法")
        )
    );

    let unreadable = repackage(&studio, &package, "清单读不懂", |manifest, _| {
        manifest["group"] = json!("不是参考组");
    });
    let error = other
        .groups
        .import_package(&unreadable, &other.library)
        .unwrap_err();
    let GroupError::PackageDamaged(PackageDamage::Archive(detail)) = &error else {
        panic!("{error:?}");
    };
    assert_eq!(
        wire(&error),
        (
            json!({ "code": "packageDamaged", "cause": { "code": "system", "detail": detail } }),
            format!("参考组包已损坏：{detail}")
        )
    );

    let unmatched = repackage(&studio, &package, "成员没有原图", |manifest, _| {
        manifest["images"].as_array_mut().unwrap().truncate(1);
    });
    let error = other
        .groups
        .import_package(&unmatched, &other.library)
        .unwrap_err();
    let GroupError::PackageDamaged(PackageDamage::MemberNoImage { member }) = &error else {
        panic!("{error:?}");
    };
    assert_eq!(
        wire(&error),
        (
            json!({ "code": "packageDamaged", "cause": { "code": "packageMemberNoImage", "member": member } }),
            format!("参考组包已损坏：成员 {member} 没有对应的原图")
        )
    );

    assert!(other.groups.list().unwrap().is_empty());
    assert_eq!(image_count(&other.library), 0, "包损坏时什么都不写");
}

/// 包导入中途失败（#876）：保留已完成几项、第几项失败和它的原因，已写入的图留着，参考组不保存。
#[test]
fn a_package_import_that_stops_partway_keeps_the_count_and_the_cause() {
    let studio = Studio::new();
    let package = studio.export();
    // 第二张原图换成读不出来的字节，清单的大小与 SHA-256 跟着改：包本身完好，进库时才失败。
    let junk = b"not an image".to_vec();
    let broken = repackage(
        &studio,
        &package,
        "第二张读不出",
        |manifest, entries| {
            let image = &mut manifest["images"][1];
            image["file"] = json!("originals/junk.png");
            image["size"] = json!(junk.len());
            image["snapshot"]["sha256"] = json!(sha256(&junk));
            entries.push(("originals/junk.png".into(), junk.clone()));
        },
    );
    let other = OtherComputer::new();
    other.library.set_safe_mode(false);

    let error = other
        .groups
        .import_package(&broken, &other.library)
        .unwrap_err();

    let total = 3;
    let GroupError::PackageImportStopped {
        done: 1,
        total: 3,
        cause,
    } = &error
    else {
        panic!("{error:?}");
    };
    let (code, text) = wire(&error);
    assert_eq!(
        code,
        json!({
            "code": "packageImportStopped",
            "done": 1,
            "total": total,
            "number": 2,
            "cause": serde_json::to_value(&cause.kind).unwrap(),
        })
    );
    assert_eq!(
        text,
        format!(
            "包导入已完成 1 / {total} 项，第 2 项失败：{cause}。已写入内容保留；参考组尚未保存。"
        )
    );
    assert_eq!(image_count(&other.library), 1, "已写入的图留着");
    assert!(other.groups.list().unwrap().is_empty(), "参考组尚未保存");
}

/// 清单没有大小上限：导出写得出的都读得回，多出来的空白也不影响。
#[test]
fn a_manifest_of_any_size_reads_and_one_that_unpacks_past_its_size_is_refused() {
    let studio = Studio::new();
    let package = studio.export();
    let mut entries = zip_entries(&package);
    let (_, manifest) = entries
        .iter_mut()
        .find(|(name, _)| name == "manifest.json")
        .unwrap();
    let size = manifest.len();
    manifest.resize(size + (24 << 20), b' ');
    let large = studio.dir.path().join("大清单.kinshoko-group");
    write_zip(&large, &entries);
    assert_eq!(
        read_package(&large).unwrap(),
        read_package(&package).unwrap()
    );

    // 目录说清单到此为止，里面还有 24 MiB；或者说还有一字节，其实没有。
    for recorded in [size, size + (24 << 20) + 1] {
        forge_size(&large, "manifest.json", recorded as u32);
        let error = read_package(&large).unwrap_err();
        assert!(matches!(error, GroupError::NotAPackage), "{error:?}");
    }
}

#[test]
fn an_original_or_capture_of_another_size_is_named_and_nothing_is_imported() {
    let studio = Studio::new();
    let package = studio.export();
    let other = OtherComputer::new();
    let capture = b"0123456789abcdef";
    let mut entries = zip_entries(&package);
    let (_, bytes) = entries
        .iter_mut()
        .find(|(name, _)| name == "manifest.json")
        .unwrap();
    let mut manifest: serde_json::Value = serde_json::from_slice(bytes).unwrap();
    manifest["formatVersion"] = json!(3);
    manifest["captures"] = json!([{
        "file": "c1.png",
        "size": capture.len(),
        "sha256": sha256(capture),
    }]);
    *bytes = serde_json::to_vec(&manifest).unwrap();
    entries.push(("captures/c1.png".into(), capture.to_vec()));
    let original = manifest["images"][0]["file"].as_str().unwrap().to_owned();

    for (file, code) in [
        (original.as_str(), "packageImageMismatch"),
        ("captures/c1.png", "packageCaptureMismatch"),
    ] {
        for forged in [false, true] {
            let mut entries = entries.clone();
            let (_, bytes) = entries.iter_mut().find(|(name, _)| name == file).unwrap();
            let size = bytes.len() as u32;
            *bytes = vec![0; 32 << 20];
            let path = studio.dir.path().join("大小不符.kinshoko-group");
            write_zip(&path, &entries);
            if forged {
                forge_size(&path, file, size);
            }
            let error = other
                .groups
                .import_package(&path, &other.library)
                .unwrap_err();
            assert_eq!(
                wire(&error).0,
                json!({ "code": "packageDamaged", "cause": { "code": code, "file": file } }),
                "目录谎报：{forged}"
            );
        }
    }
    // 内容与哈希都对，清单与目录都多记一字节。
    for (file, code) in [
        (original.as_str(), "packageImageMismatch"),
        ("captures/c1.png", "packageCaptureMismatch"),
    ] {
        let mut entries = entries.clone();
        let size = entries
            .iter()
            .find(|(name, _)| name == file)
            .unwrap()
            .1
            .len()
            + 1;
        let mut manifest = manifest.clone();
        for image in manifest["images"].as_array_mut().unwrap() {
            if image["file"] == file {
                image["size"] = size.into();
            }
        }
        if file.starts_with("captures/") {
            manifest["captures"][0]["size"] = size.into();
        }
        let (_, bytes) = entries
            .iter_mut()
            .find(|(name, _)| name == "manifest.json")
            .unwrap();
        *bytes = serde_json::to_vec(&manifest).unwrap();
        let path = studio.dir.path().join("多记一字节.kinshoko-group");
        write_zip(&path, &entries);
        forge_size(&path, file, size as u32);
        let error = other
            .groups
            .import_package(&path, &other.library)
            .unwrap_err();
        assert_eq!(
            wire(&error).0,
            json!({ "code": "packageDamaged", "cause": { "code": code, "file": file } }),
        );
    }
    assert!(other.groups.list().unwrap().is_empty());
    assert_eq!(image_count(&other.library), 0);
}
