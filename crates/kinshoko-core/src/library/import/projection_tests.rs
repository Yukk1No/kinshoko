//! 导入分项原因交给界面时的形状（#863）：每种原因的错误代码 JSON 与日志原文固定不变，
//! 多种失败同时出现时报哪一种也不变。
use serde_json::{Value, json};

use super::*;
use crate::CommandError;
use crate::command_error::ErrorKind;

/// 一项导入的原因经过回执后的样子：交给界面的 JSON 与 `Display`。
fn shape(outcome: &ImportOutcome) -> (Value, String) {
    let ImportOutcome::ReadFailed { reason } = outcome else {
        panic!("应为读取失败：{outcome:?}");
    };
    (serde_json::to_value(outcome).unwrap(), reason.to_string())
}

fn failed(reason: Value) -> Value {
    json!({ "kind": "readFailed", "reason": reason })
}

fn db_error() -> rusqlite::Error {
    rusqlite::Error::QueryReturnedNoRows
}

/// 导入代码里会出现的每一种原因，按当时的写法构造。
fn outcomes() -> Vec<(&'static str, ImportOutcome)> {
    let read_failed = |reason: CommandError| ImportOutcome::ReadFailed { reason };
    let write_failed = |e: Error| {
        read_failed(CommandError::caused_by(
            e,
            |cause| ErrorKind::ImportWriteFailed { cause },
            |e| format!("写入资料库失败：{e}"),
        ))
    };
    vec![
        (
            "target",
            read_failed(target_unavailable(Error::SourceChanged)),
        ),
        ("write", write_failed(Error::UnknownFolder)),
        ("revoked", write_failed(Error::DestinationRevoked)),
        (
            "pending",
            read_failed(CommandError::caused_by(
                CommandError::system(db_error()),
                |cause| ErrorKind::ImportWriteFailed { cause },
                |e| format!("写入资料库失败：{e}"),
            )),
        ),
        (
            "crashed",
            read_failed(CommandError::new(
                ErrorKind::ImportItemCrashed,
                "处理这一项时出错",
            )),
        ),
        (
            "cancelled",
            read_failed(CommandError::new(ErrorKind::ImportCancelled, "导入已取消")),
        ),
        (
            "undecodable",
            read_failed(CommandError::new(
                ErrorKind::ImportUndecodable {
                    detail: "bad header".into(),
                },
                "无法解码：bad header",
            )),
        ),
        (
            "eagleMissing",
            read_failed(CommandError::new(
                ErrorKind::EagleOriginalMissing,
                "找不到 Eagle 原图",
            )),
        ),
        (
            "io",
            read_failed(CommandError::system(std::io::Error::other("disk gone"))),
        ),
        (
            "eagleSize",
            read_failed(CommandError::new(
                ErrorKind::EagleItemSizeMismatch,
                "Eagle 条目的 size 与原文件字节数不符",
            )),
        ),
        (
            "packageSha",
            read_failed(CommandError::new(
                ErrorKind::PackageShaMismatch,
                "与参考组包记录的 SHA-256 不符",
            )),
        ),
        (
            "deletionMemory",
            read_failed({
                let e = Error::Db(db_error());
                CommandError::new(
                    ErrorKind::DeletionMemoryUnreadable {
                        detail: e.to_string(),
                    },
                    format!("读取删除记忆失败：{e}"),
                )
            }),
        ),
        (
            "staged",
            read_failed(CommandError::new(
                ErrorKind::StagedFileMismatch,
                "暂存文件校验不一致",
            )),
        ),
        (
            "contentMismatch",
            read_failed(CommandError::new(
                ErrorKind::OriginalContentMismatch,
                "资料库中同名原文件内容不符",
            )),
        ),
        (
            "changed",
            read_failed(CommandError::new(
                ErrorKind::OriginalChangedDuringImport,
                "原文件在导入过程中变了",
            )),
        ),
        (
            "backup",
            read_failed(CommandError::new(
                ErrorKind::ImportBackupFolder,
                "这是图库备份，要在备份设置里恢复",
            )),
        ),
        (
            "eagle",
            read_failed(CommandError::new(
                ErrorKind::EagleItemPathInvalid,
                "Eagle 条目路径无效",
            )),
        ),
    ]
}

#[test]
fn every_item_reason_keeps_its_code_and_log_text() {
    let expected = [
        (
            "target",
            json!({ "code": "importTargetUnavailable", "cause": { "code": "sourceChanged" } }),
            "保存目标不可用：来源记录已变化，请重新选择资料库来源",
        ),
        (
            "write",
            json!({ "code": "importWriteFailed", "cause": { "code": "unknownFolder" } }),
            "写入资料库失败：资料库中没有这个文件夹",
        ),
        (
            "revoked",
            json!({ "code": "importWriteFailed", "cause": { "code": "destinationRevoked" } }),
            "写入资料库失败：资料库已取消登记，保存目标不可用",
        ),
        (
            "pending",
            json!({
                "code": "importWriteFailed",
                "cause": { "code": "system", "detail": "Query returned no rows" }
            }),
            "写入资料库失败：Query returned no rows",
        ),
        (
            "crashed",
            json!({ "code": "importItemCrashed" }),
            "处理这一项时出错",
        ),
        (
            "cancelled",
            json!({ "code": "importCancelled" }),
            "导入已取消",
        ),
        (
            "undecodable",
            json!({ "code": "importUndecodable", "detail": "bad header" }),
            "无法解码：bad header",
        ),
        (
            "eagleMissing",
            json!({ "code": "eagleOriginalMissing" }),
            "找不到 Eagle 原图",
        ),
        (
            "io",
            json!({ "code": "system", "detail": "disk gone" }),
            "disk gone",
        ),
        (
            "eagleSize",
            json!({ "code": "eagleItemSizeMismatch" }),
            "Eagle 条目的 size 与原文件字节数不符",
        ),
        (
            "packageSha",
            json!({ "code": "packageShaMismatch" }),
            "与参考组包记录的 SHA-256 不符",
        ),
        (
            "deletionMemory",
            json!({
                "code": "deletionMemoryUnreadable",
                "detail": "资料库数据库出错：Query returned no rows"
            }),
            "读取删除记忆失败：资料库数据库出错：Query returned no rows",
        ),
        (
            "staged",
            json!({ "code": "stagedFileMismatch" }),
            "暂存文件校验不一致",
        ),
        (
            "contentMismatch",
            json!({ "code": "originalContentMismatch" }),
            "资料库中同名原文件内容不符",
        ),
        (
            "changed",
            json!({ "code": "originalChangedDuringImport" }),
            "原文件在导入过程中变了",
        ),
        (
            "backup",
            json!({ "code": "importBackupFolder" }),
            "这是图库备份，要在备份设置里恢复",
        ),
        (
            "eagle",
            json!({ "code": "eagleItemPathInvalid" }),
            "Eagle 条目路径无效",
        ),
    ];
    let outcomes = outcomes();
    assert_eq!(outcomes.len(), expected.len());
    for ((name, outcome), (expected_name, reason, text)) in outcomes.iter().zip(expected) {
        assert_eq!(*name, expected_name);
        assert_eq!(shape(outcome), (failed(reason), text.to_owned()), "{name}");
    }
}

fn png(path: &Path) {
    image::RgbaImage::from_fn(4, 3, |x, y| image::Rgba([x as u8, y as u8, 90, 255]))
        .save(path)
        .unwrap();
}

/// 走真实的导入任务：读不到、解码不了、保存目标失效，分别得到原来的代码与原文；
/// 同一项既读不到又遇上保存目标失效时，仍报保存目标。
#[test]
fn import_tasks_report_item_reasons_in_their_original_order() {
    let dir = tempfile::tempdir().unwrap();
    let library = super::super::Library::create(&dir.path().join("lib"), "库").unwrap();
    let missing = dir.path().join("missing.png");
    let broken = dir.path().join("broken.png");
    std::fs::write(&broken, b"\x89PNG\r\n\x1a\n not really a png").unwrap();
    let good = dir.path().join("good.png");
    png(&good);

    let report = library
        .import(ImportSource {
            paths: vec![missing.clone(), broken.clone(), good.clone()],
        })
        .wait();
    let kinds: Vec<_> = report
        .items
        .iter()
        .map(|item| serde_json::to_value(&item.outcome).unwrap()["kind"].clone())
        .collect();
    assert_eq!(
        kinds,
        [json!("readFailed"), json!("readFailed"), json!("imported")]
    );
    let (missing_json, missing_text) = shape(&report.items[0].outcome);
    assert_eq!(missing_json["reason"]["code"], "system");
    assert_eq!(missing_json["reason"]["detail"], json!(missing_text));
    let (broken_json, broken_text) = shape(&report.items[1].outcome);
    assert_eq!(broken_json["reason"]["code"], "importUndecodable");
    assert_eq!(
        broken_text,
        format!(
            "无法解码：{}",
            broken_json["reason"]["detail"].as_str().unwrap()
        )
    );
    assert_eq!(
        report.retry_source().unwrap().paths,
        vec![missing.clone(), broken]
    );

    // 保存目标在任务开始前就已失效：每个选中的路径都报保存目标，不再去读文件。
    let elsewhere = SaveDestination {
        library_id: "elsewhere".into(),
        folder_id: None,
    };
    let report = start_to(
        library.inner.clone(),
        ImportSource {
            paths: vec![missing, good],
        },
        ImportOptions::default(),
        elsewhere,
    )
    .wait();
    assert_eq!(report.items.len(), 2);
    for item in &report.items {
        assert_eq!(
            shape(&item.outcome),
            (
                failed(
                    json!({ "code": "importTargetUnavailable", "cause": { "code": "sourceChanged" } })
                ),
                "保存目标不可用：来源记录已变化，请重新选择资料库来源".to_owned()
            )
        );
    }
    assert!(!report.cancelled);
}
