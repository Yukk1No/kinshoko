//! 读出的目录与按目录显示的词表留在内存里（#147 S25）：内容没变时不再整份读库、重新拼。
//!
//! 内容版本由两部分组成：别的连接提交过就变的 `PRAGMA data_version`，与本连接改过的行数
//! （`total_changes`，扣掉与目录内容无关的同步记录）。任何写入都让版本前进，
//! 所以不必在每个写入口逐个作废缓存。

use std::cell::RefCell;
use std::collections::HashMap;
use std::sync::Arc;

use super::*;

/// 目录内容的版本。先取版本再读内容：版本只会比内容旧，最多多读一次，不会把旧内容当新的。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct Stamp {
    data: i64,
    own: u64,
}

#[derive(Default)]
pub(super) struct Cache {
    /// 本连接写下的、与目录内容无关的行数（同步记录），从 `total_changes` 里扣掉。
    ignored: u64,
    inspection: Option<(Stamp, Arc<CatalogInspection>)>,
    /// 每个资料库上次按目录显示的词表；目录版本与输入的词表快照都相同时直接复用。
    views: HashMap<String, View>,
}

struct View {
    stamp: Stamp,
    /// 资料库给的词表快照。快照不可变，持有它就保证同一地址仍是同一份内容。
    input: Arc<Vocabulary>,
    output: Arc<Vocabulary>,
}

pub(super) type SharedCache = RefCell<Cache>;

// 目录句柄要能交给别的线程（放在锁里共用）；缓存不能让它失去 Send。
const fn assert_send<T: Send>() {}
const _: () = assert_send::<TagCatalog>();

impl TagCatalog {
    fn stamp(&self) -> Result<Stamp, CatalogError> {
        let data = self
            .conn
            .prepare_cached("PRAGMA main.data_version")?
            .query_row([], |row| row.get(0))?;
        let own = self
            .conn
            .total_changes()
            .wrapping_sub(self.cache.borrow().ignored);
        Ok(Stamp { data, own })
    }

    /// 写一条与目录内容无关的记录：它改动的行不算目录内容的变化。
    pub(super) fn write_unrelated<T>(
        &mut self,
        write: impl FnOnce(&Connection) -> rusqlite::Result<T>,
    ) -> Result<T, CatalogError> {
        let before = self.conn.total_changes();
        let result = write(&self.conn);
        let rows = self.conn.total_changes().wrapping_sub(before);
        let cache = self.cache.get_mut();
        cache.ignored = cache.ignored.wrapping_add(rows);
        Ok(result?)
    }

    fn current(&self) -> Result<(Stamp, Arc<CatalogInspection>), CatalogError> {
        let stamp = self.stamp()?;
        if let Some((at, value)) = &self.cache.borrow().inspection
            && *at == stamp
        {
            return Ok((stamp, value.clone()));
        }
        // 版本与内容取自同一个读事务，读到的是一致的快照。调用方已开着事务时（如设置快照）就用它的。
        let tx = if self.conn.is_autocommit() {
            Some(self.conn.unchecked_transaction()?)
        } else {
            None
        };
        let stamp = self.stamp()?;
        let value = Arc::new(load(&self.conn)?);
        drop(tx);
        self.cache.borrow_mut().inspection = Some((stamp, value.clone()));
        Ok((stamp, value))
    }

    /// 当前目录的共享快照；内容没变时不读数据库。
    pub(super) fn shared_inspection(&self) -> Result<Arc<CatalogInspection>, CatalogError> {
        Ok(self.current()?.1)
    }

    /// 按目录显示资料库的词表 `input`；目录与 `input` 都没变时复用上次的结果。
    pub(super) fn search_view(
        &self,
        library_id: &str,
        input: Arc<Vocabulary>,
    ) -> Result<Arc<Vocabulary>, CatalogError> {
        let (stamp, inspection) = self.current()?;
        if let Some(view) = self.cache.borrow().views.get(library_id)
            && view.stamp == stamp
            && Arc::ptr_eq(&view.input, &input)
        {
            return Ok(view.output.clone());
        }
        let output = Arc::new(inspection.search_vocabulary(library_id, &input));
        self.cache.borrow_mut().views.insert(
            library_id.to_owned(),
            View {
                stamp,
                input,
                output: output.clone(),
            },
        );
        Ok(output)
    }
}

/// 从数据库整份读出目录。
fn load(conn: &Connection) -> Result<CatalogInspection, CatalogError> {
    let revision = conn.query_row("SELECT value FROM catalog_revision", [], |row| row.get(0))?;
    let mut stmt = conn.prepare("SELECT definition FROM catalog_tag ORDER BY id")?;
    let mut tags: Vec<CatalogTag> = stmt
        .query_map([], |row| row.get::<_, String>(0))?
        .map(|row| Ok(serde_json::from_str(&row?)?))
        .collect::<Result<Vec<_>, CatalogError>>()?;
    names::resolve_all(conn, &mut tags)?;
    let mut stmt = conn.prepare("SELECT m.library_id,m.local_tag_id,m.catalog_id,m.legacy,m.basis,m.name_provenance,coalesce(s.names,'[]') FROM library_tag_mapping m LEFT JOIN library_tag_source_name s ON s.library_id=m.library_id AND s.local_tag_id=m.local_tag_id ORDER BY m.library_id,m.local_tag_id")?;
    let rows = stmt.query_map([], |row| {
        Ok((
            row.get::<_, String>(0)?,
            row.get::<_, String>(1)?,
            row.get::<_, String>(2)?,
            row.get::<_, String>(3)?,
            row.get::<_, String>(4)?,
            row.get::<_, String>(5)?,
            row.get::<_, String>(6)?,
        ))
    })?;
    let mappings = rows
        .map(|row| {
            let (library_id, local_tag_id, catalog_id, legacy, basis, provenance, sources) = row?;
            Ok(LibraryTagMapping {
                library_id,
                local_tag_id,
                catalog_id,
                legacy: serde_json::from_str(&legacy)?,
                basis: serde_json::from_str(&basis)?,
                name_provenance: if provenance == "catalog" {
                    TagNameProvenance::Catalog
                } else {
                    TagNameProvenance::Pending
                },
                source_names: serde_json::from_str(&sources)?,
            })
        })
        .collect::<Result<Vec<_>, CatalogError>>()?;
    Ok(CatalogInspection {
        revision,
        tags,
        mappings,
    })
}
