//! 整理信息摘要：恢复后核对整理结果与快照一致。

use super::*;

/// 不进整理信息核对的表：资料库身份、恢复来源、未完成导入与待清除原文件的对账记录，以及可重建的
/// 占位图与清理旧占位图文件的一次性标记（#313：恢复后打开资料库时后台补齐会改它们），以及
/// 截图收藏换位置途中的准备行（#149：只对本设备的移动日志有意义，恢复时清掉）。
const NOT_CURATION: &[&str] = &[
    "library",
    "restore_provenance",
    "import_pending",
    "collect_placement",
    "collect_relink",
    "capture_move",
    "original_removal",
    "placeholder",
    "placeholder_files_pending",
    "effective_tag_mat",
    "catalog_input_revision",
    "tag_usage",
    "provider_change",
    "image_fts_dirty",
    "image_fts",
    "image_fts_data",
    "image_fts_idx",
    "image_fts_docsize",
    "image_fts_config",
    "image_bigram_dirty",
    "image_bigram",
    "image_bigram_data",
    "image_bigram_idx",
    "image_bigram_docsize",
    "image_bigram_config",
];

/// Exclude former application settings and derived tables even for legacy manifests.
pub(super) fn content(expected: &[TableDigest]) -> Vec<TableDigest> {
    expected
        .iter()
        .filter(|d| {
            !["tag_group", "tag_group_member", "personal_approx"].contains(&d.table.as_str())
                && !NOT_CURATION.contains(&d.table.as_str())
        })
        .cloned()
        .collect()
}

impl Library {
    /// A migration can change facts (for example, v26 removes model artist guesses).
    /// Verify the old facts first. Derive the new baseline from one private migration,
    /// never from the published library or by migrating the backup in place.
    pub(crate) fn verified_restore_database(
        database: PathBuf,
        scratch: &Path,
        sha256: &str,
        expected: &mut Vec<TableDigest>,
    ) -> Result<Option<PathBuf>, Error> {
        // No legacy digests to translate: leave the original preflight order
        // (including group and dependency checks) and ordinary restore intact.
        let wanted = content(expected);
        if wanted.is_empty() || store::is_current(&store::inspect_db(&database)?)? {
            return Ok(Some(database));
        }
        std::fs::create_dir_all(scratch)?;
        let copy = scratch.join(format!("{}.sqlite", uuid::Uuid::new_v4().simple()));
        let copied = copy_hashed(&database, &copy).map_err(|error| match error {
            CopyError::Read(e) | CopyError::Write(e) => e,
        })?;
        if copied != sha256 || checked_digests(&store::inspect_db(&copy)?, &wanted)? != wanted {
            return Ok(None);
        }
        let migrated = store::open_db(&copy)?;
        *expected = checked_digests(&migrated, &wanted)?;
        // restore_at copies a standalone file, so materialize any WAL pages first.
        migrated.pragma_update(None, "journal_mode", "DELETE")?;
        Ok(Some(copy))
    }
}

fn checked_digests(conn: &Connection, expected: &[TableDigest]) -> Result<Vec<TableDigest>, Error> {
    expected
        .iter()
        .map(|t| digest(conn, &t.table, &t.columns))
        .collect()
}

/// 整理信息摘要。`like` 给出时按它的表与列（快照里的列；之后的迁移只会加列）计算，顺序一致。
pub(super) fn curation(
    conn: &Connection,
    like: Option<&[TableDigest]>,
) -> Result<Vec<TableDigest>, Error> {
    let specs: Vec<(String, Vec<String>)> = match like {
        Some(like) => like
            .iter()
            .map(|d| (d.table.clone(), d.columns.clone()))
            .collect(),
        None => {
            let mut stmt = conn.prepare(
                "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'
                 ORDER BY name",
            )?;
            let tables: Vec<String> = stmt
                .query_map([], |r| r.get(0))?
                .collect::<Result<_, _>>()?;
            let mut specs = Vec::new();
            for table in tables {
                if NOT_CURATION.contains(&table.as_str()) {
                    continue;
                }
                let columns = columns(conn, &table)?;
                specs.push((table, columns));
            }
            specs
        }
    };
    let mut out = Vec::new();
    for (table, cols) in specs {
        // 不上界面：清单里哈希的占位，只拿来与快照比对；改了会让旧快照里缺表的比对不再一致
        out.push(digest(conn, &table, &cols).unwrap_or_else(|_| TableDigest {
            table: table.clone(),
            columns: cols.clone(),
            rows: 0,
            sha256: "缺少这张表或列".into(),
        }));
    }
    Ok(out)
}

fn columns(conn: &Connection, table: &str) -> Result<Vec<String>, Error> {
    let mut stmt = conn.prepare(&format!("PRAGMA table_info({})", quote(table)))?;
    let cols = stmt
        .query_map([], |r| r.get::<_, String>(1))?
        .collect::<Result<_, _>>()?;
    Ok(cols)
}

fn quote(name: &str) -> String {
    format!("\"{}\"", name.replace('"', "\"\""))
}

fn digest(conn: &Connection, table: &str, cols: &[String]) -> Result<TableDigest, Error> {
    let list = cols.iter().map(|c| quote(c)).collect::<Vec<_>>().join(", ");
    let order = (1..=cols.len())
        .map(|i| i.to_string())
        .collect::<Vec<_>>()
        .join(", ");
    let mut stmt = conn.prepare(&format!(
        "SELECT {list} FROM {} ORDER BY {order}",
        quote(table)
    ))?;
    let mut rows = stmt.query([])?;
    let mut hasher = Sha256::new();
    let mut count = 0u64;
    while let Some(row) = rows.next()? {
        count += 1;
        for i in 0..cols.len() {
            match row.get_ref(i)? {
                ValueRef::Null => hasher.update([0u8]),
                ValueRef::Integer(v) => {
                    hasher.update([1u8]);
                    hasher.update(v.to_le_bytes());
                }
                ValueRef::Real(v) => {
                    hasher.update([2u8]);
                    hasher.update(v.to_le_bytes());
                }
                ValueRef::Text(t) => {
                    hasher.update([3u8]);
                    hasher.update((t.len() as u64).to_le_bytes());
                    hasher.update(t);
                }
                ValueRef::Blob(b) => {
                    hasher.update([4u8]);
                    hasher.update((b.len() as u64).to_le_bytes());
                    hasher.update(b);
                }
            }
        }
    }
    Ok(TableDigest {
        table: table.to_owned(),
        columns: cols.to_vec(),
        rows: count,
        sha256: hex(&hasher.finalize()),
    })
}
