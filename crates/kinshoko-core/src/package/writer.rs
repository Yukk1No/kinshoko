//! 写单文件包：同卷临时文件 → 逐条目写入 → 写根清单 → 重新打开核对 → 改名发布。

use super::cleanup::remove_temporary;
use super::{PackageError, ROOT_MANIFEST, RootManifest, damaged, sha256_hex};
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::fs::{self, File};
use std::io::{BufWriter, Read, Write};
use std::path::{Path, PathBuf};
use zip::write::SimpleFileOptions;
use zip::{CompressionMethod, ZipWriter};

/// 一次读写的块大小；取消在块边界响应。
const CHUNK: usize = 1 << 20;

/// 写出进度：已写入与预计的总字节数。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct WriteProgress {
    pub done_bytes: u64,
    pub total_bytes: u64,
}

/// 目标卷的限制，由应用壳查询后传入；查不到的项为 `None`，按实际写入错误处理。
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct VolumeLimits {
    /// 剩余空间。
    pub free_bytes: Option<u64>,
    /// 单个文件的上限（FAT32 为 [`super::FAT32_MAX_FILE`]）。
    pub max_file_size: Option<u64>,
}

impl VolumeLimits {
    /// 开始写之前核对：包约 `package_bytes` 字节，另需 `scratch_bytes` 字节的同卷临时空间。
    pub fn check(&self, package_bytes: u64, scratch_bytes: u64) -> Result<(), PackageError> {
        if let Some(limit) = self.max_file_size
            && package_bytes > limit
        {
            return Err(PackageError::TooLargeForVolume {
                size: package_bytes,
                limit,
            });
        }
        if let Some(free) = self.free_bytes {
            let needed = package_bytes.saturating_add(scratch_bytes);
            if needed > free {
                return Err(PackageError::NoSpace { needed, free });
            }
        }
        Ok(())
    }
}

/// 写到一半的单文件包。没有 [`PackageWriter::publish`] 就丢弃时删掉临时文件，目标位置不动。
pub struct PackageWriter {
    zip: Option<ZipWriter<BufWriter<File>>>,
    temp: PathBuf,
    target: PathBuf,
    published: bool,
    /// 已写的条目与字节数，发布前与重新打开的目录逐项核对。
    written: HashMap<String, u64>,
    force_zip64: bool,
}

impl PackageWriter {
    /// 准备写到 `target`：在同一文件夹里建临时文件（不带包扩展名，别人看不成包）。临时文件名不带
    /// 目标的名字，目标名再长也不会因临时名超出文件名长度上限而写不了。
    pub fn create(target: &Path) -> Result<PackageWriter, PackageError> {
        let dir = target
            .parent()
            .filter(|p| !p.as_os_str().is_empty())
            .unwrap_or_else(|| Path::new("."));
        let temp = dir.join(format!(
            ".kinshoko-{}.partial",
            uuid::Uuid::new_v4().simple()
        ));
        let file = File::create_new(&temp).map_err(PackageError::Write)?;
        Ok(PackageWriter {
            zip: Some(ZipWriter::new(BufWriter::with_capacity(CHUNK, file))),
            temp,
            target: target.to_path_buf(),
            published: false,
            written: HashMap::new(),
            force_zip64: false,
        })
    }

    /// 每个条目都带 ZIP64 字段（测试用：小夹具也走大文件的路径）。
    #[doc(hidden)]
    pub fn force_zip64(&mut self) {
        self.force_zip64 = true;
    }

    /// 临时文件的位置。
    pub fn temp_path(&self) -> &Path {
        &self.temp
    }

    fn zip(&mut self) -> &mut ZipWriter<BufWriter<File>> {
        self.zip.as_mut().expect("发布前一直有写入器")
    }

    fn start(
        &mut self,
        name: &str,
        method: CompressionMethod,
        size: u64,
    ) -> Result<(), PackageError> {
        if self.written.contains_key(name) || name == ROOT_MANIFEST {
            return Err(damaged(format!("duplicate entry: {name}")));
        }
        let options = SimpleFileOptions::default()
            .compression_method(method)
            .large_file(self.force_zip64 || size >= u32::MAX as u64)
            .unix_permissions(0o644);
        self.zip().start_file(name, options).map_err(write_error)?;
        Ok(())
    }

    /// 按 Deflate 写一个小条目（清单、文本索引）。
    pub fn add_deflated(&mut self, name: &str, bytes: &[u8]) -> Result<(), PackageError> {
        self.start(name, CompressionMethod::Deflated, bytes.len() as u64)?;
        self.zip().write_all(bytes).map_err(PackageError::Write)?;
        self.written.insert(name.into(), bytes.len() as u64);
        Ok(())
    }

    /// 按 Store 把 `source` 的 `size` 字节逐字节写进条目 `name`，返回写入内容的 SHA-256。
    /// 每写一块调用一次 `tick(本块字节数)`，它返回错误（如取消）时停下。来源字节数与 `size`
    /// 不符时出错。
    pub fn add_stored(
        &mut self,
        name: &str,
        source: &mut dyn Read,
        size: u64,
        tick: &mut dyn FnMut(u64) -> Result<(), PackageError>,
    ) -> Result<String, PackageError> {
        self.start(name, CompressionMethod::Stored, size)?;
        let mut hasher = Sha256::new();
        let mut buf = vec![0u8; CHUNK];
        let mut done = 0u64;
        let mut limited = source.take(size + 1);
        loop {
            let n = match limited.read(&mut buf) {
                Ok(0) => break,
                Ok(n) => n,
                Err(e) if e.kind() == std::io::ErrorKind::Interrupted => continue,
                Err(e) => return Err(PackageError::Io(e)),
            };
            done += n as u64;
            if done > size {
                return Err(damaged(format!("{name}: larger than recorded")));
            }
            hasher.update(&buf[..n]);
            self.zip()
                .write_all(&buf[..n])
                .map_err(PackageError::Write)?;
            tick(n as u64)?;
        }
        if done != size {
            return Err(damaged(format!("{name}: smaller than recorded")));
        }
        self.written.insert(name.into(), size);
        Ok(sha256_hex(&hasher.finalize()))
    }

    /// 写根清单、收尾、落盘，重新打开核对每个条目都在且大小相符，再改名为 `target`（替换同名
    /// 文件）。核对或改名失败时临时文件删掉，目标位置不动。
    pub fn publish(self, manifest: &RootManifest) -> Result<PathBuf, PackageError> {
        self.publish_with_final_check(manifest, || Ok(()))
    }

    /// Run the caller's last check after verifying the archive, before replacing the destination.
    pub(crate) fn publish_with_final_check(
        mut self,
        manifest: &RootManifest,
        check: impl FnOnce() -> Result<(), PackageError>,
    ) -> Result<PathBuf, PackageError> {
        let bytes = serde_json::to_vec_pretty(manifest).map_err(|e| damaged(e.to_string()))?;
        let options = SimpleFileOptions::default()
            .compression_method(CompressionMethod::Deflated)
            .large_file(self.force_zip64)
            .unix_permissions(0o644);
        let zip = self.zip.take().expect("发布前一直有写入器");
        let mut zip = zip;
        zip.start_file(ROOT_MANIFEST, options)
            .map_err(write_error)?;
        zip.write_all(&bytes).map_err(PackageError::Write)?;
        let file = zip
            .finish()
            .map_err(write_error)?
            .into_inner()
            .map_err(|e| PackageError::Write(e.into_error()))?;
        file.sync_all().map_err(PackageError::Write)?;
        drop(file);
        self.verify(manifest)?;
        check()?;
        fs::rename(&self.temp, &self.target).map_err(PackageError::Write)?;
        self.published = true;
        Ok(self.target.clone())
    }

    /// 重新打开临时文件：根清单读得回，目录里的条目与写下的一一对应、大小相同。
    fn verify(&self, manifest: &RootManifest) -> Result<(), PackageError> {
        let reader = super::PackageReader::open(&self.temp)?;
        if reader.manifest() != manifest {
            return Err(damaged("manifest.json differs after writing"));
        }
        let mut entries = reader.entry_sizes();
        entries.remove(ROOT_MANIFEST);
        if entries != self.written {
            return Err(damaged(
                "central directory differs from the written entries",
            ));
        }
        Ok(())
    }
}

impl Drop for PackageWriter {
    fn drop(&mut self) {
        drop(self.zip.take());
        if !self.published {
            remove_temporary("Package temporary file cleanup failed", || {
                fs::remove_file(&self.temp)
            });
        }
    }
}

fn write_error(error: zip::result::ZipError) -> PackageError {
    match error {
        zip::result::ZipError::Io(e) => PackageError::Write(e),
        e => PackageError::Write(std::io::Error::other(e)),
    }
}
