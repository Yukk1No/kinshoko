//! 状态里的原因交给界面的 JSON 与写进运行日志的原文（#862）：错误代码、字段与中文说明都不变。

use super::*;
use kinshoko_core::tagging::{
    DeviceInfo, PreparedModel, SessionStopper, TagFailure, Tagger, TaggerSession, TaggingLog,
};

/// 状态的 JSON，与运行日志里会记下的原因原文。
fn wire(status: &TaggingStatus) -> (serde_json::Value, Vec<String>) {
    let texts = match status {
        TaggingStatus::Failed { reason } => vec![reason.to_string()],
        TaggingStatus::NoDevice { reasons } => reasons.iter().map(ToString::to_string).collect(),
        TaggingStatus::NeedsDownload {
            fallback: Some(reasons),
            ..
        } => reasons.iter().map(ToString::to_string).collect(),
        _ => Vec::new(),
    };
    (serde_json::to_value(status).unwrap(), texts)
}

fn failed(tagging: &Tagging) -> TaggingStatus {
    wait_for(tagging, "出错", |s| {
        matches!(s, TaggingStatus::Failed { .. })
    })
}

fn slow_retry(mut config: TaggingConfig) -> TaggingConfig {
    config.retry_delay = Duration::from_secs(5);
    config
}

#[test]
fn missing_hardware_reasons_keep_their_codes_and_text() {
    let f = Fixture::new(1);
    f.fake.set_gpu(None);
    let gpu = f.server.publish("gpu", Device::DirectMl, b"gpu model");
    let cpu = f.server.publish("cpu", Device::Cpu, b"cpu model");
    let mut config = slow_retry(f.config(vec![gpu, cpu]));
    config.preferred = Some(Device::DirectMl);
    let tagging = f.start(config);
    let status = wait_for(&tagging, "显卡不可用", |s| {
        matches!(s, TaggingStatus::NoDevice { .. })
    });
    assert_eq!(
        wire(&status),
        (
            serde_json::json!({ "state": "noDevice", "reasons": [{ "code": "taggingNoGpu" }] }),
            vec!["没有独立显卡".to_owned()]
        )
    );
}

#[test]
fn too_little_memory_keeps_the_gpu_name_and_the_size_needed() {
    let f = Fixture::new(1);
    f.fake.set_gpu(Some(1_000_000_000));
    f.fake.set_available_ram(1_000_000_000);
    let gpu = f.server.publish("gpu", Device::DirectMl, b"gpu model");
    let mut cpu = f.server.publish("cpu", Device::Cpu, b"cpu model");
    cpu.ram_need = 4_000_000_000;
    let tagging = f.start(slow_retry(f.config(vec![gpu, cpu])));
    let status = wait_for(&tagging, "内存不够", |s| {
        matches!(s, TaggingStatus::NoDevice { .. })
    });
    assert_eq!(
        wire(&status),
        (
            serde_json::json!({ "state": "noDevice", "reasons": [
                { "code": "taggingVramShort", "gpu": "测试显卡", "need": "2.2 GB" },
                { "code": "taggingRamShort", "need": "5.5 GB" },
            ] }),
            vec![
                "测试显卡 的显存额度不够（需要约 2.2 GB）".to_owned(),
                "可用内存不够（需要约 5.5 GB）".to_owned(),
            ]
        )
    );
}

#[test]
fn no_model_at_all_is_its_own_reason() {
    let f = Fixture::new(1);
    let tagging = f.start(slow_retry(f.config(Vec::new())));
    let status = wait_for(&tagging, "没有模型", |s| {
        matches!(s, TaggingStatus::NoDevice { .. })
    });
    assert_eq!(
        wire(&status),
        (
            serde_json::json!({ "state": "noDevice", "reasons": [{ "code": "taggingNoModel" }] }),
            vec!["没有可用的打标模型".to_owned()]
        )
    );
}

#[test]
fn falling_back_from_an_unreliable_gpu_keeps_its_reason() {
    let f = Fixture::new(1);
    f.fake.set_gpu(Some(GPU_BUDGET));
    f.fake.set_available_ram(16_000_000_000);
    f.fake.lose_device_on(&f.original(0), 2);
    let gpu = f.server.publish("gpu", Device::DirectMl, b"gpu model");
    let cpu = f.server.publish("cpu", Device::Cpu, b"cpu model");
    let tagging = f.start(f.config(vec![gpu, cpu.clone()]));
    tagging.download();
    let status = wait_for(&tagging, "退回 CPU 时询问下载", |s| {
        matches!(s, TaggingStatus::NeedsDownload { .. })
    });
    assert_eq!(
        wire(&status),
        (
            serde_json::json!({
                "state": "needsDownload",
                "model": cpu.label,
                "size": cpu.size,
                "downloaded": 0,
                "fallback": [{ "code": "taggingGpuUnreliable" }],
                "cancelled": false,
            }),
            vec!["显卡多次出错，本次不再使用".to_owned()]
        )
    );
}

#[test]
fn a_crashed_session_reports_the_tagger_detail() {
    let f = Fixture::new(1);
    f.fake.crash_on(&f.original(0), 1);
    let cpu = f.server.publish("cpu", Device::Cpu, b"cpu model");
    let tagging = f.start(slow_retry(f.config(vec![cpu])));
    tagging.download();
    assert_eq!(
        wire(&failed(&tagging)),
        (
            serde_json::json!({ "state": "failed", "reason": {
                "code": "taggingCrashed", "detail": "模拟崩溃"
            } }),
            vec!["打标子进程异常退出：模拟崩溃".to_owned()]
        )
    );
}

#[test]
fn a_lost_gpu_reports_the_tagger_detail() {
    let f = Fixture::new(1);
    f.fake.set_gpu(Some(GPU_BUDGET));
    f.fake.lose_device_on(&f.original(0), 1);
    let gpu = f.server.publish("gpu", Device::DirectMl, b"gpu model");
    let tagging = f.start(slow_retry(f.config(vec![gpu])));
    tagging.download();
    assert_eq!(
        wire(&failed(&tagging)),
        (
            serde_json::json!({ "state": "failed", "reason": {
                "code": "taggingDeviceLost", "detail": "模拟显卡重置"
            } }),
            vec!["显卡被重置或显存不足：模拟显卡重置".to_owned()]
        )
    );
}

/// 会话起不来的打标子进程。
struct NoStart;

impl Tagger for NoStart {
    fn probe(&self) -> DeviceInfo {
        DeviceInfo {
            gpu: None,
            available_ram: 16_000_000_000,
        }
    }

    fn start(
        &self,
        _: &PreparedModel,
        _: Device,
        _: &dyn Fn(SessionStopper),
    ) -> Result<Box<dyn TaggerSession>, TagFailure> {
        Err(TagFailure::Crashed("加载失败".into()))
    }
}

#[test]
fn a_session_that_cannot_start_nests_the_tagger_failure() {
    let f = Fixture::new(1);
    let cpu = f.server.publish("cpu", Device::Cpu, b"cpu model");
    let tagging = Tagging::start(
        Arc::new(vec![f.library.clone()]),
        Arc::new(NoStart),
        slow_retry(f.config(vec![cpu])),
    );
    tagging.download();
    let status = failed(&tagging);
    assert_eq!(
        wire(&status),
        (
            serde_json::json!({ "state": "failed", "reason": {
                "code": "taggingStartFailed",
                "cause": { "code": "taggingCrashed", "detail": "加载失败" },
            } }),
            vec!["无法开始打标：打标子进程异常退出：加载失败".to_owned()]
        )
    );

    let mut log = TaggingLog::new(None);
    assert!(
        log.observe(&status, Instant::now()).is_some(),
        "出错照常记进运行日志"
    );
}

/// 准备模型的失败（#875）照原来的错误代码与原文进状态。
#[test]
fn model_preparation_failures_keep_their_codes_and_text() {
    let f = Fixture::new(1);
    let missing = support::test_spec("missing", Device::Cpu, b"never published");
    let tagging = f.start(slow_retry(f.config(vec![missing])));
    tagging.download();
    assert_eq!(
        wire(&failed(&tagging)),
        (
            serde_json::json!({ "state": "failed", "reason": {
                "code": "downloadRefused", "status": 404
            } }),
            vec!["下载失败：服务器返回 404".to_owned()]
        )
    );
}
