//! 成批收藏截图（#149）：一次导入、按路径归因、只把可用活图算成功、放置与导入同一事务登记。

use kinshoko_core::Library;
use kinshoko_core::desktop::{
    CaptureCollectItem, CaptureCollectReceipt, CaptureHistory, CollectFacts, CollectLedger,
    CollectLedgerClaim, CollectedCapture, CollectedItem, HistoryError, PlaceLabelParts,
    ReceiptItem,
};
use kinshoko_core::error_projection::ErrorKind;
use kinshoko_core::library::{
    ContentRating, FactSource, FolderRef, ImageEdit, ImportSource, RatingFact, SaveDestination,
};

use super::shot;

struct Fixture {
    _dir: tempfile::TempDir,
    history: CaptureHistory,
    library: Library,
}

fn fixture() -> Fixture {
    let dir = tempfile::tempdir().unwrap();
    let history = CaptureHistory::open(&dir.path().join("captures")).unwrap();
    let library = Library::create(&dir.path().join("library"), "收藏").unwrap();
    Fixture {
        _dir: dir,
        history,
        library,
    }
}

fn unassigned(library: &Library) -> SaveDestination {
    SaveDestination {
        library_id: library.info().id.clone(),
        folder_id: None,
    }
}

/// 收藏 `ids`：短锁取租约、锁外导入、一次历史提交。
fn collect(
    f: &mut Fixture,
    ids: &[String],
    destination: &SaveDestination,
    request: &str,
) -> Vec<CollectedItem> {
    let (batch, mut early) = f.history.prepare_collect_batch(ids);
    let imported = batch.import(&f.library, destination, request).unwrap();
    let (mut items, failure) = f.history.finish_collect_batch(imported);
    assert!(failure.is_none());
    items.append(&mut early);
    let order: Vec<&String> = {
        let mut seen = Vec::new();
        for id in ids {
            if !seen.contains(&id) {
                seen.push(id);
            }
        }
        seen
    };
    items.sort_by_key(|item| order.iter().position(|id| *id == item.capture_id()));
    items
}

fn collected(item: &CollectedItem) -> (&CollectedCapture, bool, &str) {
    match item {
        CollectedItem::Collected {
            collected,
            created,
            placement_id,
            ..
        } => (collected, *created, placement_id),
        other => panic!("应收藏成功：{other:?}"),
    }
}

fn failed(item: &CollectedItem) -> serde_json::Value {
    match item {
        CollectedItem::Failed { error, .. } => {
            serde_json::to_value(ErrorKind::from(error_clone(error))).unwrap()
        }
        other => panic!("应失败：{other:?}"),
    }
}

fn error_clone(error: &HistoryError) -> HistoryError {
    match error {
        HistoryError::Unknown => HistoryError::Unknown,
        HistoryError::NotAccepted => HistoryError::NotAccepted,
        other => panic!("测试没料到的失败：{other}"),
    }
}

#[test]
fn a_batch_keeps_request_order_and_two_captures_with_the_same_bytes_share_one_image() {
    let mut f = fixture();
    let a = f.history.add(&shot(9, 7, 1, None)).unwrap().id;
    let same = f.history.add(&shot(9, 7, 1, None)).unwrap().id;
    let other = f.history.add(&shot(9, 7, 2, None)).unwrap().id;
    let ids = [
        other.clone(),
        a.clone(),
        "不在历史里".to_owned(),
        same.clone(),
        a.clone(),
    ];

    let destination = unassigned(&f.library);
    let before = f.history.revision();
    let items = collect(&mut f, &ids, &destination, "请求-1");
    assert_eq!(f.history.revision(), before + 1, "整批只提交一次历史");

    let order: Vec<&str> = items.iter().map(CollectedItem::capture_id).collect();
    assert_eq!(order, [other.as_str(), &a, "不在历史里", &same]);
    let (first, first_created, first_placement) = collected(&items[1]);
    let (second, second_created, _) = collected(&items[3]);
    assert_eq!(first, second, "同字节两张截图得到同一张参考图");
    assert!(first_created ^ second_created, "只有一张是新建");
    assert_eq!(
        failed(&items[2]),
        serde_json::json!({ "code": "captureUnknown" })
    );
    // 放置与导入同一事务登记：每张截图一条，新建与合并分得清。
    let placements = f.library.collect_placements("请求-1").unwrap();
    assert_eq!(placements.len(), 3);
    let row = placements
        .iter()
        .find(|row| row.placement_id == first_placement)
        .unwrap();
    assert_eq!(
        (row.image_id.as_str(), row.created, row.source_added),
        (first.image_id.as_str(), first_created, true)
    );
    assert_eq!(placements.iter().filter(|row| row.created).count(), 2);
    let candidates = f.history.snapshot().candidates();
    assert!(candidates.contains(first), "历史记下了收藏成的参考图");
    // 一次历史提交记下每张截图收藏成的参考图。
    for id in [&a, &same] {
        assert!(
            f.history
                .snapshot()
                .entries()
                .iter()
                .any(|(entry, _)| &entry.id == id),
            "条目仍在"
        );
    }
}

/// `TrashDuplicate` 也带 imageId；回收站里的同一内容不能报成已收藏，也不恢复（#149）。
#[test]
fn a_capture_whose_content_is_in_the_trash_is_not_reported_as_collected() {
    let mut f = fixture();
    let capture = f.history.add(&shot(11, 5, 3, None)).unwrap().id;
    let png = f.history.file(&capture).unwrap();
    let copy = f._dir.path().join("copy.png");
    std::fs::copy(&png, &copy).unwrap();
    let image = f
        .library
        .import(ImportSource { paths: vec![copy] })
        .wait()
        .items[0]
        .outcome
        .image_id()
        .unwrap()
        .to_owned();
    f.library
        .edit(std::slice::from_ref(&image), &[ImageEdit::Delete])
        .unwrap();

    let destination = unassigned(&f.library);
    let items = collect(&mut f, std::slice::from_ref(&capture), &destination, "回收");

    assert_eq!(
        failed(&items[0]),
        serde_json::json!({"code": "collectFailed", "cause": {"code": "captureNotAccepted"}})
    );
    assert!(
        f.library.image(&image).unwrap().deleted_at.is_some(),
        "仍在回收站"
    );
    // 旧的单项收藏走同一判断。
    let single = f.history.collect(&capture, &f.library).unwrap_err();
    assert!(matches!(single, HistoryError::NotAccepted));
}

/// 直存到未归类却合并到已在某个文件夹里的图：回执写出它实际所在的文件夹，不虚报未归类。
#[test]
fn a_merge_into_an_image_already_in_a_folder_reports_that_folder() {
    let mut f = fixture();
    let folder = f.library.create_folder("手部", None).unwrap();
    let capture = f.history.add(&shot(13, 6, 4, None)).unwrap().id;
    let copy = f._dir.path().join("hand.png");
    std::fs::copy(f.history.file(&capture).unwrap(), &copy).unwrap();
    let in_folder = SaveDestination {
        library_id: f.library.info().id.clone(),
        folder_id: Some(folder.clone()),
    };
    f.library
        .import_to(
            ImportSource { paths: vec![copy] },
            Default::default(),
            &in_folder,
        )
        .unwrap()
        .wait();

    let destination = unassigned(&f.library);
    let items = collect(&mut f, std::slice::from_ref(&capture), &destination, "合并");
    let (reference, created, placement) = collected(&items[0]);
    let (reference, placement) = (reference.clone(), placement.to_owned());
    assert!(!created);
    let row = f.library.collect_placement(&placement).unwrap().unwrap();
    assert_eq!((row.folder_id, row.folder_added), (None, false));

    let library = &f.library;
    let receipt = CaptureCollectReceipt::assemble(
        "合并".into(),
        destination,
        PlaceLabelParts {
            library: "收藏".into(),
            folders: Vec::new(),
        },
        items
            .into_iter()
            .map(|item| ReceiptItem { item, ready: true })
            .collect(),
        |collected| library.image(&collected.image_id).ok().map(|d| d.folders),
    );
    assert_eq!(
        receipt.items,
        [CaptureCollectItem::Merged {
            capture_id: capture,
            reference: Some(reference),
            placement_id: Some(placement),
            folders: vec![FolderRef {
                id: folder,
                name: "手部".into()
            }],
        }]
    );
}

#[test]
fn an_explicit_folder_records_that_this_collection_added_the_folder() {
    let mut f = fixture();
    let folder = f.library.create_folder("姿势", None).unwrap();
    let capture = f.history.add(&shot(8, 8, 5, None)).unwrap().id;
    let destination = SaveDestination {
        library_id: f.library.info().id.clone(),
        folder_id: Some(folder.clone()),
    };
    let items = collect(&mut f, &[capture], &destination, "文件夹");
    let (_, created, placement) = collected(&items[0]);
    let row = f.library.collect_placement(placement).unwrap().unwrap();
    assert!(created);
    assert_eq!((row.folder_id, row.folder_added), (Some(folder), true));
    assert_eq!(row.members, None, "后续阶段登记前没有成员");
    f.library.settle_collect_placement(placement, "[]").unwrap();
    assert_eq!(
        f.library
            .collect_placement(placement)
            .unwrap()
            .unwrap()
            .members
            .as_deref(),
        Some("[]")
    );
}

/// 导入期间条目被删掉：图库内容如实回执，历史不复活这个条目。
#[test]
fn an_entry_deleted_during_import_is_not_brought_back() {
    let mut f = fixture();
    let capture = f.history.add(&shot(10, 4, 6, None)).unwrap().id;
    let (batch, early) = f
        .history
        .prepare_collect_batch(std::slice::from_ref(&capture));
    assert!(early.is_empty());
    f.history.delete(&capture).unwrap();
    let imported = batch
        .import(&f.library, &unassigned(&f.library), "删掉")
        .unwrap();
    let (items, failure) = f.history.finish_collect_batch(imported);
    assert!(failure.is_none());
    collected(&items[0]);
    assert!(f.history.entry(&capture).is_none());
}

/// 当前安全视角看不到其中一张：成功项都只给受保护的摘要，不给身份与文件夹。
#[test]
fn a_hidden_result_turns_every_success_into_a_protected_summary() {
    let item = |capture: &str, image: &str| ReceiptItem {
        item: CollectedItem::Collected {
            capture_id: capture.into(),
            collected: CollectedCapture {
                library_id: "库".into(),
                image_id: image.into(),
            },
            created: false,
            placement_id: format!("p-{capture}"),
        },
        ready: true,
    };
    let receipt = CaptureCollectReceipt::assemble(
        "隐藏".into(),
        SaveDestination {
            library_id: "库".into(),
            folder_id: None,
        },
        PlaceLabelParts::default(),
        vec![
            item("a", "看得到"),
            item("b", "被挡住"),
            ReceiptItem {
                item: CollectedItem::Skipped {
                    capture_id: "c".into(),
                },
                ready: false,
            },
        ],
        |collected| (collected.image_id == "看得到").then(Vec::new),
    );
    assert!(receipt.private_summary);
    assert_eq!(
        serde_json::to_value(&receipt.items).unwrap(),
        serde_json::json!([
            {"status": "protected", "captureId": "a", "placementId": "p-a"},
            {"status": "protected", "captureId": "b", "placementId": "p-b"},
            {"status": "skipped", "captureId": "c"},
        ])
    );
}

/// 同一请求的重试拿回同一份事实，交出前按重试时的安全视角重新投影：
/// 安全模式在两次之间打开时，重试不会交出第一次看得到的参考图身份。
#[test]
fn retrying_a_request_reprojects_the_same_facts_and_a_changed_request_is_refused() {
    let ledger = CollectLedger::default();
    let key = (vec!["a".to_owned()], None);
    let facts = CollectFacts::new(
        "同一次".into(),
        SaveDestination {
            library_id: "库".into(),
            folder_id: None,
        },
        PlaceLabelParts::default(),
        vec![ReceiptItem {
            item: CollectedItem::Collected {
                capture_id: "a".into(),
                collected: CollectedCapture {
                    library_id: "库".into(),
                    image_id: "图".into(),
                },
                created: false,
                placement_id: "p-a".into(),
            },
            ready: true,
        }],
    );
    // 放弃的认领不留下记录，可以重来。
    match ledger.claim("同一次", key.clone()).unwrap() {
        CollectLedgerClaim::Run(run) => drop(run),
        CollectLedgerClaim::Done(_) => panic!("第一次应执行"),
    }
    match ledger.claim("同一次", key.clone()).unwrap() {
        CollectLedgerClaim::Run(run) => run.finish(&facts),
        CollectLedgerClaim::Done(_) => panic!("放弃后应再执行"),
    }
    let first = facts.receipt(|_| Some(Vec::new()));
    assert!(matches!(
        &first.items[..],
        [CaptureCollectItem::Merged {
            reference: Some(_),
            ..
        }]
    ));
    let again = match ledger.claim("同一次", key).unwrap() {
        CollectLedgerClaim::Done(again) => again,
        CollectLedgerClaim::Run(_) => panic!("同一次请求不应再执行"),
    };
    assert_eq!(*again, facts);
    let hidden = again.receipt(|_| None);
    assert!(hidden.private_summary);
    assert_eq!(
        hidden.items,
        [CaptureCollectItem::Protected {
            capture_id: "a".into(),
            placement_id: Some("p-a".into()),
        }]
    );
    assert!(matches!(
        ledger.claim("同一次", (vec!["b".to_owned()], None)),
        Err(HistoryError::RequestReused)
    ));
}

/// 重放时改连早已完成、这次看到的成员为空：放置保留第一次登记的成员。
#[test]
fn settling_a_replayed_placement_keeps_the_first_members() {
    let mut f = fixture();
    let capture = f.history.add(&shot(16, 7, 3, None)).unwrap().id;
    let destination = unassigned(&f.library);
    let items = collect(&mut f, std::slice::from_ref(&capture), &destination, "成员");
    let placement = collected(&items[0]).2.to_owned();
    let first = r#"[{"groupId":"g","memberId":"m"}]"#;
    f.library
        .settle_collect_placement(&placement, first)
        .unwrap();
    f.library
        .settle_collect_placement(&placement, "[]")
        .unwrap();
    let row = f.library.collect_placement(&placement).unwrap().unwrap();
    assert_eq!(row.members.as_deref(), Some(first));
    assert!(
        f.library
            .settle_collect_placement("没有这项", "[]")
            .is_err()
    );
}

/// 同一 `requestId` 重放（重启后进程内账本已空）：拿回第一次的凭据与“这次新建”，不另记一份。
#[test]
fn replaying_a_request_keeps_its_first_placement() {
    let mut f = fixture();
    let capture = f.history.add(&shot(12, 9, 8, None)).unwrap().id;
    let destination = unassigned(&f.library);
    let first = collect(&mut f, std::slice::from_ref(&capture), &destination, "重放");
    let again = collect(&mut f, std::slice::from_ref(&capture), &destination, "重放");
    let (one, created, placement) = collected(&first[0]);
    let (two, created_again, placement_again) = collected(&again[0]);
    assert_eq!(
        (one, created, placement),
        (two, created_again, placement_again)
    );
    assert!(created);
    assert_eq!(f.library.collect_placements("重放").unwrap().len(), 1);
    // 另一次动作合并到同一张图：自己的记录写明不是新建。
    let other = collect(
        &mut f,
        std::slice::from_ref(&capture),
        &destination,
        "另一次",
    );
    assert!(!collected(&other[0]).1);
}

/// 真实的安全视角：合并到被挡住的成人图时只给受保护摘要；安全模式下新收的截图照常可见。
#[test]
fn a_merge_into_a_sealed_image_is_protected_under_the_real_safe_lens() {
    let mut f = fixture();
    f.library.set_safe_mode(false);
    let sealed = f.history.add(&shot(14, 9, 9, None)).unwrap().id;
    let copy = f._dir.path().join("sealed.png");
    std::fs::copy(f.history.file(&sealed).unwrap(), &copy).unwrap();
    let image = f
        .library
        .import(ImportSource { paths: vec![copy] })
        .wait()
        .items[0]
        .outcome
        .image_id()
        .unwrap()
        .to_owned();
    f.library
        .replace_source_rating(
            &FactSource::model("test"),
            &image,
            Some(RatingFact {
                rating: ContentRating::Explicit,
                score: Some(0.9),
            }),
        )
        .unwrap();
    f.library.set_safe_mode(true);
    let fresh = f.history.add(&shot(14, 9, 10, None)).unwrap().id;
    let destination = unassigned(&f.library);
    let receipt = |f: &mut Fixture, ids: &[String], request: &str| {
        let items = collect(f, ids, &destination, request);
        let library = &f.library;
        CaptureCollectReceipt::assemble(
            request.into(),
            destination.clone(),
            PlaceLabelParts::default(),
            items
                .into_iter()
                .map(|item| ReceiptItem { item, ready: true })
                .collect(),
            |collected| library.image(&collected.image_id).ok().map(|d| d.folders),
        )
    };

    let alone = receipt(&mut f, std::slice::from_ref(&fresh), "新图");
    assert!(!alone.private_summary);
    assert!(matches!(
        alone.items[0],
        CaptureCollectItem::Imported { .. }
    ));

    let mixed = receipt(&mut f, &[fresh.clone(), sealed.clone()], "混合");
    assert!(mixed.private_summary);
    let json = serde_json::to_string(&mixed).unwrap();
    assert!(!json.contains(&image), "回执里不出现被挡住的参考图身份");
    assert!(
        mixed
            .items
            .iter()
            .all(|item| matches!(item, CaptureCollectItem::Protected { .. })),
        "成功项都只给受保护摘要，不能靠数量相减认出是哪张"
    );
}
