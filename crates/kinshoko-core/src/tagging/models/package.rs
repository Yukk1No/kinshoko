//! 从文件导入模型包（没有网络时）。

use std::fs;
use std::io::Read;
use std::path::Path;

use super::*;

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
        let tags_csv = {
            let entry = zip.by_index(tags_index).map_err(unreadable)?;
            if entry.size() > TAGS_LIMIT {
                return Err(unreadable(std::io::Error::new(
                    std::io::ErrorKind::InvalidData,
                    "selected_tags.csv exceeds size limit",
                )));
            }
            let mut buf = Vec::with_capacity(entry.size().min(MAX_PREALLOC) as usize);
            entry
                .take(TAGS_LIMIT.saturating_add(1))
                .read_to_end(&mut buf)
                .map_err(unreadable)?;
            if buf.len() as u64 > TAGS_LIMIT {
                return Err(unreadable(std::io::Error::new(
                    std::io::ErrorKind::InvalidData,
                    "selected_tags.csv exceeds size limit",
                )));
            }
            buf
        };
        check_tags_csv(&tags_csv)?;
        let candidates: Vec<&ModelSpec> = models.iter().filter(|s| s.size == size).collect();
        if candidates.is_empty() {
            return Err(ImportError::Unsupported { file: onnx_name });
        }
        let max_model_size = candidates.iter().map(|s| s.size).max().unwrap_or(0);

        // 先解压到模型目录里的临时文件，边写边算哈希；认出是哪个模型后再改名就位。
        fs::create_dir_all(&self.dir).map_err(ImportError::DirFailed)?;
        let tmp = self
            .dir
            .join(format!(".import-{}.part", uuid::Uuid::new_v4()));
        let extracted = zip
            .by_index(onnx_index)
            .map_err(unreadable)
            .and_then(|mut entry| {
                let mut out = fs::File::create(&tmp)?;
                copy_hashing_bounded(&mut entry, &mut out, max_model_size)
                    .map_err(ImportError::UnpackFailed)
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
        if sha256_bytes(&tags_csv) != spec.tags_sha256 {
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
/// 词表文件的最大解压字节数（PixAI 词表约 0.8 MiB）。
const TAGS_LIMIT: u64 = 16 << 20;
/// 预分配缓冲区上限，避免伪造的 ZIP 条目头触发过大分配。
const MAX_PREALLOC: u64 = 1 << 20;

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
