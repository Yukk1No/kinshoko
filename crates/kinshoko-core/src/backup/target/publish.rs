//! 把暂存好的目录挪到正式位置。

use std::{io, path::Path, thread, time::Duration};

/// 刚写完的文件在 Windows 上可能还被杀毒或索引短暂打开，这时改名所在目录会得到“拒绝访问”（os error 5）
/// 或“文件正被使用”（os error 32）。稍等后重试几次（共约 3 秒）；别的错误与最后一次的错误照常返回。
pub(super) fn publish_dir(stage: &Path, target: &Path) -> io::Result<()> {
    let mut wait = Duration::from_millis(50);
    for _ in 0..6 {
        match std::fs::rename(stage, target) {
            Err(e) if held_open(&e) => {
                thread::sleep(wait);
                wait *= 2;
            }
            done => return done,
        }
    }
    std::fs::rename(stage, target)
}

fn held_open(e: &io::Error) -> bool {
    e.kind() == io::ErrorKind::PermissionDenied || e.raw_os_error() == Some(32)
}
