//! 导入的提交：pending、发布原文件与写库事务。
use super::*;
use crate::session::{PublicationGate, PublicationGuard};

mod record;
use record::write_record;
#[cfg(test)]
mod tests;

/// 一个导入批次在写库连接上轮流用到的缓存语句（本文件、Eagle、包与订阅的来源层）可能超过
/// rusqlite 默认的 16 条；超过时最近最少用的轮流被挤掉，每条记录都要重新解析。
const WRITER_STATEMENT_CACHE: usize = 64;

/// 记忆只挡住没有本库副本的内容；明确允许后，已有活图和回收站仍正常刷新来源信息。
pub(super) enum ContentState {
    Stored,
    Deleted,
    Missing,
}

pub(super) fn content_state(conn: &rusqlite::Connection, sha: &str) -> Result<ContentState, Error> {
    Ok(conn
        .prepare_cached(
            "SELECT EXISTS (SELECT 1 FROM image WHERE sha256 = ?1),
                    EXISTS (SELECT 1 FROM eagle_deleted_content WHERE sha256 = ?1)",
        )?
        .query_row([sha], |row| {
            Ok(if row.get::<_, bool>(0)? {
                ContentState::Stored
            } else if row.get::<_, bool>(1)? {
                ContentState::Deleted
            } else {
                ContentState::Missing
            })
        })?)
}

/// 逐条隔离用的保存点语句（`SAVEPOINT` / `ROLLBACK TO` / `RELEASE`），也走语句缓存。
fn savepoint(tx: &rusqlite::Connection, sql: &str) -> rusqlite::Result<()> {
    tx.prepare_cached(sql)?.execute([]).map(drop)
}

pub(super) fn already_stored(inner: &Inner, sha: &str) -> bool {
    let conn = inner.readers.get();
    conn.prepare_cached("SELECT 1 FROM image WHERE sha256 = ?1")
        .and_then(|mut stmt| stmt.query_row([sha], |_| Ok(())).optional())
        .ok()
        .flatten()
        .is_some()
}

pub(super) struct Record {
    pub(super) id: String,
    pub(super) sha: String,
    pub(super) size: i64,
    pub(super) format: &'static str,
    pub(super) rel_path: String,
    pub(super) width: u32,
    pub(super) height: u32,
    pub(super) orientation: u8,
    pub(super) colour: ColourDescription,
    pub(super) original_name: String,
    pub(super) location: String,
    pub(super) eagle: Option<eagle::Item>,
    pub(super) package: Option<package::PackageFacts>,
    pub(super) subscription: Option<SubscriptionPage>,
    pub(super) options: ImportOptions,
    pub(super) destination: SaveDestination,
    pub(super) task_created_images: Arc<Mutex<HashSet<String>>>,
    /// 任务的取消标记：等发布锁时据此放弃。
    pub(super) cancel: Option<Arc<AtomicBool>>,
    pub(super) placement: Option<Arc<CollectPlacement>>,
    /// 保存位置下面的哪一层（见 [`Subfolders`]）；直接放在保存位置时为空。
    pub(super) subfolder: Vec<String>,
    pub(super) subfolders: Arc<Subfolders>,
}

fn publication_gate(inner: &Inner) -> PublicationGate {
    inner
        .package_publication_gate
        .read()
        .unwrap_or_else(|e| e.into_inner())
        .clone()
}

impl Record {
    // Use the same rule before staging and under the final write transaction.
    pub(super) fn respects_deletion(&self) -> bool {
        self.options.recovery_retry == Some(true)
            || (self.eagle.is_some()
                && self.options.eagle_deleted_content == EagleDeletedContentChoice::SkipDeleted)
    }

    fn cancelled(&self) -> bool {
        self.cancel
            .as_ref()
            .is_some_and(|c| c.load(Ordering::SeqCst))
    }

    fn lock_publication<'a>(&self, gate: &'a PublicationGate) -> Option<PublicationGuard<'a>> {
        // Enter before queuing a writer job to preserve the app's gate -> writer ordering.
        // Unregister holds the gate while cancelling and settling import tasks.
        match &self.cancel {
            Some(cancel) => gate.lock_unless_cancelled(cancel),
            None => Some(gate.lock()),
        }
    }
}

struct BatchItem {
    index: usize,
    record: Record,
    pending: Option<Pending>,
    source: Option<MergeSource>,
    derivatives: Derivatives,
    registered: bool,
    result: Option<(ImportOutcome, Option<i64>)>,
}

impl BatchItem {
    fn restage(&mut self, inner: &Inner) {
        let source = self.source.take().expect("merge source");
        match source.restage(inner, &self.record) {
            Ok(pending) => self.pending = Some(pending),
            Err(error) => self.result = Some(failed(error)),
        }
    }
}

/// 在发布锁内、写事务外复核。只把确实不存在的原图交回重新暂存，不能覆盖冲突文件。
fn merge_original_present(inner: &Inner, record: &Record) -> Result<bool, ImportItemError> {
    let target = inner.root.join(&record.rel_path);
    match target.symlink_metadata() {
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(false),
        Err(e) => Err(e.into()),
        Ok(meta) if meta.is_file() && crate::library::hash_file(&target)? == record.sha => Ok(true),
        Ok(_) => Err(ImportItemError::OriginalContentMismatch),
    }
}

fn failed(error: ImportItemError) -> (ImportOutcome, Option<i64>) {
    (ImportOutcome::read_failed(error), None)
}

pub(super) fn complete_batch(inner: &Inner, prepared: Vec<Prepared>) -> Vec<(ImportOutcome, bool)> {
    complete_tracked_batch(inner, prepared, None, None)
}

pub(super) fn complete_tracked_batch(
    inner: &Inner,
    prepared: Vec<Prepared>,
    task: Option<&str>,
    palettes: Option<&PaletteSender>,
) -> Vec<(ImportOutcome, bool)> {
    let mut outcomes = vec![None; prepared.len()];
    let mut rows = Vec::with_capacity(prepared.len());
    for (index, item) in prepared.into_iter().enumerate() {
        let (record, pending, source, derivatives) = match item {
            Prepared::Done(outcome) => {
                outcomes[index] = Some((outcome, false));
                continue;
            }
            Prepared::Staged(record, pending, derivatives) => {
                (record, Some(pending), None, derivatives)
            }
            Prepared::Merge(record, source, derivatives) => {
                (record, None, Some(source), derivatives)
            }
        };
        rows.push(BatchItem {
            index,
            record,
            pending,
            source,
            derivatives,
            registered: false,
            result: None,
        });
    }
    if !rows.is_empty() {
        timed(|s| &mut s.commit, || commit_batch(inner, &mut rows, task));
    }
    let mut changed_ids = Vec::new();
    let mut cards = Vec::new();
    let mut cancel = None;
    let mut placeholders = Vec::new();
    let mut grids = Vec::new();
    let mut latest_revision = None;
    for row in rows {
        let Some((outcome, revision)) = row.result else {
            // Cancellation leaves an uncommitted suffix, including any prepared failures
            // beyond this point. Only the committed prefix belongs in the receipt.
            assert!(row.record.cancelled(), "unsettled import");
            outcomes.truncate(row.index);
            break;
        };
        if let Some(id) = outcome.image_id() {
            if revision.is_some() {
                changed_ids.push(id.to_owned());
                latest_revision = revision;
            }
            if let Some(card) = row.derivatives.palette {
                cancel = row.record.cancel.clone();
                cards.push((
                    crate::workspace::WorkspaceSourceTarget {
                        library_id: inner.info.id.clone(),
                        image_id: id.to_owned(),
                        content_id: row.record.sha.clone(),
                    },
                    card,
                ));
            }
            if let Some(placeholder) = row.derivatives.placeholder {
                placeholders.push((row.record.sha.clone(), placeholder.mime, placeholder.bytes));
            }
            if let Some((px, grid)) = row.derivatives.grid {
                grids.push((row.record.sha, row.record.rel_path, px, grid.bytes));
            }
        }
        let changed = revision.is_some()
            || matches!(
                outcome,
                ImportOutcome::Imported { .. } | ImportOutcome::NewVersion { .. }
            );
        outcomes[row.index] = Some((outcome, changed));
    }
    // Never wait for a session lock from the import thread. A full queue leaves
    // these originals for normal on-demand fill.
    if let (Some(tx), Some(cancel)) = (palettes, cancel) {
        let _ = tx.try_send((cancel, cards));
    }
    timed(
        |s| &mut s.placeholder,
        || {
            thumbnail::store_imported(inner, placeholders, grids);
        },
    );
    if let Some(revision) = latest_revision {
        changed_ids.sort_unstable();
        changed_ids.dedup();
        inner.hub.publish(LibraryEvent::ImagesChanged {
            library_id: inner.info.id.clone(),
            image_ids: changed_ids,
        });
        inner.hub.publish(LibraryEvent::VocabularyChanged {
            library_id: inner.info.id.clone(),
            revision,
        });
    }
    outcomes
        .into_iter()
        .map(|item| item.expect("one result per input"))
        .collect()
}

fn commit_batch(inner: &Inner, rows: &mut Vec<BatchItem>, task: Option<&str>) {
    let gate = publication_gate(inner);
    let record = &rows[0].record;
    // Keep both guards through withdrawal. A cancelled wait never acquired ownership.
    let local = record.lock_publication(&gate);
    let file = if local.is_some() {
        publication_lock(&inner.root, || record.cancelled())
    } else {
        Ok(None)
    };
    let result = match file {
        Ok(Some(_)) => publish_batch(inner, rows, task),
        Ok(None) => Ok(()),
        Err(error) => Err(error.into()),
    };
    if let Err(error) = result {
        fail_remaining(rows, ImportItemError::WriteFailed(error));
    }
    for row in rows {
        if let Some(pending) = row.pending.take() {
            if !row.registered {
                pending.discard(inner);
            } else if row
                .result
                .as_ref()
                .is_none_or(|(r, _)| r.image_id().is_none())
            {
                abandon(inner, pending);
            }
        }
    }
}

fn fail_remaining(rows: &mut [BatchItem], error: ImportItemError) {
    let failure = failed(error);
    for row in rows.iter_mut().filter(|row| row.result.is_none()) {
        row.result = Some(failure.clone());
    }
}

fn publish_batch(
    inner: &Inner,
    rows: &mut Vec<BatchItem>,
    task: Option<&str>,
) -> Result<(), Error> {
    save::validate(inner, &rows[0].record.destination)?;
    loop {
        let mut intents = Vec::new();
        for (index, row) in rows.iter_mut().enumerate() {
            if row.result.is_none()
                && !row.registered
                && let Some(pending) = &mut row.pending
            {
                fault::hit(fault::IMPORT_AFTER_STAGING);
                if let Err(error) =
                    crate::library::recovery::prepare_publication(inner, &pending.rel_path)
                {
                    row.result = Some(failed(ImportItemError::WriteFailed(error)));
                    continue;
                }
                match inner.root.join(&pending.rel_path).try_exists() {
                    Ok(exists) => pending.target_existed = exists,
                    Err(error) => {
                        row.result = Some(failed(ImportItemError::Io(error)));
                        continue;
                    }
                }
                pending.staging_file.take();
                if let Err(error) = crate::library::recovery::ownership::bind(&inner.root, pending)
                {
                    row.result = Some(failed(ImportItemError::Io(error)));
                    continue;
                }
                intents.push((index, pending.clone()));
            }
        }
        if !intents.is_empty() {
            let registrations = inner.writer.run(move |conn| -> rusqlite::Result<_> {
                let tx =
                    conn.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
                let mut registered = Vec::new();
                for (index, intent) in intents {
                    let result = intent.insert(&tx);
                    if tx.is_autocommit() {
                        result?;
                        return Err(rusqlite::Error::InvalidQuery);
                    }
                    registered.push((index, result));
                }
                tx.commit()?;
                Ok(registered)
            })?;
            for (index, registered) in registrations {
                let row = &mut rows[index];
                if let Err(error) = registered {
                    row.result = Some(failed(ImportItemError::PendingNotWritten(error)));
                    continue;
                }
                row.registered = true;
                fault::hit(fault::IMPORT_AFTER_PENDING);
                match publish(inner, row.pending.as_ref().expect("registered intent")) {
                    Ok(()) => fault::hit(fault::IMPORT_AFTER_PUBLISH),
                    Err(error) => row.result = Some(failed(error)),
                }
            }
        }
        save::validate(inner, &rows[0].record.destination)?;
        // Reuse only successful checks within this locked publication pass.
        let mut verified = HashSet::new();
        let mut restaged = false;
        for row in rows
            .iter_mut()
            .filter(|r| r.result.is_none() && r.source.is_some())
        {
            if verified.contains(&row.record.rel_path) {
                continue;
            }
            match merge_original_present(inner, &row.record) {
                Ok(true) => {
                    verified.insert(row.record.rel_path.clone());
                }
                Ok(false) => {
                    row.restage(inner);
                    restaged = true;
                }
                Err(error) => row.result = Some(failed(error)),
            }
        }
        if restaged {
            continue;
        }
        let authority = inner.write_revoked.clone();
        let translations = inner.translations();
        let undo_task = task.map(str::to_owned);
        let owned = std::mem::take(rows);
        let (returned, pass) = inner.writer.run(move |conn| {
            let pass = write_batch(
                conn,
                &owned,
                &authority,
                &translations,
                undo_task.as_deref(),
            );
            (owned, pass)
        });
        *rows = returned;
        match pass? {
            WritePass::Committed(results) => {
                for (index, result) in results {
                    let row = &mut rows[index];
                    if result.0.image_id() == Some(row.record.id.as_str()) {
                        row.record
                            .task_created_images
                            .lock()
                            .unwrap_or_else(|e| e.into_inner())
                            .insert(row.record.id.clone());
                    }
                    row.result = Some(result);
                }
                return Ok(());
            }
            WritePass::Restage(index) => {
                // The merge target disappeared between preparation and the write transaction.
                // That transaction rolled back. Recheck the source hash before publishing.
                rows[index].restage(inner);
            }
        }
    }
}

type RecordResult = (ImportOutcome, Option<i64>);
enum WritePass {
    Committed(Vec<(usize, RecordResult)>),
    Restage(usize),
}

pub(super) const STORED_IMAGES: &str = "SELECT sha256,id,rel_path FROM image
    WHERE sha256 IN (SELECT value FROM json_each(?1))";

fn write_batch(
    conn: &mut rusqlite::Connection,
    rows: &[BatchItem],
    authority: &AtomicBool,
    translations: &tags::TranslationIndex,
    task: Option<&str>,
) -> Result<WritePass, Error> {
    conn.set_prepared_statement_cache_capacity(WRITER_STATEMENT_CACHE);
    let tx = conn.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
    let library_id: String = tx.query_row("SELECT id FROM library", [], |row| row.get(0))?;
    if library_id != rows[0].record.destination.library_id {
        return Err(Error::SourceChanged);
    }
    if let Some(id) = task {
        tx.execute("INSERT INTO temp.import_active VALUES (?1)", [id])?;
    }
    // IMMEDIATE excludes competing writers. Add our own inserts only after RELEASE.
    let active = rows.iter().enumerate().filter(|(_, r)| r.result.is_none());
    let hashes: HashSet<_> = active.clone().map(|(_, r)| &r.record.sha).collect();
    let keys = serde_json::to_string(&hashes).expect("string keys");
    let mut stored: std::collections::HashMap<String, (String, String)> = tx
        .prepare_cached(STORED_IMAGES)?
        .query_map([keys], |r| Ok((r.get(0)?, (r.get(1)?, r.get(2)?))))?
        .collect::<rusqlite::Result<_>>()?;
    let mut created = HashSet::new();
    let mut results = Vec::with_capacity(rows.len());
    for (index, row) in active {
        save::validate_authority(authority)?;
        if row.record.cancelled() {
            break;
        }
        // 同一 SHA 的记录必须指向刚核验或发布的原文件。
        let existing = stored.get(&row.record.sha);
        if existing.is_some_and(|(_, rel)| *rel != row.record.rel_path) {
            results.push((index, failed(ImportItemError::OriginalContentMismatch)));
            continue;
        }
        savepoint(&tx, "SAVEPOINT import_item")?;
        let pending = row.pending.as_ref().map(|p| p.id.as_str());
        let result = match write_record(
            &tx,
            &row.record,
            pending,
            translations,
            &created,
            task,
            existing.map(|(id, _)| id.clone()),
        ) {
            Ok(result) => result,
            Err(Error::MergeTargetGone) => return Ok(WritePass::Restage(index)),
            Err(error) => {
                savepoint(&tx, "ROLLBACK TO import_item")?;
                failed(ImportItemError::WriteFailed(error))
            }
        };
        // A successful retry also settles an undelivered receipt for exactly
        // this source and content. Never touch a different live intent.
        if result.0.image_id().is_some() {
            // The new live reference supersedes even a deferred, unwitnessed removal.
            tx.prepare_cached("DELETE FROM original_removal WHERE rel_path=?1")?
                .execute([&row.record.rel_path])?;
            tx.prepare_cached(
                "DELETE FROM import_pending WHERE rel_path='' AND sha256=?1 AND location=?2",
            )?
            .execute([&row.record.sha, &row.record.location])?;
        }
        savepoint(&tx, "RELEASE import_item")?;
        if result.0.image_id() == Some(row.record.id.as_str()) {
            stored.insert(
                row.record.sha.clone(),
                (row.record.id.clone(), row.record.rel_path.clone()),
            );
            created.insert(row.record.id.clone());
        }
        results.push((index, result));
    }
    save::validate_authority(authority)?;
    if task.is_some() {
        tx.execute("DELETE FROM temp.import_active", [])?;
    }
    tx.commit()?;
    Ok(WritePass::Committed(results))
}
