//! 导出：预览、内容快照组装与写包。

use super::*;
use crate::library::{Error, Library, now_ms, package};
use crate::package::{PackageWriter, RootManifest, Section, VolumeLimits};
use crate::tag_catalog::{CatalogGroupDefinition, CatalogInspection};
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::fs::File;
use std::path::Path;

struct Row {
    id: String,
    sha256: String,
    size: u64,
    rel_path: String,
}

fn live_rows(conn: &rusqlite::Connection) -> Result<Vec<Row>, Error> {
    let mut stmt = conn.prepare_cached(
        "SELECT id, sha256, size, rel_path FROM image WHERE deleted_at IS NULL ORDER BY seq",
    )?;
    let rows = stmt
        .query_map([], |row| {
            Ok(Row {
                id: row.get(0)?,
                sha256: row.get(1)?,
                size: row.get::<_, i64>(2)?.max(0) as u64,
                rel_path: row.get(3)?,
            })
        })?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(rows)
}

type FolderMembers = (Vec<ShareFolder>, HashMap<String, Vec<String>>);

fn folders_and_members(conn: &rusqlite::Connection) -> Result<FolderMembers, Error> {
    let mut stmt = conn.prepare_cached(
        "SELECT id, name, parent_id, ord FROM folder ORDER BY parent_id, ord, created_at, id",
    )?;
    let folders = stmt
        .query_map([], |row| {
            Ok(ShareFolder {
                id: row.get(0)?,
                name: row.get(1)?,
                parent_id: row.get(2)?,
                ord: row.get(3)?,
            })
        })?
        .collect::<Result<Vec<_>, _>>()?;
    let mut stmt = conn.prepare_cached(
        "SELECT m.folder_id, m.image_id FROM folder_member m JOIN image ON image.id = m.image_id
         WHERE image.deleted_at IS NULL ORDER BY m.folder_id, m.added_at, m.image_id",
    )?;
    let mut members: HashMap<String, Vec<String>> = HashMap::new();
    let rows = stmt.query_map([], |row| {
        Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
    })?;
    for row in rows {
        let (folder, image) = row?;
        members.entry(image).or_default().push(folder);
    }
    Ok((folders, members))
}

fn shareable_link(link: &str) -> bool {
    let link = link.trim_start_matches(|c: char| c.is_whitespace() || c.is_control());
    !link.starts_with(['/', '\\'])
        && !link
            .get(..5)
            .is_some_and(|scheme| scheme.eq_ignore_ascii_case("file:"))
        && !matches!(link.as_bytes(), [drive,b':',..] if drive.is_ascii_alphabetic())
}

fn content(
    library: &Library,
    options: ShareExportOptions,
    catalog: Option<&CatalogInspection>,
    groups: &[CatalogGroupDefinition],
    progress: &mut dyn FnMut(ShareProgress) -> Result<(), PackageError>,
) -> Result<(ShareContent, Vec<Row>), SharePackageError> {
    let mut conn = library.inner.readers.get();
    // 元数据分几条查询读：放进同一个读事务，WAL 下就是一个一致快照，
    // 不然并发的导入写入会让文件夹与归属关系对不上。
    let tx = conn.transaction().map_err(Error::from)?;
    progress(ShareProgress {
        done_bytes: 0,
        total_bytes: 0,
        done_files: 0,
        total_files: 0,
    })?;
    let rows = live_rows(&tx)?;
    if rows
        .iter()
        .any(|row| !crate::library::backup::safe_key(&row.rel_path))
    {
        return Err(damaged("invalid original path"));
    }
    let (folders, mut members) = folders_and_members(&tx)?;
    let library_id = library.info().id.clone();
    let mut images = Vec::with_capacity(rows.len());
    let start = ShareProgress {
        done_bytes: 0,
        total_bytes: rows.iter().map(|r| r.size).sum(),
        done_files: 0,
        total_files: rows.len() as u64,
    };
    let mut resolve = catalog.map(|c| c.content_resolver(&library_id));
    let mut batch = package::SnapshotBatch::default();
    for chunk in rows.chunks(128) {
        progress(start)?;
        let snapshots = batch.load(
            &tx,
            &library_id,
            chunk.iter().map(|r| r.id.as_str()),
            &mut |tag| {
                if let Some(resolve) = &mut resolve {
                    resolve(tag).map_err(Error::tag_definitions)?;
                }
                Ok(())
            },
        )?;
        for (row, mut snapshot) in chunk.iter().zip(snapshots) {
            if !options.include_notes {
                snapshot.note = None;
            }
            if options.include_source_links {
                snapshot.source_links.retain(|link| shareable_link(link));
            } else {
                snapshot.source_links.clear();
            }
            images.push(ShareImage {
                id: row.id.clone(),
                file: entry_name(row),
                size: row.size,
                folders: members.remove(&row.id).unwrap_or_default(),
                snapshot,
            });
        }
    }
    progress(start)?;
    let smart_folders = smart_folders::export(
        &tx,
        &library_id,
        options,
        catalog,
        groups,
        &images,
        &folders,
    )?;
    progress(start)?;
    Ok((
        ShareContent {
            content_version: CONTENT_VERSION,
            library_id,
            library_name: library.info().name.clone(),
            exported_at: now_ms(),
            images,
            folders,
            smart_folders,
        },
        rows,
    ))
}

fn entry_name(row: &Row) -> String {
    let ext = Path::new(&row.rel_path)
        .extension()
        .and_then(|ext| ext.to_str())
        .filter(|ext| !ext.is_empty())
        .unwrap_or("bin")
        .to_ascii_lowercase();
    format!("{ORIGINALS}{}.{ext}", row.sha256)
}

impl Library {
    /// 分享导出前的预览：总张数与体积，以及哪些智能文件夹要带上备注或来源链接才能带上。
    /// 安全模式不影响结果，预览不含图片。
    pub fn share_export_preview(&self) -> Result<SharePackagePreview, Error> {
        let mut conn = self.inner.readers.get();
        let tx = conn.transaction()?;
        let (image_count, total_bytes): (i64, i64) = tx.query_row(
            "SELECT count(*), coalesce(sum(max(size, 0)), 0) FROM image WHERE deleted_at IS NULL",
            [],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )?;
        Ok(SharePackagePreview {
            package_id: None,
            library_name: self.info().name.clone(),
            image_count: image_count as u64,
            total_bytes: total_bytes as u64,
            skipped_sections: Vec::new(),
            smart_folder_needs: smart_folders::preview(&tx)?,
        })
    }

    /// 导出整份资料库为分享包。`progress` 在块边界和发布前回报；它返回错误（如取消）时停止，
    /// 未发布的临时文件由容器删除。
    // 不上界面：detail 只进日志，界面按错误代码说明
    pub fn export_share_package(
        &self,
        out: &Path,
        options: ShareExportOptions,
        catalog: Option<&CatalogInspection>,
        groups: &[CatalogGroupDefinition],
        volume: VolumeLimits,
        progress: &mut dyn FnMut(ShareProgress) -> Result<(), PackageError>,
    ) -> Result<(), SharePackageError> {
        let (mut content, rows) = content(self, options, catalog, groups, progress)?;
        let total_bytes: u64 = rows.iter().map(|row| row.size).sum();
        let total_files = rows.len() as u64;
        // 清单序列化不依赖写原图的结果，先序列化并核对上限：超大清单在写原图之前拒绝。
        content.exported_at = now_ms();
        let bytes = serde_json::to_vec(&content).map_err(|e| damaged(e.to_string()))?;
        if bytes.len() as u64 > CONTENT_LIMIT {
            return Err(SharePackageError::ContentTooLarge);
        }
        // ZIP 本地头与中央目录另占少量字节；清单按未压缩大小计入（压缩只会更小），
        // 再按条目数留出上限的保守估计做预检。
        let estimated = total_bytes
            .saturating_add(bytes.len() as u64)
            .saturating_add(64 << 10)
            .saturating_add(total_files.saturating_mul(1024));
        volume.check(estimated, 0)?;
        let exported_at = content.exported_at;
        let has_smart_folders = content.smart_folders.is_some();
        drop(content);
        let mut done_bytes = 0u64;
        progress(ShareProgress {
            done_bytes,
            total_bytes,
            done_files: 0,
            total_files,
        })?;
        let mut writer = PackageWriter::create(out)?;
        for (index, row) in rows.iter().enumerate() {
            let done_files = index as u64;
            let path = self.inner.root.join(&row.rel_path);
            let mut file = File::open(&path)?;
            let sha = writer.add_stored(&entry_name(row), &mut file, row.size, &mut |n| {
                done_bytes = done_bytes.saturating_add(n);
                progress(ShareProgress {
                    done_bytes,
                    total_bytes,
                    done_files,
                    total_files,
                })
            })?;
            if sha != row.sha256 {
                return Err(SharePackageError::OriginalChanged { path });
            }
            progress(ShareProgress {
                done_bytes,
                total_bytes,
                done_files: done_files + 1,
                total_files,
            })?;
        }
        writer.add_deflated(CONTENT, &bytes)?;
        let mut sections = vec![
            Section {
                name: "content".into(),
                required: true,
                entry: CONTENT.into(),
                size: Some(bytes.len() as u64),
                sha256: Some(crate::package::sha256_hex(&Sha256::digest(&bytes))),
            },
            Section {
                name: "originals".into(),
                required: true,
                entry: ORIGINALS.into(),
                size: None,
                sha256: None,
            },
        ];
        if has_smart_folders {
            // 数据在内容清单里；这一段只让不认识它的版本在预览里列出跳过项。
            sections.push(Section {
                name: smart_folders::SECTION.into(),
                required: false,
                entry: CONTENT.into(),
                size: None,
                sha256: None,
            });
        }
        let root = RootManifest::new(
            PackageKind::Library,
            exported_at,
            jiff::ZonedDateTime::now().offset().seconds() / 60,
            Vec::new(),
            sections,
        );
        // Check for cancellation after content compression and again after ZIP verification.
        let finished = ShareProgress {
            done_bytes,
            total_bytes,
            done_files: total_files,
            total_files,
        };
        progress(finished)?;
        writer.publish_with_final_check(&root, || progress(finished))?;
        Ok(())
    }
}
