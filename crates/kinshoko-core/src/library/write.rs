use std::sync::{Arc, Mutex};

use super::{Error, Inner};

impl Inner {
    /// 在写线程上跑一个短事务；提交后才推送“列表过期”。效果经 [`Inner::commit`] 推送。
    pub(crate) fn write<T: Send + 'static>(
        &self,
        f: impl FnOnce(&rusqlite::Transaction) -> Result<T, Error> + Send + 'static,
    ) -> Result<T, Error> {
        self.commit(move |tx, effects| {
            effects.list_stale();
            f(tx)
        })
    }

    /// 与 [`Inner::write`] 相同，但从核对到提交一直持有 `lock`：拿这把锁核对后再登记的一方
    /// （例如导入登记保存文件夹）要么在这次写入之前，要么只看得到已提交的结果，不会夹在中间。
    pub(crate) fn write_holding<T: Send + 'static, G: Send + 'static>(
        &self,
        lock: Arc<Mutex<G>>,
        f: impl FnOnce(&rusqlite::Transaction, &mut G) -> Result<T, Error> + Send + 'static,
    ) -> Result<T, Error> {
        self.commit_holding(lock, move |tx, held, effects| {
            effects.list_stale();
            f(tx, held)
        })
    }
}

pub(super) fn batches(ids: &[String]) -> Result<Vec<String>, Error> {
    ids.chunks(256)
        .map(|chunk| Ok(serde_json::to_string(chunk).map_err(std::io::Error::other)?))
        .collect()
}

pub(super) fn require_images(
    conn: &rusqlite::Connection,
    batches: &[String],
    lens: &str,
    trash_only: bool,
) -> Result<(), Error> {
    let mut check = conn.prepare_cached(&format!(
        "SELECT image.id IS NULL FROM json_each(?1) wanted
         LEFT JOIN image ON image.id = wanted.value AND ({lens})
         WHERE image.id IS NULL OR (?2 AND image.deleted_at IS NULL)
         ORDER BY wanted.key LIMIT 1"
    ))?;
    for batch in batches {
        if let Some(row) = check.query(rusqlite::params![batch, trash_only])?.next()? {
            return Err(if row.get(0)? {
                Error::UnknownImage
            } else {
                Error::NotInTrash
            });
        }
    }
    Ok(())
}

pub(super) fn unique(ids: &[String]) -> Vec<String> {
    let mut seen = std::collections::HashSet::new();
    ids.iter().filter(|id| seen.insert(*id)).cloned().collect()
}
