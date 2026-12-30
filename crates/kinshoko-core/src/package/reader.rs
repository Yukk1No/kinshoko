//! 读单文件包：只认根清单，条目名只用来查找。

use super::{PackageError, PackageKind, ROOT_MANIFEST, RootManifest, damaged};
use std::collections::{HashMap, HashSet};
use std::fs::{self, File};
use std::io::{self, BufReader, Read, Write};
use std::path::Path;
use std::sync::{Mutex, MutexGuard};

/// 根清单的上限。
const MANIFEST_LIMIT: u64 = 16 << 20;

type Archive = zip::ZipArchive<BufReader<File>>;

/// 打开的单文件包。
pub struct PackageReader {
    archive: Mutex<Archive>,
    /// 条目名 → (序号, 目录记下的解压后字节数)。
    entries: HashMap<String, (usize, u64)>,
    manifest: RootManifest,
}

/// `path` 看起来是 Kinshoko 单文件包：是 ZIP，根清单的 `format` 对得上（版本更新的也算，打开时
/// 再说明需要更新）。读不了时为 `false`，不报错。
pub fn looks_like_package(path: &Path) -> bool {
    match PackageReader::open(path) {
        Ok(_) => true,
        Err(PackageError::NotAPackage | PackageError::Io(_)) => false,
        Err(_) => true,
    }
}

impl PackageReader {
    pub(crate) fn starts_like_zip(path: &Path) -> bool {
        let mut head = [0u8; 4];
        File::open(path)
            .and_then(|mut f| f.read_exact(&mut head))
            .is_ok_and(|()| head == *b"PK\x03\x04" || head == *b"PK\x05\x06")
    }
}

#[cfg(test)]
thread_local! {
    static INDEXES: std::cell::Cell<usize> = const { std::cell::Cell::new(0) };
}

impl PackageReader {
    #[cfg(test)]
    pub(crate) fn take_index_count() -> usize {
        INDEXES.replace(0)
    }

    /// 打开并读根清单。不是 ZIP 或没有根清单时是 [`PackageError::NotAPackage`]；格式版本更新时是
    /// [`PackageError::NeedsUpdate`]；条目名不安全、重复（含只差大小写）时是
    /// [`PackageError::Damaged`]。包类型与必需能力由调用方按类型核对。
    pub fn open(path: &Path) -> Result<PackageReader, PackageError> {
        if !path.is_file() || !Self::starts_like_zip(path) {
            return Err(PackageError::NotAPackage);
        }
        let mut archive = zip::ZipArchive::new(BufReader::new(File::open(path)?))
            .map_err(|_| PackageError::NotAPackage)?;
        let manifest_index = archive
            .index_for_name(ROOT_MANIFEST)
            .ok_or(PackageError::NotAPackage)?;
        let manifest_bytes = Exactly::read_index(&mut archive, manifest_index, MANIFEST_LIMIT)
            .map_err(|_| PackageError::NotAPackage)?;
        let manifest = RootManifest::parse(&manifest_bytes)?;

        let mut entries = HashMap::new();
        #[cfg(test)]
        INDEXES.set(INDEXES.get() + 1);
        let mut folded = HashSet::new();
        for i in 0..archive.len() {
            let entry = archive
                .by_index_raw(i)
                .map_err(|e| damaged(format!("entry #{i}: {e}")))?;
            let name = entry.name().to_string();
            if name.ends_with('/') {
                continue;
            }
            if !safe_name(&name) {
                return Err(damaged(format!("unsafe entry name: {name}")));
            }
            if !folded.insert(name.to_lowercase()) {
                return Err(damaged(format!("duplicate entry: {name}")));
            }
            entries.insert(name, (i, entry.size()));
        }
        Ok(PackageReader {
            archive: Mutex::new(archive),
            entries,
            manifest,
        })
    }

    pub fn manifest(&self) -> &RootManifest {
        &self.manifest
    }

    /// 包类型；不认识时是 [`PackageError::NeedsUpdate`]。
    pub fn kind(&self) -> Result<PackageKind, PackageError> {
        self.manifest.package_kind()
    }

    pub fn contains(&self, name: &str) -> bool {
        self.entries.contains_key(name)
    }

    /// 目录记下的解压后字节数。
    pub fn size(&self, name: &str) -> Option<u64> {
        self.entries.get(name).map(|(_, size)| *size)
    }

    /// 全部条目与目录记下的字节数。
    pub fn entry_sizes(&self) -> HashMap<String, u64> {
        self.entries
            .iter()
            .map(|(name, (_, size))| (name.clone(), *size))
            .collect()
    }

    pub fn names(&self) -> impl Iterator<Item = &str> {
        self.entries.keys().map(String::as_str)
    }

    fn lock(&self) -> MutexGuard<'_, Archive> {
        self.archive.lock().unwrap_or_else(|e| e.into_inner())
    }

    fn index(&self, name: &str) -> io::Result<usize> {
        self.entries
            .get(name)
            .map(|(i, _)| *i)
            .ok_or_else(|| io::Error::from(io::ErrorKind::NotFound))
    }

    /// 读一个条目；超过 `limit` 字节或内容与 CRC 不符时出错。
    pub fn read(&self, name: &str, limit: u64) -> io::Result<Vec<u8>> {
        let index = self.index(name)?;
        Exactly::read_index(&mut self.lock(), index, limit)
    }

    /// 把条目流式写进 `out`，正好 `size` 字节，多出来或不够时出错；返回写了多少。
    pub fn copy_into(&self, name: &str, out: &mut dyn Write, size: u64) -> io::Result<u64> {
        let index = self.index(name)?;
        let mut archive = self.lock();
        Exactly::entry(&mut archive, index, size)?.copy_into(out)
    }

    /// Check between chunks without treating cancellation as a damaged entry.
    /// The last read, including at an exact chunk boundary, still checks EOF and CRC.
    pub(crate) fn copy_checked(
        &self,
        name: &str,
        out: &mut dyn Write,
        size: u64,
        mut check: impl FnMut() -> Result<(), PackageError>,
    ) -> Result<(), PackageError> {
        let mut archive = self.lock();
        let mut entry = Exactly::entry(&mut archive, self.index(name)?, size)?;
        const CHUNK: u64 = 1 << 20;
        while io::copy(&mut entry.by_ref().take(CHUNK), out)? == CHUNK {
            check()?;
        }
        Ok(())
    }

    /// 写到调用方指定的路径，落盘失败时也移除半成品。
    pub fn copy_to(&self, name: &str, target: &Path, size: u64) -> io::Result<u64> {
        let index = self.index(name)?;
        Exactly::entry(&mut self.lock(), index, size)?.copy_to(target)
    }
}

/// 按记下的大小预留内存时最多先留这么多：大小可能是假的，真有这么多内容时照常增长。
const MAX_PREALLOC: u64 = 1 << 20;

/// 准备读入 `size` 字节的缓冲区。
pub(crate) fn buffer(size: u64) -> Vec<u8> {
    Vec::with_capacity(size.min(MAX_PREALLOC) as usize)
}

/// 正好读出记下的 `size` 字节。来源多出一字节，或提前结束，都是 [`io::ErrorKind::InvalidData`]；
/// 多出来的不再往下解压。读 ZIP 条目都经过它：清单与目录里记的大小可能与内容不符。
pub(crate) struct Exactly<R> {
    inner: R,
    left: u64,
}

impl<R: Read> Exactly<R> {
    pub(crate) fn new(inner: R, size: u64) -> Exactly<R> {
        Exactly { inner, left: size }
    }
}

impl<R: Read> Read for Exactly<R> {
    fn read(&mut self, buf: &mut [u8]) -> io::Result<usize> {
        if buf.is_empty() {
            return Ok(0);
        }
        if self.left == 0 {
            return match self.inner.read(&mut [0])? {
                0 => Ok(0),
                _ => Err(wrong_size()),
            };
        }
        let most = usize::try_from(self.left).map_or(buf.len(), |left| left.min(buf.len()));
        let n = self.inner.read(&mut buf[..most])?;
        if n == 0 {
            return Err(wrong_size());
        }
        self.left -= n as u64;
        Ok(n)
    }
}

impl<'a> Exactly<zip::read::ZipFile<'a>> {
    pub(crate) fn entry(archive: &'a mut Archive, index: usize, size: u64) -> io::Result<Self> {
        Ok(Self::new(archive.by_index(index).map_err(zip_error)?, size))
    }

    pub(crate) fn entry_size(archive: &mut Archive, index: usize) -> io::Result<u64> {
        Ok(archive.by_index_raw(index).map_err(zip_error)?.size())
    }

    pub(crate) fn read_index(
        archive: &mut Archive,
        index: usize,
        limit: u64,
    ) -> io::Result<Vec<u8>> {
        let entry = archive.by_index(index).map_err(zip_error)?;
        let size = entry.size();
        if size > limit {
            return Err(too_large());
        }
        let mut out = buffer(size);
        Exactly::new(entry, size).read_to_end(&mut out)?;
        Ok(out)
    }

    fn copy_into(mut self, out: &mut dyn Write) -> io::Result<u64> {
        io::copy(&mut self, out)
    }

    pub(crate) fn copy_to(self, target: &Path) -> io::Result<u64> {
        let mut out = File::create(target)?;
        let result = self
            .copy_into(&mut out)
            .and_then(|n| out.sync_all().map(|()| n));
        if result.is_err() {
            drop(out);
            let _ = fs::remove_file(target);
        }
        result
    }
}

// 不上界面：读取失败的诊断原文，界面使用错误代码
fn wrong_size() -> io::Error {
    io::Error::new(io::ErrorKind::InvalidData, "条目大小与记录不符")
}

// 不上界面：读取失败的诊断原文，界面使用错误代码
fn too_large() -> io::Error {
    io::Error::new(io::ErrorKind::InvalidData, "条目超出上限")
}

fn zip_error(error: zip::result::ZipError) -> io::Error {
    match error {
        zip::result::ZipError::Io(error) => error,
        error => io::Error::new(io::ErrorKind::InvalidData, error),
    }
}

/// 条目名安全：`/` 分隔的相对路径，没有空段、`.`、`..`、反斜杠、盘符或流名（`:`）、控制字符、
/// Windows 保留名，段尾不是点或空格。
pub(super) fn safe_name(name: &str) -> bool {
    !name.is_empty() && !name.starts_with('/') && name.split('/').all(safe_segment)
}

fn safe_segment(segment: &str) -> bool {
    if segment.is_empty() || segment == "." || segment == ".." {
        return false;
    }
    if segment.ends_with('.') || segment.ends_with(' ') {
        return false;
    }
    if segment
        .chars()
        .any(|c| c.is_control() || matches!(c, '\\' | ':' | '<' | '>' | '"' | '|' | '?' | '*'))
    {
        return false;
    }
    let stem = segment.split('.').next().unwrap_or("").to_ascii_uppercase();
    let reserved = matches!(stem.as_str(), "CON" | "PRN" | "AUX" | "NUL")
        || (stem.len() == 4
            && (stem.starts_with("COM") || stem.starts_with("LPT"))
            && stem.as_bytes()[3].is_ascii_digit());
    !reserved
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cancellation_stops_before_the_next_chunk_and_releases_the_reader() {
        use crate::package::PackageWriter;
        let temp = tempfile::tempdir().unwrap();
        let path = temp.path().join("chunk.ksk");
        let mut writer = PackageWriter::create(&path).unwrap();
        let data = vec![7; (1 << 20) + 1];
        writer.add_deflated("data", &data).unwrap();
        writer
            .publish(&RootManifest::new(
                PackageKind::Library,
                0,
                0,
                vec![],
                vec![],
            ))
            .unwrap();
        let reader = PackageReader::open(&path).unwrap();
        let mut out = Vec::new();
        let result = reader.copy_checked("data", &mut out, data.len() as u64, || {
            Err(PackageError::Cancelled)
        });
        assert!(matches!(result, Err(PackageError::Cancelled)));
        assert_eq!(out.len(), 1 << 20);
        assert_eq!(reader.read("data", data.len() as u64).unwrap(), data);
    }

    #[test]
    fn failed_copies_reject_short_long_and_bad_crc_and_remove_output() {
        let temp = tempfile::tempdir().unwrap();
        let path = temp.path().join("test.ksk");
        let target = temp.path().join("output");
        let mut zip = zip::ZipWriter::new(File::create(&path).unwrap());
        let opts = zip::write::SimpleFileOptions::default()
            .compression_method(zip::CompressionMethod::Stored);
        zip.start_file(ROOT_MANIFEST, opts).unwrap();
        serde_json::to_writer(
            &mut zip,
            &RootManifest::new(PackageKind::Backup, 0, 0, vec![], vec![]),
        )
        .unwrap();
        zip.start_file("data", opts).unwrap();
        zip.write_all(b"payload").unwrap();
        drop(zip.finish().unwrap());
        let reader = PackageReader::open(&path).unwrap();
        assert!(reader.read("data", 6).is_err());
        for size in [6, 8] {
            assert_eq!(
                reader.copy_to("data", &target, size).unwrap_err().kind(),
                io::ErrorKind::InvalidData
            );
            assert!(!target.exists());
        }
        drop(reader);
        let mut bytes = fs::read(&path).unwrap();
        let offset = bytes.windows(7).position(|s| s == b"payload").unwrap();
        bytes[offset] ^= 1;
        fs::write(&path, bytes).unwrap();
        let reader = PackageReader::open(&path).unwrap();
        assert!(reader.read("data", 7).is_err());
        assert!(reader.copy_to("data", &target, 7).is_err());
        assert!(!target.exists());
    }
}
