//! 从文件导入模型包（没有网络时）。

use std::fs;
use std::io::{self, Read};
use std::path::Path;

use super::*;
use crate::package::{Exactly, buffer};

impl ModelStore {
    /// 从文件导入模型包（没有网络时）：zip 里有一个模型文件（`.onnx`，名字不限、可在子文件夹里）
    /// 和词表 `selected_tags.csv`。按大小与 SHA-256 认出是 `models` 中的哪一个，校验通过才装进
    /// 模型目录（随后在本机改写为分块注意力）；校验不过时什么也不留下。返回装好的模型。
    pub fn import_package(
        &self,
        package: &Path,
        models: &[ModelSpec],
    ) -> Result<ModelSpec, ImportError> {
        let file = fs::File::open(package).map_err(ImportError::Unopenable)?;
        let mut zip = zip::ZipArchive::new(file).map_err(ImportError::NotZip)?;
        let (mut onnx, mut tags) = (None, None);
        for i in 0..zip.len() {
            let entry = zip.by_index(i).map_err(unreadable)?;
            if entry.is_dir() {
                continue;
            }
            let name = entry.name().rsplit(['/', '\\']).next().unwrap_or("");
            if name.to_ascii_lowercase().ends_with(".onnx") {
                if onnx.is_some() {
                    return Err(ImportError::ManyModels);
                }
                onnx = Some((i, name.to_owned(), entry.size()));
            } else if name == TAGS_FILE {
                tags = Some(i);
            }
        }
        let (onnx_index, onnx_name, size) = onnx.ok_or(ImportError::NoModel)?;
        let tags_index = tags.ok_or(ImportError::NoTags { file: TAGS_FILE })?;
        let candidates: Vec<&ModelSpec> = models.iter().filter(|s| s.size == size).collect();
        if candidates.is_empty() {
            return Err(ImportError::Unsupported { file: onnx_name });
        }
        let (tags_sha, tags_csv) = read_tags(&mut zip, tags_index, &candidates)?;

        // 先解压到模型目录里的临时文件，边写边算哈希；认出是哪个模型后再改名就位。
        fs::create_dir_all(&self.dir).map_err(ImportError::DirFailed)?;
        let tmp = self
            .dir
            .join(format!(".import-{}.part", uuid::Uuid::new_v4()));
        let extracted = zip
            .by_index(onnx_index)
            .map_err(unreadable)
            .and_then(|entry| {
                let mut out = fs::File::create(&tmp)?;
                copy_hashing(&mut Exactly::new(entry, size), &mut out).map_err(|e| match e.kind() {
                    // 解压出来与目录记下的大小或 CRC 不符。
                    io::ErrorKind::InvalidData => ImportError::Damaged {
                        file: onnx_name.clone(),
                    },
                    _ => ImportError::UnpackFailed(e),
                })
            });
        let spec = match extracted {
            Ok(sha) => candidates.into_iter().find(|s| s.sha256 == sha),
            Err(e) => {
                let _ = fs::remove_file(&tmp);
                return Err(e);
            }
        };
        let Some(spec) = spec else {
            let _ = fs::remove_file(&tmp);
            return Err(ImportError::Damaged { file: onnx_name });
        };
        if tags_sha != spec.tags_sha256 {
            let _ = fs::remove_file(&tmp);
            return Err(ImportError::TagsMismatch {
                file: TAGS_FILE,
                model: spec.label.clone(),
            });
        }
        let p = self.paths(spec);
        let installed = (|| {
            fs::create_dir_all(&p.dir)?;
            let _ = fs::remove_file(&p.marker);
            let _ = fs::remove_file(p.onnx.with_extension("part"));
            fs::rename(&tmp, &p.onnx)?;
            fs::write(&p.tags, &tags_csv)?;
            fs::write(&p.marker, &spec.sha256)
        })();
        if let Err(e) = installed {
            let _ = fs::remove_file(&tmp);
            return Err(ImportError::InstallFailed(e));
        }
        chunk(spec, &p, &mut |_| {})?;
        self.ready(spec)
            .map(|_| spec.clone())
            .ok_or_else(|| ImportError::Incomplete {
                model: spec.label.clone(),
            })
    }
}

const TAGS_FILE: &str = "selected_tags.csv";
/// 认不出的词表只看开头这么多，用来说明是格式不对还是与模型不配套。
const TAGS_SAMPLE: u64 = 1 << 20;

/// 包里词表的 SHA-256 与内容。先边解压边算哈希，是 `candidates` 之一的固定词表才整份读进内存；
/// 其他词表装不了，只核对开头的格式，返回的内容不完整。
fn read_tags(
    zip: &mut zip::ZipArchive<fs::File>,
    index: usize,
    candidates: &[&ModelSpec],
) -> Result<(String, Vec<u8>), ImportError> {
    let entry = zip.by_index(index).map_err(unreadable)?;
    let size = entry.size();
    let sha = copy_hashing(&mut Exactly::new(entry, size), &mut io::sink()).map_err(|e| match e
        .kind()
    {
        // 解压出来与目录记下的大小或 CRC 不符。
        io::ErrorKind::InvalidData => ImportError::TagsInvalid { file: TAGS_FILE },
        _ => unreadable(e),
    })?;
    let known = candidates.iter().any(|s| s.tags_sha256 == sha);
    let wanted = if known { size } else { TAGS_SAMPLE };
    let mut bytes = buffer(size);
    zip.by_index(index)
        .map_err(unreadable)?
        .take(wanted)
        .read_to_end(&mut bytes)
        .map_err(unreadable)?;
    if (bytes.len() as u64) < size {
        // 最后一行可能只读到一半。
        let whole = bytes
            .iter()
            .rposition(|b| *b == b'\n')
            .map_or(0, |at| at + 1);
        bytes.truncate(whole);
    }
    check_tags_csv(&bytes)?;
    Ok((sha, bytes))
}

/// 读包里的条目失败：zip 的错误或读文件的错误。
fn unreadable(e: impl std::error::Error + Send + Sync + 'static) -> ImportError {
    ImportError::Unreadable(Box::new(e))
}

/// 词表要有 `name` 与 `category` 两列、至少一行，类别是数字（与打标子进程读词表的规则一致）。
fn check_tags_csv(bytes: &[u8]) -> Result<(), ImportError> {
    let bad = || ImportError::TagsInvalid { file: TAGS_FILE };
    let mut reader = csv::Reader::from_reader(bytes);
    let header = reader.headers().map_err(|_| bad())?.clone();
    let column = |name: &str| header.iter().position(|h| h.trim() == name);
    let (Some(name), Some(category)) = (column("name"), column("category")) else {
        return Err(bad());
    };
    let mut rows = 0;
    for record in reader.records() {
        let record = record.map_err(|_| bad())?;
        let ok = record.get(name).is_some_and(|n| !n.is_empty())
            && record
                .get(category)
                .is_some_and(|c| c.trim().parse::<u8>().is_ok());
        if !ok {
            return Err(bad());
        }
        rows += 1;
    }
    if rows == 0 {
        return Err(bad());
    }
    Ok(())
}
