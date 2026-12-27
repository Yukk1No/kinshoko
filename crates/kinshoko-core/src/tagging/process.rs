//! 打标子进程 adapter 与子进程一侧的循环（ADR-0004）。
//!
//! 主进程以子命令启动同一个 exe（[`ProcessTagger`]），经标准输入输出逐行交换 JSON：
//! 第一行是请求（探测本机条件，或加载模型），之后每行一张图。子进程崩溃、显存溢出或卡住
//! 只影响子进程：主进程按超时结束它，报告 [`TagFailure`]，由调度决定重启。
//! 标准输出里不是协议的行（例如运行库的日志）一律忽略。
//! 接了运行日志时（[`ProcessTagger::log_to`]），子进程探测到的显存额度与它写到标准错误的行
//! （运行库的警告、崩溃信息）经脱敏记进主进程的运行日志（#219）。

use std::io::{BufRead, BufReader, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::mpsc::{Receiver, RecvTimeoutError, channel};
use std::sync::{Arc, Mutex, MutexGuard, Weak};
use std::time::Duration;

use serde::{Deserialize, Serialize};

use crate::diagnostics::{Detail, LogEvent, RunLog};

use super::port::{
    Device, DeviceInfo, PreparedModel, RawTag, SessionStopper, TagFailure, Tagger, TaggerSession,
};

/// 主进程 → 子进程的第一行。
#[derive(Debug, Serialize, Deserialize)]
#[serde(tag = "cmd", rename_all = "camelCase")]
enum Hello {
    Probe,
    Load {
        onnx: PathBuf,
        tags: PathBuf,
        device: Device,
    },
}

/// 主进程 → 子进程：打一张图。
#[derive(Debug, Serialize, Deserialize)]
struct Request {
    image: PathBuf,
}

/// 子进程 → 主进程。
#[derive(Debug, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
enum Reply {
    Probe {
        info: DeviceInfo,
    },
    Ready,
    Tags {
        tags: Vec<RawTag>,
    },
    BadImage {
        reason: String,
    },
    #[serde(rename_all = "camelCase")]
    Fatal {
        reason: String,
        device_lost: bool,
    },
}

/// 子进程里推理失败的种类。
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum EngineError {
    /// 这张图无法打标；继续处理下一张。
    BadImage(String),
    /// 显卡被重置或显存溢出；子进程随即退出。
    DeviceLost(String),
    /// 其他无法继续的错误；子进程随即退出。
    Fatal(String),
}

/// 子进程里的推理后端（应用壳用 ONNX Runtime 实现）。
pub trait Backend {
    fn probe(&mut self) -> DeviceInfo;
    fn load(
        &mut self,
        onnx: &Path,
        tags_csv: &Path,
        device: Device,
    ) -> Result<Box<dyn Engine>, EngineError>;
}

/// 加载好模型的推理引擎。
pub trait Engine {
    fn tag(&mut self, image: &Path) -> Result<Vec<RawTag>, EngineError>;
}

fn send(out: &mut impl Write, reply: &Reply) -> bool {
    serde_json::to_writer(&mut *out, reply).is_ok()
        && out.write_all(b"\n").is_ok()
        && out.flush().is_ok()
}

fn fatal(err: EngineError) -> Reply {
    match err {
        EngineError::DeviceLost(reason) => Reply::Fatal {
            reason,
            device_lost: true,
        },
        EngineError::BadImage(reason) | EngineError::Fatal(reason) => Reply::Fatal {
            reason,
            device_lost: false,
        },
    }
}

/// 在子进程里从任意线程调用：报告显卡不可用（推理进行中显存超额等，#212）并立即结束子进程，
/// 不等手上的推理。退出即归还显存；主进程按显卡问题处理，不记在这张图头上。
pub fn abort_device_lost(reason: &str) -> ! {
    let mut out = std::io::stdout().lock();
    send(
        &mut out,
        &Reply::Fatal {
            reason: reason.to_owned(),
            device_lost: true,
        },
    );
    std::process::exit(1);
}

/// 子进程的主循环：读请求、推理、写结果。标准输入关闭时正常结束；返回进程退出码。
pub fn serve(backend: &mut dyn Backend, input: impl BufRead, mut output: impl Write) -> i32 {
    let mut lines = input.lines();
    let hello = match lines.next() {
        Some(Ok(line)) => serde_json::from_str::<Hello>(&line),
        _ => return 0,
    };
    let mut engine = match hello {
        Ok(Hello::Probe) => {
            send(
                &mut output,
                &Reply::Probe {
                    info: backend.probe(),
                },
            );
            return 0;
        }
        Ok(Hello::Load { onnx, tags, device }) => match backend.load(&onnx, &tags, device) {
            Ok(engine) => engine,
            Err(e) => {
                send(&mut output, &fatal(e));
                return 1;
            }
        },
        Err(e) => {
            send(
                &mut output,
                &fatal(EngineError::Fatal(format!("无法理解的请求：{e}"))),
            );
            return 2;
        }
    };
    if !send(&mut output, &Reply::Ready) {
        return 0;
    }
    for line in lines {
        let Ok(line) = line else { return 0 };
        let Ok(request) = serde_json::from_str::<Request>(&line) else {
            continue;
        };
        let reply = match engine.tag(&request.image) {
            Ok(tags) => Reply::Tags { tags },
            Err(EngineError::BadImage(reason)) => Reply::BadImage { reason },
            Err(e) => {
                send(&mut output, &fatal(e));
                return 1;
            }
        };
        if !send(&mut output, &reply) {
            return 0;
        }
    }
    0
}

/// 以子命令启动打标子进程的 adapter。
#[derive(Debug, Clone)]
pub struct ProcessTagger {
    exe: PathBuf,
    args: Vec<String>,
    envs: Vec<(String, String)>,
    /// 等待加载模型的上限（DirectML 首次编译图较慢）。
    pub load_timeout: Duration,
    /// 单张图的上限；超过时结束子进程（显存超额时 Windows 换页，一张要一分钟）。
    pub image_timeout: Duration,
    log: Option<RunLog>,
    scheduler: Option<Arc<Mutex<ProcessSlot>>>,
}

/// 调度线程串行探测、加载和推理，同一时刻最多有一个子进程。
#[derive(Debug, Default)]
struct ProcessSlot {
    closed: bool,
    child: Weak<Mutex<Child>>,
}

/// 每个子进程最多记这么多行标准错误，运行库刷屏时不挤掉别的日志。
const STDERR_LINES: usize = 200;

impl ProcessTagger {
    /// `exe args…` 启动子进程，例如当前 exe 加子命令 `tagger`。
    pub fn new(exe: PathBuf, args: Vec<String>) -> ProcessTagger {
        ProcessTagger {
            exe,
            args,
            envs: Vec::new(),
            load_timeout: Duration::from_secs(300),
            image_timeout: Duration::from_secs(90),
            log: None,
            scheduler: None,
        }
    }

    /// 把显存额度与子进程的标准错误记进运行日志。
    pub fn log_to(mut self, log: RunLog) -> ProcessTagger {
        self.log = Some(log);
        self
    }

    pub fn env(mut self, key: &str, value: &str) -> ProcessTagger {
        self.envs.push((key.to_owned(), value.to_owned()));
        self
    }

    /// 给单个调度线程独占使用。退出与创建共用一把锁，不能在最后一次回收后又启动子进程。
    pub(super) fn for_scheduler(mut self) -> Arc<Self> {
        self.scheduler = Some(Arc::default());
        Arc::new(self)
    }

    fn slot(&self) -> Option<MutexGuard<'_, ProcessSlot>> {
        self.scheduler
            .as_ref()
            .map(|s| s.lock().unwrap_or_else(|e| e.into_inner()))
    }

    pub(super) fn shutdown(&self) {
        let child = self.slot().and_then(|mut slot| {
            slot.closed = true;
            slot.child.upgrade()
        });
        if let Some(child) = child {
            kill(&child);
        }
    }

    pub(super) fn reopen(&self) {
        if let Some(mut slot) = self.slot() {
            slot.closed = false;
        }
    }

    fn spawn(&self, hello: &Hello) -> Result<Running, String> {
        let mut cmd = Command::new(&self.exe);
        cmd.args(&self.args)
            .envs(self.envs.iter().map(|(k, v)| (k, v)))
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(if self.log.is_some() {
                Stdio::piped()
            } else {
                Stdio::null()
            });
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            // CREATE_NO_WINDOW：发布版是窗口程序，子进程不要弹出控制台。
            // BELOW_NORMAL_PRIORITY_CLASS：CPU 档推理占满所有核，画师同时用的绘画软件要先拿到 CPU（#212）；
            // 显卡档的子进程本来就几乎不占 CPU，同样处理。
            cmd.creation_flags(0x0800_0000 | 0x0000_4000);
        }
        let slot = self.slot();
        if slot.as_ref().is_some_and(|s| s.closed) {
            return Err("tagger stopped".into());
        }
        let mut child = cmd
            .spawn()
            .map_err(|e| format!("无法启动打标子进程：{e}"))?;
        let stdout = child.stdout.take().expect("已设为管道");
        let stdin = child.stdin.take().expect("已设为管道");
        let stderr = child.stderr.take();
        let (tx, rx) = channel();
        // 先交给 Running 托管，读线程创建失败也能回收。
        let mut running = Running {
            child: Arc::new(Mutex::new(child)),
            stdin,
            replies: rx,
        };
        if let Some(mut slot) = slot {
            slot.child = Arc::downgrade(&running.child);
        }
        if let (Some(stderr), Some(log)) = (stderr, self.log.clone()) {
            std::thread::Builder::new()
                .name("kinshoko-tagger-stderr".into())
                .spawn(move || {
                    // 记满以后继续读完，免得子进程写满管道卡住。
                    let lines = BufReader::new(stderr).lines().map_while(Result::ok);
                    for line in lines.filter(|l| !l.trim().is_empty()).take(STDERR_LINES) {
                        log.record(LogEvent::TaggerOutput {
                            detail: Detail::new(line),
                        });
                    }
                })
                .map_err(|e| e.to_string())?;
        }
        std::thread::Builder::new()
            .name("kinshoko-tagger-reader".into())
            .spawn(move || {
                for line in BufReader::new(stdout).lines() {
                    let Ok(line) = line else { break };
                    if let Ok(reply) = serde_json::from_str::<Reply>(&line)
                        && tx.send(reply).is_err()
                    {
                        break;
                    }
                }
            })
            .map_err(|e| e.to_string())?;
        running
            .write(hello)
            .map_err(|e| format!("无法与打标子进程通信：{e}"))?;
        Ok(running)
    }
}

struct Running {
    /// 别的线程（暂停打标）也要能结束它。
    child: Arc<Mutex<Child>>,
    stdin: ChildStdin,
    replies: Receiver<Reply>,
}

impl Running {
    fn write(&mut self, msg: &impl Serialize) -> std::io::Result<()> {
        serde_json::to_writer(&mut self.stdin, msg)?;
        self.stdin.write_all(b"\n")?;
        self.stdin.flush()
    }

    fn recv(&mut self, timeout: Duration) -> Result<Reply, TagFailure> {
        match self.replies.recv_timeout(timeout) {
            Ok(Reply::Fatal {
                reason,
                device_lost: true,
            }) => Err(TagFailure::DeviceLost(reason)),
            Ok(Reply::Fatal { reason, .. }) => Err(TagFailure::Crashed(reason)),
            Ok(reply) => Ok(reply),
            Err(RecvTimeoutError::Timeout) => {
                self.kill();
                Err(TagFailure::Crashed(format!(
                    "超过 {} 秒没有响应，已结束",
                    timeout.as_secs()
                )))
            }
            Err(RecvTimeoutError::Disconnected) => {
                // 关了标准输出的进程仍可能挂起，不能持锁等它自行退出。
                self.kill();
                let status = lock_child(&self.child).wait().map(|s| s.to_string());
                Err(TagFailure::Crashed(format!(
                    "子进程已退出（{}）",
                    status.unwrap_or_else(|e| e.to_string())
                )))
            }
        }
    }

    fn kill(&mut self) {
        kill(&self.child);
    }
}

fn lock_child(child: &Mutex<Child>) -> MutexGuard<'_, Child> {
    child.lock().unwrap_or_else(|e| e.into_inner())
}

fn kill(child: &Mutex<Child>) {
    let mut child = lock_child(child);
    let _ = child.kill();
    let _ = child.wait();
}

impl Drop for Running {
    fn drop(&mut self) {
        // 结束子进程即归还显存；不等它自己收尾。
        self.kill();
    }
}

impl Tagger for ProcessTagger {
    fn probe(&self) -> DeviceInfo {
        let info = self.spawn(&Hello::Probe).ok().and_then(|mut running| {
            match running.recv(Duration::from_secs(30)) {
                Ok(Reply::Probe { info }) => Some(info),
                _ => None,
            }
        });
        if let (Some(log), Some(gpu)) = (&self.log, info.as_ref().and_then(|i| i.gpu.as_ref())) {
            log.record(LogEvent::VramBudget {
                gpu: Detail::new(&gpu.name),
                budget_mb: gpu.vram_budget / (1024 * 1024),
            });
        }
        // 探测失败时不知道有没有独显：按没有独显、内存不限处理，至少能走 CPU 档。
        info.unwrap_or(DeviceInfo {
            gpu: None,
            available_ram: u64::MAX,
        })
    }

    fn start(
        &self,
        model: &PreparedModel,
        device: Device,
        on_stopper: &dyn Fn(SessionStopper),
    ) -> Result<Box<dyn TaggerSession>, TagFailure> {
        let mut running = self
            .spawn(&Hello::Load {
                onnx: model.onnx.clone(),
                tags: model.tags_csv.clone(),
                device,
            })
            .map_err(TagFailure::Crashed)?;
        // 等 Ready 之前交出开关：结束子进程后读线程断开，recv 立即返回并回收子进程。
        let child = running.child.clone();
        on_stopper(Arc::new(move || kill(&child)));
        match running.recv(self.load_timeout)? {
            Reply::Ready => Ok(Box::new(ProcessSession {
                running,
                image_timeout: self.image_timeout,
            })),
            other => Err(TagFailure::Crashed(format!("意外的回复：{other:?}"))),
        }
    }
}

struct ProcessSession {
    running: Running,
    image_timeout: Duration,
}

impl TaggerSession for ProcessSession {
    fn tag(&mut self, image: &Path) -> Result<Vec<RawTag>, TagFailure> {
        self.running
            .write(&Request {
                image: image.to_path_buf(),
            })
            .map_err(|e| TagFailure::Crashed(format!("无法与打标子进程通信：{e}")))?;
        match self.running.recv(self.image_timeout)? {
            Reply::Tags { tags } => Ok(tags),
            Reply::BadImage { reason } => Err(TagFailure::BadImage(reason)),
            other => Err(TagFailure::Crashed(format!("意外的回复：{other:?}"))),
        }
    }
}
