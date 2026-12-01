//! Eagle 导入、搬家确认与打标词表的失败原因（#874）：错误代码、字段、日志原文，
//! 以及同一份输入里有几种问题时报哪一种。只经公开接口观察。

#[path = "support/eagle.rs"]
mod eagle;

use std::fmt::Display;
use std::path::Path;

use kinshoko_core::Library;
use kinshoko_core::error_projection::ErrorKind;
use kinshoko_core::library::{
    EagleLocationChoice, Error, ExternalVocabulary, ImportOutcome, ImportReport, ImportSource,
};
use serde_json::{Value, json};

fn import(library: &Library, path: &Path) -> ImportReport {
    library
        .import(ImportSource {
            paths: vec![path.to_path_buf()],
        })
        .wait()
}

/// 回执里 `path` 这一项的原因：前端拿到的 JSON 与运行日志里的原文。
fn failure(report: &ImportReport, path: &Path) -> (Value, String) {
    let item = report
        .items
        .iter()
        .find(|item| item.path == path)
        .unwrap_or_else(|| panic!("no item for {path:?}: {report:?}"));
    let ImportOutcome::ReadFailed { reason } = &item.outcome else {
        panic!("expected a failure for {path:?}: {item:?}");
    };
    (serde_json::to_value(reason).unwrap(), reason.to_string())
}

fn projected(error: impl Into<ErrorKind> + Display) -> (Value, String) {
    let text = error.to_string();
    (serde_json::to_value(error.into()).unwrap(), text)
}

/// 系统原文因平台而异：只固定代码，且 `detail` 与日志原文相同。
fn assert_system((value, text): &(Value, String)) {
    assert_eq!(value["code"], "system", "{value}");
    assert_eq!(value["detail"], json!(text), "{value}");
}

fn assert_metadata_invalid((value, text): &(Value, String)) {
    assert_eq!(value["code"], "eagleMetadataInvalid", "{value}");
    let detail = value["detail"].as_str().unwrap();
    assert!(!detail.is_empty());
    assert_eq!(
        text,
        &format!("Eagle 元数据缺少必需字段或格式无效：{detail}")
    );
}

fn field_invalid(field: &str) -> (Value, String) {
    (
        json!({ "code": "eagleItemFieldInvalid", "field": field }),
        format!("Eagle 条目的 {field} 无效"),
    )
}

/// 一个条目同时有几种问题时按固定顺序只报第一种；逐个修好，看下一种。
#[test]
fn an_eagle_item_with_several_defects_reports_them_in_a_fixed_order() {
    let dir = tempfile::tempdir().unwrap();
    let mut fixture = eagle::build(&dir.path().join("主库.library"), "4.0.0", 2);
    let library = Library::create(&dir.path().join("kinshoko"), "参考").unwrap();
    let item = fixture.item_dir(0);
    let good = fixture.items[0].clone();
    let metadata = item.join("metadata.json");
    let save = |fixture: &eagle::EagleFixture| eagle::write_json(&metadata, &fixture.items[0]);

    let check = |fixture: &mut eagle::EagleFixture, expected: Option<(Value, String)>| {
        let report = import(&library, &item);
        let actual = failure(&report, &item);
        match expected {
            Some(expected) => assert_eq!(actual, expected),
            None => assert_system(&actual),
        }
        fixture.items[0] = good.clone();
    };

    // 条目的 metadata.json 读不到。
    std::fs::remove_file(&metadata).unwrap();
    check(&mut fixture, None);

    // 读得到但不是合法 JSON：坏字段一个也不看。
    std::fs::write(&metadata, b"{ broken").unwrap();
    let report = import(&library, &item);
    assert_metadata_invalid(&failure(&report, &item));

    // 缺必需字段，也是元数据无效，原文带上 serde 的说明。
    fixture.items[0].as_object_mut().unwrap().remove("width");
    save(&fixture);
    let report = import(&library, &item);
    let width = failure(&report, &item);
    assert_metadata_invalid(&width);
    assert!(width.1.contains("width"), "{}", width.1);
    fixture.items[0] = good.clone();

    // id、name、ext 都坏时报 id；id 好了报 name；再报 ext。尺寸、标签、文件夹同时也坏。
    let all_wrong = |fixture: &mut eagle::EagleFixture| {
        let it = &mut fixture.items[0];
        it["id"] = json!("");
        it["name"] = json!("../outside");
        it["ext"] = json!("p/ng");
        it["width"] = json!(0);
        it["tags"] = json!([" "]);
        it["folders"] = json!(["NOPE"]);
    };
    all_wrong(&mut fixture);
    save(&fixture);
    check(&mut fixture, Some(field_invalid("id")));

    all_wrong(&mut fixture);
    fixture.items[0]["id"] = json!("ELSEWHERE");
    save(&fixture);
    check(&mut fixture, Some(field_invalid("name")));

    all_wrong(&mut fixture);
    fixture.items[0]["id"] = json!("..");
    fixture.items[0]["name"] = good["name"].clone();
    save(&fixture);
    check(&mut fixture, Some(field_invalid("id")));

    all_wrong(&mut fixture);
    fixture.items[0]["id"] = json!("ELSEWHERE");
    fixture.items[0]["name"] = good["name"].clone();
    save(&fixture);
    check(&mut fixture, Some(field_invalid("ext")));

    // 字段都合法但 id 与目录名不符：先于尺寸、标签与文件夹。
    all_wrong(&mut fixture);
    fixture.items[0]["id"] = json!("ELSEWHERE");
    fixture.items[0]["name"] = good["name"].clone();
    fixture.items[0]["ext"] = good["ext"].clone();
    save(&fixture);
    check(
        &mut fixture,
        Some((
            json!({ "code": "eagleItemIdMismatch" }),
            "Eagle 条目的 id 与 images 下的目录名不符".into(),
        )),
    );

    // 尺寸为 0 或有空白标签：先于文件夹。
    let size_or_tags = || {
        Some((
            json!({ "code": "eagleItemSizeOrTags" }),
            "Eagle 条目的尺寸或标签无效".to_owned(),
        ))
    };
    fixture.items[0]["width"] = json!(0);
    fixture.items[0]["folders"] = json!(["NOPE"]);
    save(&fixture);
    check(&mut fixture, size_or_tags());
    fixture.items[0]["height"] = json!(0);
    save(&fixture);
    check(&mut fixture, size_or_tags());
    fixture.items[0]["tags"] = json!(["蓝发", "  "]);
    fixture.items[0]["folders"] = json!(["NOPE"]);
    save(&fixture);
    check(&mut fixture, size_or_tags());

    // 引用了 Eagle 资料库里没有的文件夹：报第一个没有的。
    fixture.items[0]["folders"] = json!(["GIRL", "NOPE", "ALSO_NOPE"]);
    save(&fixture);
    check(
        &mut fixture,
        Some((
            json!({ "code": "eagleItemUnknownFolder", "folder": "NOPE" }),
            "Eagle 条目引用了不存在的文件夹：NOPE".into(),
        )),
    );

    // 修好以后照常进库，原图一直没动。
    assert!(fixture.original(0).is_file());
    save(&fixture);
    let report = import(&library, &item);
    assert!(
        matches!(report.items[0].outcome, ImportOutcome::Imported { .. }),
        "{report:?}"
    );
}

/// 资料库层面的问题报在资料库路径上，条目一个也不读。
#[test]
fn a_broken_eagle_library_reports_once_at_its_root_in_a_fixed_order() {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path().join("主库.library");
    let mut fixture = eagle::build(&root, "4.0.0", 2);
    // 条目也坏：资料库的问题先报，条目不出现在回执里。
    fixture.items[0]["width"] = json!(0);
    fixture.save_item(0);
    let library = Library::create(&dir.path().join("kinshoko"), "参考").unwrap();
    let only_root = |report: &ImportReport| {
        assert_eq!(report.items.len(), 1, "{report:?}");
        failure(report, &root)
    };

    // images 读不到时先报它，不看 metadata.json。
    let images = root.join("images");
    let aside = dir.path().join("images-aside");
    std::fs::rename(&images, &aside).unwrap();
    std::fs::write(root.join("metadata.json"), b"not json").unwrap();
    assert_system(&only_root(&import(&library, &root)));
    std::fs::rename(&aside, &images).unwrap();

    // metadata.json 不是合法 JSON。
    assert_metadata_invalid(&only_root(&import(&library, &root)));

    // metadata.json 读不到。
    std::fs::remove_file(root.join("metadata.json")).unwrap();
    assert_system(&only_root(&import(&library, &root)));

    // 文件夹 id 重复、id 为空、名称空白，都是同一个原因；嵌套的也查。
    let folders_invalid = (
        json!({ "code": "eagleFoldersInvalid" }),
        "Eagle 文件夹的 id 或名称无效，或 id 重复".to_owned(),
    );
    for folders in [
        json!([{ "id": "A", "name": "甲" }, { "id": "A", "name": "乙" }]),
        json!([{ "id": "", "name": "甲" }]),
        json!([{ "id": "A", "name": "  " }]),
        json!([{ "id": "A", "name": "甲", "children": [{ "id": "A", "name": "乙" }] }]),
    ] {
        eagle::write_json(&root.join("metadata.json"), &json!({ "folders": folders }));
        assert_eq!(only_root(&import(&library, &root)), folders_invalid);
    }
    assert!(library.eagle_sources().unwrap().is_empty());

    // 已登记的来源重导时，资料库元数据坏了也报在资料库路径上。
    eagle::write_json(
        &root.join("metadata.json"),
        &json!({ "folders": [
            { "id": "GIRL", "name": "女" }, { "id": "HAIR", "name": "发型" }
        ] }),
    );
    let report = import(&library, &root);
    assert_eq!(
        failure(&report, &fixture.item_dir(0)).0["code"],
        "eagleItemSizeOrTags"
    );
    assert_eq!(library.eagle_sources().unwrap().len(), 1);
    std::fs::write(root.join("metadata.json"), br#"{ "folders": 3 }"#).unwrap();
    assert_metadata_invalid(&only_root(&import(&library, &root)));
    eagle::write_json(
        &root.join("metadata.json"),
        &json!({ "folders": [{ "id": "GIRL", "name": "" }] }),
    );
    assert_eq!(only_root(&import(&library, &root)), folders_invalid);
}

/// 单独导入条目时先登记它的资料库：资料库的问题报在条目上，先于条目自己的问题。
#[test]
fn importing_a_single_item_reports_its_library_problem_first() {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path().join("主库.library");
    let mut fixture = eagle::build(&root, "4.0.0", 1);
    let item = fixture.item_dir(0);
    fixture.items[0]["id"] = json!("");
    eagle::write_json(&item.join("metadata.json"), &fixture.items[0]);
    let library = Library::create(&dir.path().join("kinshoko"), "参考").unwrap();

    std::fs::write(root.join("metadata.json"), b"not json").unwrap();
    assert_metadata_invalid(&failure(&import(&library, &item), &item));

    eagle::write_json(
        &root.join("metadata.json"),
        &json!({ "folders": [{ "id": "X", "name": "甲" }, { "id": "X", "name": "乙" }] }),
    );
    assert_eq!(
        failure(&import(&library, &item), &item),
        (
            json!({ "code": "eagleFoldersInvalid" }),
            "Eagle 文件夹的 id 或名称无效，或 id 重复".into()
        )
    );
    assert!(library.eagle_sources().unwrap().is_empty());
}

/// 搬了家的资料库：整库导入只提议确认，单独导入条目报“待确认”，都不读条目。
#[test]
fn a_moved_eagle_library_waits_for_confirmation_before_anything_else() {
    let dir = tempfile::tempdir().unwrap();
    let old = dir.path().join("旧.library");
    let fixture = eagle::build(&old, "4.0.0", 2);
    let library = Library::create(&dir.path().join("kinshoko"), "参考").unwrap();
    import(&library, &old);
    let moved = dir.path().join("新.library");
    std::fs::rename(&old, &moved).unwrap();
    // 条目和资料库元数据都坏了，仍先报搬家。
    let mut items = fixture.items.clone();
    items[0]["id"] = json!("");
    eagle::write_json(
        &moved.join("images/ITEM000000000.info/metadata.json"),
        &items[0],
    );
    std::fs::write(moved.join("metadata.json"), b"not json").unwrap();

    let report = import(&library, &moved);
    assert!(report.items.is_empty(), "{report:?}");
    assert_eq!(report.eagle_relocations.len(), 1, "{report:?}");

    let item = moved.join("images/ITEM000000000.info");
    assert_eq!(
        failure(&import(&library, &item), &item),
        (
            json!({ "code": "eagleRelocationUnconfirmed" }),
            "这个 Eagle 资料库像是已登记的来源搬了家，确认后才能迁入".into()
        )
    );
    assert_eq!(library.eagle_sources().unwrap().len(), 1);
}

fn library_error(error: Error) -> (Value, String) {
    let text = error.to_string();
    (serde_json::to_value(ErrorKind::from(error)).unwrap(), text)
}

/// 确认搬家位置时，Eagle 资料库本身的问题仍是读写文件失败（数据无效），原文是 Eagle 的原因。
#[test]
fn confirming_a_location_keeps_each_failure_reason() {
    let dir = tempfile::tempdir().unwrap();
    let first = dir.path().join("甲.library");
    eagle::build(&first, "4.0.0", 1);
    let library = Library::create(&dir.path().join("kinshoko"), "参考").unwrap();
    import(&library, &first);
    let source_id = library.eagle_sources().unwrap()[0].id.clone();

    let io_invalid_data = |error: Error, detail: Option<&str>| {
        let Error::Io(io) = &error else {
            panic!("expected Io: {error:?}");
        };
        assert_eq!(io.kind(), std::io::ErrorKind::InvalidData, "{error:?}");
        let inner = io.to_string();
        if let Some(detail) = detail {
            assert_eq!(inner, detail);
        }
        assert_eq!(
            library_error(error),
            (
                json!({ "code": "io", "detail": inner }),
                format!("读写文件失败：{inner}")
            )
        );
    };

    // 位置不存在：两种选择都先在规范路径上失败，未知来源也不例外。
    let missing = dir.path().join("不存在.library");
    for choice in [
        EagleLocationChoice::Separate,
        EagleLocationChoice::Moved {
            source_id: "nope".into(),
        },
    ] {
        io_invalid_data(
            library
                .confirm_eagle_location(&missing, choice)
                .unwrap_err(),
            None,
        );
    }

    // 单独登记：元数据坏了、文件夹无效。
    let second = dir.path().join("乙.library");
    eagle::build(&second, "4.0.0", 1);
    std::fs::write(second.join("metadata.json"), b"not json").unwrap();
    let error = library
        .confirm_eagle_location(&second, EagleLocationChoice::Separate)
        .unwrap_err();
    let Error::Io(io) = &error else {
        panic!("expected Io: {error:?}");
    };
    let text = io.to_string();
    assert!(
        text.starts_with("Eagle 元数据缺少必需字段或格式无效："),
        "{text}"
    );
    io_invalid_data(error, Some(&text));

    eagle::write_json(
        &second.join("metadata.json"),
        &json!({ "folders": [{ "id": "", "name": "甲" }] }),
    );
    io_invalid_data(
        library
            .confirm_eagle_location(&second, EagleLocationChoice::Separate)
            .unwrap_err(),
        Some("Eagle 文件夹的 id 或名称无效，或 id 重复"),
    );
    assert_eq!(library.eagle_sources().unwrap().len(), 1);

    // 按搬家确认：未知来源、位置已是另一个来源。按搬家确认不读元数据。
    assert_eq!(
        library_error(
            library
                .confirm_eagle_location(
                    &second,
                    EagleLocationChoice::Moved {
                        source_id: "nope".into()
                    }
                )
                .unwrap_err()
        ),
        (
            json!({ "code": "unknownEagleSource" }),
            "资料库里没有登记这个 Eagle 来源".into()
        )
    );
    eagle::write_json(&second.join("metadata.json"), &json!({ "folders": [] }));
    library
        .confirm_eagle_location(&second, EagleLocationChoice::Separate)
        .unwrap();
    assert_eq!(
        library_error(
            library
                .confirm_eagle_location(&second, EagleLocationChoice::Moved { source_id })
                .unwrap_err()
        ),
        (
            json!({ "code": "eagleLocationTaken" }),
            "这个位置已经登记为另一个 Eagle 来源".into()
        )
    );
}

#[test]
fn reading_a_tagger_vocabulary_keeps_each_failure_reason() {
    let dir = tempfile::tempdir().unwrap();
    let csv = dir.path().join("selected_tags.csv");

    assert_system(&projected(
        ExternalVocabulary::read_tags_csv(&csv).unwrap_err(),
    ));

    // 没有 name 列：先于后面的坏行。
    std::fs::write(&csv, "tag_id,label\n1,blue_hair\n2\n").unwrap();
    assert_eq!(
        projected(ExternalVocabulary::read_tags_csv(&csv).unwrap_err()),
        (
            json!({ "code": "vocabularyNoNameColumn" }),
            "词表缺少 name 列".into()
        )
    );

    // 列数不一的行。
    std::fs::write(&csv, "tag_id,name\n1,blue_hair\n2\n").unwrap();
    assert_system(&projected(
        ExternalVocabulary::read_tags_csv(&csv).unwrap_err(),
    ));

    std::fs::write(&csv, "tag_id,name\n1,blue_hair\n").unwrap();
    assert_eq!(
        ExternalVocabulary::read_tags_csv(&csv).unwrap(),
        vec!["blue_hair".to_owned()]
    );
}
