//! 参考组包（#68）用到的资料库接口。
//!
//! - 导出：[`ReferenceLens::snapshot`] 给出所用参考图在导出时的整理信息快照（标签、备注、来源链接、
//!   内容分级），不论是否被封印。快照只是导出时的样子，不反向更新来源库。
//! - 导入：[`Library::import_from_package`](super::Library::import_from_package) 让包里的原图走
//!   普通导入的写入顺序（完整解码 → 同库暂存校验 → pending → 发布 → 短事务提交），同库已有字节
//!   相同的原图只合并来源。快照按 `package:<包 id>:<来源库 id>:<来源图 id>` 来源分层写入：只替换这一层，不碰人工标签决定、
//!   本库备注与人工分级；同一个包重复导入不重复建图。包本身记在 `package_import`。

use rusqlite::{Connection, Transaction, params};
use serde::{Deserialize, Serialize};
use ts_rs::TS;

use super::Error;
use super::lens::ReferenceLens;
use super::rating::ContentRating;
use super::tags::{self, FactSource, LocalizedName, TagNamespace};

/// 参考组包里一张参考图在导出时的整理信息快照。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct ImageSnapshot {
    /// 原文件的 SHA-256（小写十六进制）。导入时逐字节核对。
    pub sha256: String,
    pub original_name: String,
    pub width: u32,
    pub height: u32,
    /// 收集时间（Unix 毫秒）。
    #[ts(type = "number")]
    pub collected_at: i64,
    /// 有效标签。
    pub tags: Vec<SnapshotTag>,
    /// 画师当时看到的备注（本库备注，没写时是来源备注）；没有备注时为空。
    pub note: Option<String>,
    pub source_links: Vec<String>,
    /// 有效内容分级；带着它，导入后被封印的图在安全模式下立即遮蔽，不等重新打标。
    pub rating: Option<ContentRating>,
}

/// 快照标签：新版按稳定定义对应，旧版保留名称与外部对应的兼容解释。默认名称不包含程序偏好。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct SnapshotTag {
    /// Present in modern content packages. Legacy packages continue through their compatibility resolver.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub definition: Option<crate::portable_tags::PortableTagDefinition>,
    /// Only a source correspondence, never the identity on the destination library.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub local_tag_id: Option<String>,
    pub namespace: TagNamespace,
    pub names: Vec<LocalizedName>,
    pub external: Vec<String>,
}

/// 一次参考组包导入的来历（`imported_from_package`）。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PackageOrigin {
    pub package_id: String,
    /// 包内快照的来源身份；不同库的同字节原图仍有各自的整理信息。
    pub source_library_id: String,
    pub source_image_id: String,
    /// 导出它的参考组。
    pub group_id: String,
    pub group_name: String,
    pub exported_at: i64,
    /// 导入时包文件的位置。
    pub location: String,
}

impl ReferenceLens {
    /// 参考图此刻的整理信息快照（参考组包导出用），不论是否被封印；回收站里的图也能取得。
    pub fn snapshot(&self, image_id: &str) -> Result<ImageSnapshot, Error> {
        snapshot(&self.inner.readers.get(), image_id)
    }
}

// The aggregates use indexed lookups and preserve the single-image ordering.
// Only tag IDs cross the image query. Definitions are fetched once per export.
pub(super) const IMAGE_SQL: &str = "
 SELECT i.sha256,i.original_name,i.width,i.height,coalesce(i.collected_at,i.imported_at),
        nullif(coalesce(i.note_manual, (
          SELECT group_concat(note, char(10)||char(10) ORDER BY recorded_at,source,location)
          FROM image_source WHERE image_id=i.id AND note<>'')), ''),
        (SELECT json_group_array(DISTINCT url ORDER BY url) FROM image_source
         WHERE image_id=i.id AND url<>''),
        i.effective_rank,
        (SELECT json_group_array(tag_id ORDER BY tag_id) FROM effective_tag_mat WHERE image_id=i.id)
 FROM json_each(?1) ids JOIN image i ON i.id=ids.value ORDER BY ids.key";

pub(super) const TAG_SQL: &str = "
 SELECT t.id,t.namespace,d.definition,
        (SELECT json_group_array(json_object('lang',lang,'name',name) ORDER BY lang)
         FROM tag_name WHERE tag_id=t.id),
        (SELECT json_group_array(name ORDER BY name) FROM tag_external WHERE tag_id=t.id),
        (SELECT json_group_array(json_object('name',name,'lang',lang) ORDER BY name)
         FROM tag_alias WHERE tag_id=t.id),
        (SELECT json_group_array(json_object('lang',lang,'name',name) ORDER BY rowid)
         FROM tag_source_name WHERE tag_id=t.id)
 FROM json_each(?1) ids JOIN tag t ON t.id=ids.value
 LEFT JOIN tag_definition_dependency d ON d.local_tag_id=t.id";

fn json_column<T: serde::de::DeserializeOwned>(
    row: &rusqlite::Row<'_>,
    col: usize,
) -> Result<T, Error> {
    serde_json::from_str(&row.get::<_, String>(col)?).map_err(Error::tag_definitions)
}

fn read_tag(row: &rusqlite::Row<'_>, library_id: &str) -> Result<SnapshotTag, Error> {
    let id: String = row.get(0)?;
    let namespace = TagNamespace::parse(&row.get::<_, String>(1)?)?;
    let definition: crate::portable_tags::PortableTagDefinition =
        if let Some(raw) = row.get::<_, Option<String>>(2)? {
            serde_json::from_str(&raw).map_err(Error::tag_definitions)?
        } else {
            let external: Vec<String> = json_column(row, 4)?;
            crate::portable_tags::PortableTagDefinition {
                id: format!("legacy-{library_id}-{id}"),
                namespace,
                default_names: json_column(row, 3)?,
                aliases: json_column(row, 5)?,
                external: external
                    .into_iter()
                    .map(|name| crate::tag_catalog::ExternalTagIdentity {
                        vocabulary: "danbooru".into(),
                        name,
                    })
                    .collect(),
            }
        };
    Ok(SnapshotTag {
        namespace,
        names: if definition.default_names.is_empty() {
            json_column(row, 6)?
        } else {
            definition.default_names.clone()
        },
        external: definition
            .external
            .iter()
            .filter(|e| e.vocabulary == "danbooru")
            .map(|e| e.name.clone())
            .collect(),
        definition: Some(definition),
        local_tag_id: Some(id),
    })
}

#[derive(Default)]
pub(super) struct SnapshotBatch {
    tags: std::collections::HashMap<String, SnapshotTag>,
}

impl SnapshotBatch {
    pub(super) fn load<'a>(
        &mut self,
        conn: &Connection,
        library_id: &str,
        ids: impl Iterator<Item = &'a str>,
        resolve: &mut impl FnMut(&mut SnapshotTag) -> Result<(), Error>,
    ) -> Result<Vec<ImageSnapshot>, Error> {
        let ids = ids.collect::<Vec<_>>();
        let mut stmt = conn.prepare_cached(IMAGE_SQL)?;
        let mut rows =
            stmt.query([serde_json::to_string(&ids).map_err(Error::tag_definitions)?])?;
        let mut images = Vec::with_capacity(ids.len());
        let mut missing = std::collections::BTreeSet::new();
        while let Some(row) = rows.next()? {
            let tags: Vec<String> = json_column(row, 8)?;
            missing.extend(
                tags.iter()
                    .filter(|id| !self.tags.contains_key(*id))
                    .cloned(),
            );
            images.push((
                ImageSnapshot {
                    sha256: row.get(0)?,
                    original_name: row.get(1)?,
                    width: row.get(2)?,
                    height: row.get(3)?,
                    collected_at: row.get(4)?,
                    note: row.get(5)?,
                    source_links: json_column(row, 6)?,
                    rating: row
                        .get::<_, Option<i64>>(7)?
                        .and_then(ContentRating::from_rank),
                    tags: Vec::new(),
                },
                tags,
            ));
        }
        if images.len() != ids.len() {
            return Err(Error::UnknownImage);
        }
        if !missing.is_empty() {
            let mut stmt = conn.prepare_cached(TAG_SQL)?;
            let mut rows =
                stmt.query([serde_json::to_string(&missing).map_err(Error::tag_definitions)?])?;
            while let Some(row) = rows.next()? {
                let mut tag = read_tag(row, library_id)?;
                resolve(&mut tag)?;
                self.tags.insert(row.get(0)?, tag);
            }
        }
        images
            .into_iter()
            .map(|(mut image, ids)| {
                image.tags = ids
                    .into_iter()
                    .map(|id| {
                        self.tags.get(&id).cloned().ok_or_else(|| {
                            Error::tag_definitions(crate::tag_catalog::CatalogError::UnknownTag)
                        })
                    })
                    .collect::<Result<_, _>>()?;
                Ok(image)
            })
            .collect()
    }
}

pub(super) fn snapshot(conn: &Connection, image_id: &str) -> Result<ImageSnapshot, Error> {
    let library_id: String = conn.query_row("SELECT id FROM library", [], |r| r.get(0))?;
    SnapshotBatch::default()
        .load(
            conn,
            &library_id,
            std::iter::once(image_id),
            &mut |_| Ok(()),
        )?
        .pop()
        .ok_or(Error::UnknownImage)
}

/// 包里一张图的来源层：随原图的提交事务写入。
pub(super) struct PackageFacts {
    pub(super) origin: PackageOrigin,
    pub(super) snapshot: ImageSnapshot,
}

/// 写入（或刷新）这张图的 `package:<包 id>:<来源库 id>:<来源图 id>` 来源层，仍处在原图的提交事务中；返回新的词表修订号。
pub(super) fn commit(
    tx: &Transaction,
    translations: &tags::TranslationIndex,
    facts: &PackageFacts,
    image_id: &str,
    now: i64,
) -> Result<i64, Error> {
    let (origin, snapshot) = (&facts.origin, &facts.snapshot);
    let source = FactSource::package_image(
        &origin.package_id,
        &origin.source_library_id,
        &origin.source_image_id,
    );
    tx.execute(
        "DELETE FROM image_source WHERE image_id = ?1 AND source = ?2",
        params![image_id, source.as_str()],
    )?;
    tx.execute(
        "INSERT INTO image_source (image_id, source, location, recorded_at, note)
         VALUES (?1, ?2, ?3, ?4, ?5)",
        params![
            image_id,
            source.as_str(),
            origin.location,
            now,
            snapshot.note
        ],
    )?;
    for (n, url) in snapshot.source_links.iter().enumerate() {
        tx.execute(
            "INSERT OR IGNORE INTO image_source (image_id, source, location, recorded_at, url)
             VALUES (?1, ?2, ?3, ?4, ?5)",
            params![
                image_id,
                source.as_str(),
                format!("{}#link{}", origin.location, n + 1),
                now,
                url
            ],
        )?;
    }
    tags::replace_snapshot_tags(tx, translations, &source, image_id, &snapshot.tags)?;
    tx.execute(
        "DELETE FROM rating_fact WHERE image_id = ?1 AND source = ?2",
        params![image_id, source.as_str()],
    )?;
    if let Some(rating) = snapshot.rating {
        tx.execute(
            "INSERT INTO rating_fact (image_id, source, rating, score) VALUES (?1, ?2, ?3, NULL)",
            params![image_id, source.as_str(), rating.as_str()],
        )?;
    }
    tx.execute(
        "INSERT INTO package_import (package_id, group_id, group_name, exported_at, location,
                                     imported_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6)
         ON CONFLICT (package_id) DO UPDATE SET location = excluded.location,
                                                imported_at = excluded.imported_at",
        params![
            origin.package_id,
            origin.group_id,
            origin.group_name,
            origin.exported_at,
            origin.location,
            now
        ],
    )?;
    tags::bump_revision(tx)
}
