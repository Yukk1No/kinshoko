//! 准备模型（下载、校验、改写）与导入模型包的失败（#875）：每种失败交给界面的错误代码 JSON
//! 与写进运行日志的原文固定不变。系统给的说明（`detail`）随系统语言变，只核对它与原文一致。

use std::fmt::Display;
use std::sync::atomic::AtomicBool;

use kinshoko_core::error_projection::ErrorKind;
use kinshoko_core::tagging::Chunking;
use serde_json::{Value, json};

use super::*;

/// 交给界面的 JSON 与日志原文。
fn wire<E: Into<ErrorKind> + Display>(error: E) -> (Value, String) {
    let text = error.to_string();
    (serde_json::to_value(error.into()).unwrap(), text)
}

/// 原文 = `prefix` + JSON 里的 `detail`：系统说明原样附在后面。
fn detailed(wire: &(Value, String), code: &str, prefix: &str) {
    let (value, text) = wire;
    assert_eq!(value["code"], code, "{value}");
    let detail = value["detail"].as_str().unwrap();
    assert!(!detail.is_empty(), "{value}");
    assert_eq!(text, &format!("{prefix}{detail}"));
}

fn chunked(mut spec: ModelSpec) -> ModelSpec {
    spec.chunking = Some(Chunking {
        blocks: vec![7],
        chunks: 8,
        sha256: "0".repeat(64),
    });
    spec
}

#[test]
fn download_failures_keep_their_codes_and_log_text() {
    let dir = tempfile::tempdir().unwrap();
    let server = ModelServer::start();
    let store = ModelStore::new(dir.path().join("models"), server.base_url());
    let never = AtomicBool::new(false);

    let missing = support::test_spec("missing", Device::Cpu, b"never published");
    assert_eq!(
        wire(store.prepare(&missing, &mut |_| {}, &never).unwrap_err()),
        (
            json!({ "code": "downloadRefused", "status": 404 }),
            "下载失败：服务器返回 404".to_owned()
        )
    );

    let (gpu, _) = specs(&server);
    let stopped = AtomicBool::new(true);
    assert_eq!(
        wire(store.prepare(&gpu, &mut |_| {}, &stopped).unwrap_err()),
        (
            json!({ "code": "downloadStopped" }),
            "下载已停止".to_owned()
        )
    );

    let blocked = dir.path().join("不是目录");
    std::fs::write(&blocked, b"file").unwrap();
    let store = ModelStore::new(blocked, server.base_url());
    detailed(
        &wire(store.prepare(&gpu, &mut |_| {}, &never).unwrap_err()),
        "modelDirFailed",
        "无法建立模型目录：",
    );
}

#[test]
fn verification_failures_keep_their_codes_and_log_text() {
    let dir = tempfile::tempdir().unwrap();
    let server = ModelServer::start();
    let store = ModelStore::new(dir.path().join("models"), server.base_url());
    let never = AtomicBool::new(false);
    let (gpu, cpu) = specs(&server);

    // 服务器上的文件换成同样大小的别的内容。
    server.put(&support::model_path(&gpu, &gpu.file), b"FAKE ONNX MODEL");
    assert_eq!(
        wire(store.prepare(&gpu, &mut |_| {}, &never).unwrap_err()),
        (
            json!({ "code": "modelChecksumFailed", "model": "测试模型 gpu" }),
            "测试模型 gpu 校验失败，已删除，稍后重新下载".to_owned()
        )
    );

    server.put(
        &support::model_path(&cpu, &cpu.tags_file),
        b"name,category\nx,0\n",
    );
    assert_eq!(
        wire(store.prepare(&cpu, &mut |_| {}, &never).unwrap_err()),
        (
            json!({ "code": "modelTagsChecksumFailed", "model": "测试模型 cpu" }),
            "测试模型 cpu 的词表校验失败，已删除，稍后重新下载".to_owned()
        )
    );
}

#[test]
fn rewrite_and_file_system_failures_keep_their_codes_and_log_text() {
    let dir = tempfile::tempdir().unwrap();
    let server = ModelServer::start();
    let store = ModelStore::new(dir.path().join("models"), server.base_url());
    let never = AtomicBool::new(false);

    // 测试模型不是真的 ONNX：改写为分块注意力失败。
    let rewrite = chunked(server.publish("rewrite", Device::Cpu, MODEL));
    let failed = wire(store.prepare(&rewrite, &mut |_| {}, &never).unwrap_err());
    assert_eq!(failed.0["model"], "测试模型 rewrite");
    detailed(
        &failed,
        "modelRewriteFailed",
        "改写 测试模型 rewrite 失败：",
    );

    // 记下校验结果的文件被同名目录占着：系统错误，原样显示。
    let blocked = server.publish("blocked", Device::Cpu, MODEL);
    std::fs::create_dir_all(dir.path().join("models/blocked/model.onnx.verified")).unwrap();
    detailed(
        &wire(store.prepare(&blocked, &mut |_| {}, &never).unwrap_err()),
        "system",
        "",
    );
}

#[test]
fn package_failures_keep_their_codes_and_log_text() {
    let dir = tempfile::tempdir().unwrap();
    let server = ModelServer::start();
    let (gpu, cpu) = specs(&server);
    let store = ModelStore::new(dir.path().join("models"), server.base_url());
    let models = [gpu.clone(), cpu];
    let tags = ("selected_tags.csv", TAGS_CSV.as_bytes());
    let import = |entries: &[(&str, &[u8])]| {
        wire(
            store
                .import_package(&package(dir.path(), entries), &models)
                .unwrap_err(),
        )
    };
    let plain = |code: Value, text: &str| (code, text.to_owned());

    detailed(
        &wire(
            store
                .import_package(&dir.path().join("不存在.zip"), &models)
                .unwrap_err(),
        ),
        "modelPackageUnopenable",
        "无法打开模型包：",
    );
    let not_zip = dir.path().join("坏包.zip");
    std::fs::write(&not_zip, b"not a zip at all").unwrap();
    detailed(
        &wire(store.import_package(&not_zip, &models).unwrap_err()),
        "modelPackageNotZip",
        "无法读取模型包（不是 zip）：",
    );
    assert_eq!(
        import(&[("a.onnx", MODEL), ("b/c.onnx", MODEL), tags]),
        plain(
            json!({ "code": "modelPackageManyModels" }),
            "模型包里有不止一个模型文件（.onnx）"
        )
    );
    assert_eq!(
        import(&[tags]),
        plain(
            json!({ "code": "modelPackageNoModel" }),
            "模型包里没有模型文件（.onnx）"
        )
    );
    assert_eq!(
        import(&[("model_fp16.onnx", MODEL)]),
        plain(
            json!({ "code": "modelPackageNoTags", "file": "selected_tags.csv" }),
            "模型包里没有词表 selected_tags.csv"
        )
    );
    assert_eq!(
        import(&[
            ("model_fp16.onnx", MODEL),
            ("selected_tags.csv", b"a,b\n1,2\n")
        ]),
        plain(
            json!({ "code": "modelPackageTagsInvalid", "file": "selected_tags.csv" }),
            "模型包里的词表 selected_tags.csv 格式不对"
        )
    );
    assert_eq!(
        import(&[("其他.onnx", b"other"), tags]),
        plain(
            json!({ "code": "modelPackageUnsupported", "file": "其他.onnx" }),
            "模型包里的 其他.onnx 不是 Kinshoko 支持的模型"
        )
    );
    assert_eq!(
        import(&[("坏的.onnx", b"FAKE ONNX MODEL"), tags]),
        plain(
            json!({ "code": "modelPackageDamaged", "file": "坏的.onnx" }),
            "模型包校验失败：坏的.onnx 已损坏，或不是 Kinshoko 支持的版本"
        )
    );
    assert_eq!(
        import(&[
            ("model_fp16.onnx", MODEL),
            ("selected_tags.csv", b"name,category\nx,0\n")
        ]),
        plain(
            json!({
                "code": "modelPackageTagsMismatch",
                "file": "selected_tags.csv",
                "model": "测试模型 gpu"
            }),
            "模型包里的词表 selected_tags.csv 与 测试模型 gpu 不配套（内容、顺序或行数不同）"
        )
    );

    // 导入后在本机改写为分块注意力，与下载后的改写是同一步，失败也一样。
    let rewrite = [chunked(gpu)];
    let failed = wire(
        store
            .import_package(
                &package(dir.path(), &[("model_fp16.onnx", MODEL), tags]),
                &rewrite,
            )
            .unwrap_err(),
    );
    assert_eq!(failed.0["model"], "测试模型 gpu");
    detailed(&failed, "modelRewriteFailed", "改写 测试模型 gpu 失败：");
}
