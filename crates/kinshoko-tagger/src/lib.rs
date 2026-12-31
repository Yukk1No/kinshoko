//! 打标子进程（ADR-0004）：应用 exe 以子命令 [`SUBCOMMAND`] 启动自己，进入 [`run_worker`]。
//!
//! 经标准输入输出与主进程交换 JSON（协议在 `kinshoko_core::tagging::serve`）。推理用 ONNX Runtime：
//! 有独显时走 DirectML，没有时走 CPU。显存溢出或驱动崩溃只结束这个子进程，钉图和主窗口不受影响。
//! 预处理按 PixAI v1.0（内置模型都是它的不同精度）。

mod engine;
mod preprocess;
mod sysinfo;

use std::io::BufWriter;
use std::path::Path;

use kinshoko_core::tagging::{Backend, Device, DeviceInfo, Engine, EngineError, GpuInfo};

/// 打标子进程的子命令。
pub const SUBCOMMAND: &str = "tagger";

struct OrtBackend;

impl Backend for OrtBackend {
    fn probe(&mut self) -> DeviceInfo {
        DeviceInfo {
            gpu: sysinfo::discrete_gpu().map(|g| GpuInfo {
                name: g.name,
                vram_budget: g.budget,
            }),
            available_ram: sysinfo::available_ram(),
        }
    }

    fn load(
        &mut self,
        onnx: &Path,
        tags_csv: &Path,
        device: Device,
    ) -> Result<Box<dyn Engine>, EngineError> {
        Ok(Box::new(engine::OrtEngine::load(onnx, tags_csv, device)?))
    }
}

/// 子进程入口；返回进程退出码。
pub fn run_worker() -> i32 {
    serve_worker(std::io::stdin().lock(), std::io::stdout())
}

fn serve_worker(input: impl std::io::BufRead, output: impl std::io::Write) -> i32 {
    // Leave stdout unlocked for the VRAM watchdog. serve flushes every reply,
    // so any remaining bytes belong to a failed frame. Never retry them on drop.
    let mut out = BufWriter::new(output);
    let code = kinshoko_core::tagging::serve(&mut OrtBackend, input, &mut out);
    let _ = out.into_parts();
    code
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{self, BufReader, Write};

    #[test]
    fn fragmented_probe_flushes_one_reply_and_truncation_never_probes() {
        for (input, status, kind) in [
            ("{\"cmd\":\"probe\"}\n", 0, "probe"),
            ("{\"cmd\":\"pro", 2, "fatal"),
        ] {
            let mut bytes = Vec::new();
            let code = serve_worker(BufReader::with_capacity(1, input.as_bytes()), &mut bytes);
            assert_eq!(code, status);
            let reply = std::str::from_utf8(&bytes).unwrap();
            assert!(reply.ends_with('\n'));
            assert_eq!(reply.lines().count(), 1);
            assert!(reply.contains(&format!("\"kind\":\"{kind}\"")));
        }
    }

    #[test]
    fn broken_pipe_during_reply_stops_writing() {
        #[derive(Default)]
        struct Pipe(usize);

        impl Write for Pipe {
            fn write(&mut self, _: &[u8]) -> io::Result<usize> {
                self.0 += 1;
                match self.0 {
                    1 => Ok(1),
                    2 => Err(io::ErrorKind::BrokenPipe.into()),
                    _ => panic!("retried a broken pipe"),
                }
            }

            fn flush(&mut self) -> io::Result<()> {
                Ok(())
            }
        }

        let mut pipe = Pipe::default();
        serve_worker(&b"{\"cmd\":\"probe\"}\n"[..], &mut pipe);
        assert_eq!(pipe.0, 2);
    }
}
