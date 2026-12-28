//! 下载模型文件：断点续传，出错时给出原因（[`DownloadError`]）。

use std::fs;
use std::io::{Read, Write};
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};

use super::*;

const CONNECT_TIMEOUT: Duration = Duration::from_secs(5);
const READ_TIMEOUT: Duration = Duration::from_secs(2);
const IDLE_TIMEOUT: Duration = Duration::from_secs(30);

/// 下载失败的原因。不写下载地址：仓库名与文件名带精度字样，画师用不上（#143）。
fn download_error(error: ureq::Error) -> DownloadError {
    match error {
        ureq::Error::Status(status, _) => DownloadError::Refused(status),
        ureq::Error::Transport(transport) => DownloadError::Failed(match transport.message() {
            Some(message) => format!("{} ({message})", transport.kind()),
            None => transport.kind().to_string(),
        }),
    }
}

/// 把 `url` 下载到 `dest`：先写 `.part`，有旧的 `.part` 时用 `Range` 续传，完整后改名。
pub(super) fn download(
    url: &str,
    dest: &Path,
    expected_size: Option<u64>,
    progress: &mut dyn FnMut(PrepareStage),
    cancel: &AtomicBool,
) -> Result<(), DownloadError> {
    let check_cancel = || {
        if cancel.load(Ordering::Relaxed) {
            Err(DownloadError::Stopped)
        } else {
            Ok(())
        }
    };
    check_cancel()?;
    let part = dest.with_extension("part");
    let mut have = file_len(&part).unwrap_or(0);
    if let Some(size) = expected_size {
        if have == size {
            // 上次下完但没来得及改名；随后的哈希校验兜底。
            return Ok(fs::rename(&part, dest)?);
        }
        if have > size {
            let _ = fs::remove_file(&part);
            have = 0;
        }
    }
    let agent = ureq::builder()
        .timeout_connect(CONNECT_TIMEOUT)
        .timeout_write(CONNECT_TIMEOUT)
        .timeout_read(READ_TIMEOUT)
        .build();
    let mut req = agent.get(url).set("User-Agent", "kinshoko");
    if have > 0 {
        req = req.set("Range", &format!("bytes={have}-"));
    }
    let response = req.call();
    check_cancel()?;
    let resp = response.map_err(download_error)?;
    // A framed decoder may have consumed part of a chunk header before a timeout.
    let retry_reads =
        resp.header("Transfer-Encoding").is_none() && resp.header("Content-Encoding").is_none();
    let resumed = resp.status() == 206;
    let total = expected_size.or_else(|| {
        resp.header("Content-Length")
            .and_then(|v| v.parse::<u64>().ok())
            .map(|n| if resumed { n + have } else { n })
    });
    let mut file = fs::OpenOptions::new()
        .create(true)
        .write(true)
        .append(resumed)
        .truncate(!resumed)
        .open(&part)?;
    let mut done = if resumed { have } else { 0 };
    let mut reader = resp.into_reader();
    let mut buf = vec![0u8; 1 << 16];
    let mut last_report = 0u64;
    progress(PrepareStage::Downloading {
        downloaded: done,
        total: total.unwrap_or(0),
    });
    let mut last_data = Instant::now();
    loop {
        check_cancel()?;
        let read = reader.read(&mut buf);
        check_cancel()?;
        let n = match read {
            Ok(0) => break,
            Ok(n) => n,
            Err(e)
                if retry_reads
                    && matches!(
                        e.kind(),
                        std::io::ErrorKind::TimedOut | std::io::ErrorKind::WouldBlock
                    )
                    && last_data.elapsed() < IDLE_TIMEOUT =>
            {
                continue;
            }
            Err(e) => return Err(DownloadError::Interrupted(e)),
        };
        last_data = Instant::now();
        file.write_all(&buf[..n])?;
        done += n as u64;
        if done - last_report >= 1 << 20 || Some(done) == total {
            last_report = done;
            progress(PrepareStage::Downloading {
                downloaded: done,
                total: total.unwrap_or(0),
            });
        }
    }
    file.flush()?;
    drop(file);
    check_cancel()?;
    if let Some(total) = total
        && done != total
    {
        return Err(DownloadError::Incomplete { done, total });
    }
    Ok(fs::rename(&part, dest)?)
}
