//! ONNX Runtime 推理（移植自 `tools/tagger-probe` 的 bench.rs）。

use std::path::Path;
use std::sync::{Arc, Condvar, Mutex, OnceLock};
use std::time::Duration;

use kinshoko_core::tagging::{Device, EngineError, RawTag};
use ort::environment::Environment;
use ort::session::{HasSelectedOutputs, OutputSelector, RunOptions, Session};
use ort::value::TensorRef;

use crate::preprocess::Prepared;
use crate::sysinfo;

/// 推理进行中多久查一次显存占用。
const VRAM_POLL: Duration = Duration::from_millis(250);

/// 本进程的显存占用超过系统给的额度时，给画师看的原因；没有超额（或没有独显）时为空。
/// 超额时 Windows 把显存换页出去，一张要一分钟，同时开着的游戏也会卡顿甚至让驱动重置（#212）。
fn vram_exceeded() -> Option<String> {
    let gpu = sysinfo::discrete_gpu()?;
    (gpu.usage > gpu.budget).then(|| {
        format!(
            "显存不足：打标占用 {:.1} GB，超过系统现在给的 {:.1} GB（可能有游戏或其他程序在用显卡）",
            gpu.usage as f64 / 1e9,
            gpu.budget as f64 / 1e9
        )
    })
}

/// 推理期间在另一个线程盯着显存：超额就报告显卡不可用并立即结束子进程，不等这张图推理完。
fn watch_vram() -> impl Drop {
    watch_with(vram_exceeded, |reason| {
        kinshoko_core::tagging::abort_device_lost(reason)
    })
}

fn watch_with(
    probe: impl Fn() -> Option<String> + Send + 'static,
    report: impl Fn(&str) + Send + 'static,
) -> impl Drop {
    #[derive(Default)]
    struct State {
        stopped: Mutex<bool>,
        wake: Condvar,
    }

    struct Watch(Arc<State>);

    impl Drop for Watch {
        fn drop(&mut self) {
            *self.0.stopped.lock().unwrap_or_else(|e| e.into_inner()) = true;
            self.0.wake.notify_one();
        }
    }

    let guard = Watch(Arc::default());
    let state = guard.0.clone();
    let _ = std::thread::Builder::new()
        .name("kinshoko-vram-watch".into())
        .spawn(move || {
            let stopped = || state.stopped.lock().unwrap_or_else(|e| e.into_inner());
            while !*stopped() {
                // DXGI can finish after this inference. Serialize only the final
                // report with teardown, never wait for the driver on the caller.
                let sample = probe();
                let cancelled = stopped();
                if *cancelled {
                    break;
                }
                if let Some(reason) = sample {
                    report(&reason);
                    break;
                }
                let _ = state
                    .wake
                    .wait_timeout_while(cancelled, VRAM_POLL, |done| !*done);
            }
        });
    guard
}

/// 低于这个分数的结果不回传；最低的类别阈值是 0.15。
const REPORT_FLOOR: f32 = 0.05;

struct VocabEntry {
    name: String,
    category: u8,
}

pub struct OrtEngine {
    session: Session,
    input: Prepared,
    options: RunOptions<HasSelectedOutputs>,
    vocab: Vec<VocabEntry>,
    device: Device,
}

/// DXGI 的设备被移除、挂起、重置、驱动内部错误，以及内存不足（显存溢出时 DirectML 报告）。
fn is_device_lost(msg: &str) -> bool {
    let m = msg.to_ascii_uppercase();
    [
        "887A0005",
        "887A0006",
        "887A0007",
        "887A0020",
        "8007000E",
        "E_OUTOFMEMORY",
        "-2147024882",
    ]
    .iter()
    .any(|c| m.contains(c))
}

fn load_vocab(path: &Path) -> Result<Vec<VocabEntry>, String> {
    let mut rdr = csv::Reader::from_path(path).map_err(|e| e.to_string())?;
    let headers = rdr.headers().map_err(|e| e.to_string())?;
    let col = |name: &str| {
        headers
            .iter()
            .position(|h| h == name)
            .ok_or_else(|| format!("词表缺少 {name} 列"))
    };
    let (name_i, cat_i) = (col("name")?, col("category")?);
    rdr.records()
        .map(|r| {
            let r = r.map_err(|e| e.to_string())?;
            Ok(VocabEntry {
                name: r[name_i].to_owned(),
                category: r[cat_i]
                    .parse()
                    .map_err(|_| "词表的 category 不是数字".to_owned())?,
            })
        })
        .collect()
}

/// ONNX Runtime 的进程级环境。ort 2.0.0-rc.15 起建会话要传它，且一个进程只能建一个，所有会话共用。
fn environment() -> ort::Result<&'static Environment> {
    static ENV: OnceLock<Environment> = OnceLock::new();
    static BUILDING: Mutex<()> = Mutex::new(());
    if let Some(env) = ENV.get() {
        return Ok(env);
    }
    let _guard = BUILDING.lock().unwrap_or_else(|e| e.into_inner());
    if let Some(env) = ENV.get() {
        return Ok(env);
    }
    let env = ort::init().build()?;
    Ok(ENV.get_or_init(|| env))
}

fn build(onnx: &Path, device: Device) -> ort::Result<Session> {
    let mut b = Session::builder(environment()?)?;
    #[cfg(not(windows))]
    if device == Device::DirectMl {
        return Err(ort::Error::new("DirectML requires Windows"));
    }
    #[cfg(windows)]
    if device == Device::DirectMl {
        let mut ep = ort::ep::DirectML::default();
        if let Some(gpu) = sysinfo::discrete_gpu() {
            ep = ep.with_device_id(gpu.index as i32);
        }
        // DirectML 要求顺序执行、不用内存模式；`error_on_failure` 让静默退回 CPU 变成错误。
        b = b
            .with_parallel_execution(false)?
            .with_memory_pattern(false)?
            .with_execution_providers([ep.build().error_on_failure()])?;
    }
    b.commit_from_file(onnx)
}

impl OrtEngine {
    pub fn load(onnx: &Path, tags_csv: &Path, device: Device) -> Result<OrtEngine, EngineError> {
        let vocab = load_vocab(tags_csv).map_err(EngineError::Fatal)?;
        let session = build(onnx, device).map_err(|e| classify(device, &e, "加载模型失败"))?;
        // 只取分数输出；PixAI 的 ONNX 还有别的输出。
        let outlets = session.outputs();
        let output = outlets
            .iter()
            .find(|o| o.name() == "prediction")
            .or(outlets.first())
            .map(|o| o.name())
            .ok_or_else(|| EngineError::Fatal("模型没有输出".into()))?;
        let options = RunOptions::new()
            .map(|o| o.with_outputs(OutputSelector::no_default().with(output)))
            .map_err(|e| EngineError::Fatal(e.to_string()))?;
        Ok(OrtEngine {
            session,
            input: Prepared::default(),
            options,
            vocab,
            device,
        })
    }
}

fn classify(device: Device, e: &ort::Error, what: &str) -> EngineError {
    let msg = format!("{what}：{e}");
    if device == Device::DirectMl && is_device_lost(&msg) {
        EngineError::DeviceLost(msg)
    } else {
        EngineError::Fatal(msg)
    }
}

impl kinshoko_core::tagging::Engine for OrtEngine {
    fn tag(&mut self, image: &Path) -> Result<Vec<RawTag>, EngineError> {
        let img =
            image::open(image).map_err(|e| EngineError::BadImage(format!("无法解码：{e}")))?;
        self.input.prepare(img);
        let failed = |e| classify(self.device, &e, "推理失败");
        let watch = (self.device == Device::DirectMl).then(watch_vram);
        let input = TensorRef::from_array_view((self.input.shape, self.input.data.as_slice()))
            .map_err(failed)?;
        let outputs = self
            .session
            .run_with_options(ort::inputs![input], &self.options)
            .map_err(failed)?;
        let (_, scores) = outputs[0].try_extract_tensor::<f32>().map_err(failed)?;
        drop(watch);
        // 推理刚结束时再查一次：看守线程两次检查之间超额的也不漏掉。
        if self.device == Device::DirectMl
            && let Some(reason) = vram_exceeded()
        {
            return Err(EngineError::DeviceLost(reason));
        }
        pair(&self.vocab, scores)
    }
}

/// 把模型输出的分数按词表的行对上名称与类别，只留不低于 [`REPORT_FLOOR`] 的。
/// 分数个数与词表行数不同时报错：模型与词表不配套，对上的标签都不可信。
fn pair(vocab: &[VocabEntry], scores: &[f32]) -> Result<Vec<RawTag>, EngineError> {
    if scores.len() != vocab.len() {
        return Err(EngineError::Fatal(format!(
            "模型输出 {} 个分数，词表有 {} 行，二者不配套",
            scores.len(),
            vocab.len()
        )));
    }
    // NaN would silently drop tags and positive infinity serializes as JSON null.
    if scores.iter().any(|s| !s.is_finite()) {
        return Err(EngineError::Fatal("Non-finite model score".into()));
    }
    Ok(vocab
        .iter()
        .zip(scores.iter().copied())
        .filter(|(_, s)| *s >= REPORT_FLOOR)
        .map(|(v, score)| RawTag {
            name: v.name.clone(),
            category: v.category,
            score,
        })
        .collect())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn vocab(names: &[&str]) -> Vec<VocabEntry> {
        names
            .iter()
            .map(|n| VocabEntry {
                name: (*n).to_owned(),
                category: 0,
            })
            .collect()
    }

    #[test]
    fn late_vram_sample_cannot_abort_the_next_request() {
        use std::sync::mpsc::{self, RecvTimeoutError};

        let (entered, started) = mpsc::channel();
        let (resume, paused) = mpsc::channel();
        let (abort, reports) = mpsc::channel();
        let guard = watch_with(
            move || {
                entered.send(()).unwrap();
                paused.recv().unwrap();
                Some("stale".into())
            },
            move |_| abort.send(()).unwrap(),
        );
        let timeout = Duration::from_secs(5);
        started.recv_timeout(timeout).unwrap();
        drop(guard);
        resume.send(()).unwrap();
        assert_eq!(
            reports.recv_timeout(timeout),
            Err(RecvTimeoutError::Disconnected)
        );
    }

    #[test]
    fn invalid_scores_cannot_be_sent_as_null_or_partial_tags() {
        for score in [f32::NAN, f32::INFINITY, f32::NEG_INFINITY] {
            assert!(pair(&vocab(&["a", "b"]), &[0.9, score]).is_err());
        }
    }

    #[test]
    fn directml_allocation_failures_are_device_errors() {
        let oom = ort::Error::new("E_OUTOFMEMORY");
        assert!(matches!(
            classify(Device::Cpu, &oom, "CPU"),
            EngineError::Fatal(_)
        ));
        assert!(matches!(
            classify(Device::DirectMl, &oom, "DML"),
            EngineError::DeviceLost(_)
        ));
        assert!(is_device_lost("HRESULT: -2147024882"));
        assert!(!is_device_lost("Invalid model"));
    }

    #[test]
    fn scores_are_paired_with_the_tag_list_row_by_row() {
        let tags = pair(&vocab(&["blue_eyes", "smile", "solo"]), &[0.9, 0.01, 0.5]).unwrap();
        let names: Vec<_> = tags.iter().map(|t| (t.name.as_str(), t.score)).collect();
        assert_eq!(names, [("blue_eyes", 0.9), ("solo", 0.5)]);
    }

    /// 输出与词表行数不同说明模型与词表不配套：不能按 zip 截断后照样写入（#76 Core1）。
    #[test]
    fn an_output_whose_length_differs_from_the_tag_list_is_an_error() {
        let names = vocab(&["blue_eyes", "smile"]);
        for scores in [vec![0.9], vec![0.9, 0.8, 0.7]] {
            let n = scores.len();
            assert!(
                matches!(pair(&names, &scores), Err(EngineError::Fatal(_))),
                "{n} 个分数"
            );
        }
    }
}
