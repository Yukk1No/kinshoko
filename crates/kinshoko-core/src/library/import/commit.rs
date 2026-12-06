//! 导入的提交：pending、发布原文件与写库事务。
use super::*;
use crate::session::{PublicationGate, PublicationGuard};

/// 记忆只挡住没有本库副本的内容；明确允许后，已有活图和回收站仍正常刷新来源信息。
pub(super) fn skip_deleted(conn: &rusqlite::Connection, sha: &str) -> Result<bool, Error> {
    Ok(conn.query_row(
        "SELECT EXISTS (SELECT 1 FROM eagle_deleted_content WHERE sha256 = ?1)
         AND NOT EXISTS (SELECT 1 FROM image WHERE sha256 = ?1)",
        [sha],
        |row| row.get(0),
    )?)
}

pub(super) fn already_stored(inner: &Inner, sha: &str) -> bool {
    let conn = inner.readers.get();
    conn.query_row("SELECT 1 FROM image WHERE sha256 = ?1", [sha], |_| Ok(()))
        .optional()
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
}

fn publication_gate(inner: &Inner) -> PublicationGate {
    inner
        .package_publication_gate
        .read()
        .unwrap_or_else(|e| e.into_inner())
        .clone()
}

impl Record {
    fn lock_publication<'a>(
        &self,
        gate: &'a PublicationGate,
    ) -> Result<PublicationGuard<'a>, Error> {
        // Enter before queuing a writer job to preserve the app's gate -> writer ordering.
        // Unregister holds the gate while cancelling and settling import tasks.
        match &self.cancel {
            Some(cancel) => gate
                .lock_unless_cancelled(cancel)
                .ok_or(Error::DestinationRevoked),
            None => Ok(gate.lock()),
        }
    }
}

fn write_record(
    tx: &rusqlite::Transaction<'_>,
    r: &Record,
    pending: Option<&str>,
    translations: &tags::TranslationIndex,
    batch_created: &HashSet<String>,
) -> Result<(ImportOutcome, Option<i64>), Error> {
    save::validate_folder(tx, &r.destination)?;
    let now = now_ms();
    if r.eagle.is_some()
        && r.options.eagle_deleted_content == EagleDeletedContentChoice::SkipDeleted
        && skip_deleted(tx, &r.sha)?
    {
        // pending 留给调用方撤回；中断时由下次打开资料库的对账撤回。
        return Ok((ImportOutcome::SkippedDeleted, None));
    }
    // Eagle 条目已迁入过：内容相同只刷新来源层；内容变了，新内容作为新版本进库。
    let mut previous = None;
    if let Some(item) = &r.eagle {
        match eagle::existing(tx, item, &r.sha)? {
            eagle::Existing::Bound {
                image_id,
                unchanged,
            } => {
                let revision = if unchanged {
                    None
                } else {
                    Some(eagle::commit(
                        tx,
                        translations,
                        item,
                        &r.sha,
                        &image_id,
                        &r.location,
                        eagle::CommitContext {
                            now,
                            created_in_this_task: batch_created.contains(&image_id)
                                || r.task_created_images
                                    .lock()
                                    .unwrap_or_else(|e| e.into_inner())
                                    .contains(&image_id),
                        },
                    )?)
                };
                if let Some(op) = pending {
                    tx.execute("DELETE FROM import_pending WHERE id = ?1", [op])?;
                }
                let in_trash: bool = tx.query_row(
                    "SELECT deleted_at IS NOT NULL FROM image WHERE id = ?1",
                    [&image_id],
                    |row| row.get(0),
                )?;
                let outcome = if in_trash {
                    ImportOutcome::TrashDuplicate { image_id }
                } else {
                    ImportOutcome::Refreshed { image_id }
                };
                save::assign(
                    tx,
                    &r.destination,
                    outcome.image_id().expect("import outcome"),
                )?;
                fault::hit(fault::IMPORT_BEFORE_COMMIT);
                return Ok((outcome, revision));
            }
            eagle::Existing::Changed { previous_image_id } => previous = Some(previous_image_id),
            eagle::Existing::New => {}
        }
    }
    let existing: Option<String> = tx
        .query_row("SELECT id FROM image WHERE sha256 = ?1", [&r.sha], |row| {
            row.get(0)
        })
        .optional()?;
    // 准备时判定为合并（没有暂存这份字节），到提交时那份原图却已被永久删除：不能插一条指向已删文件的
    // 记录，交回调用方用保留的字节重新暂存（#120）。
    if pending.is_none() && existing.is_none() {
        return Err(Error::MergeTargetGone);
    }
    let was_duplicate = existing.is_some();
    let outcome = match existing {
        Some(image_id) => match previous {
            Some(previous_image_id) => {
                tx.execute(
                    "UPDATE image SET previous_image_id = ?1
                     WHERE id = ?2 AND previous_image_id IS NULL",
                    params![previous_image_id, image_id],
                )?;
                ImportOutcome::NewVersion {
                    image_id,
                    previous_image_id,
                }
            }
            None => ImportOutcome::Merged { image_id },
        },
        None => {
            tx.prepare_cached(
                "INSERT INTO image (id, sha256, size, format, rel_path, width, height,
                                    orientation, original_name, imported_at, collected_at, deleted_at,
                                    eagle_initial_trash, previous_image_id)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14)",
            )?.execute(params![
                    &r.id,
                    &r.sha,
                    r.size,
                    r.format,
                    &r.rel_path,
                    r.width,
                    r.height,
                    r.orientation,
                    &r.original_name,
                    now,
                    match (&r.eagle, &r.package, &r.subscription) {
                        (Some(item), _, _) => item.collected_at(now),
                        (None, Some(facts), _) => facts.snapshot.collected_at,
                        (None, None, Some(page)) => page.collected_at,
                        (None, None, None) => now,
                    },
                    r.eagle.as_ref().and_then(|item| item.deleted_at(now)),
                    r.eagle.as_ref().is_some_and(|item| item.deleted_at(now).is_some()),
                    previous
                ])?;
            colour::record(tx, &r.id, &r.colour)?;
            match previous {
                Some(previous_image_id) => ImportOutcome::NewVersion {
                    image_id: r.id.clone(),
                    previous_image_id,
                },
                None => ImportOutcome::Imported {
                    image_id: r.id.clone(),
                },
            }
        }
    };
    let image_id = outcome.image_id().expect("进库的结果都有参考图");
    let revision = if let Some(item) = &r.eagle {
        Some(eagle::commit(
            tx,
            translations,
            item,
            &r.sha,
            image_id,
            &r.location,
            eagle::CommitContext {
                now,
                created_in_this_task: batch_created.contains(image_id)
                    || r.task_created_images
                        .lock()
                        .unwrap_or_else(|e| e.into_inner())
                        .contains(image_id),
            },
        )?)
    } else if let Some(facts) = &r.package {
        Some(package::commit(tx, translations, facts, image_id, now)?)
    } else if let Some(page) = &r.subscription {
        Some(subscription_import::commit(
            tx,
            translations,
            page,
            image_id,
            now,
        )?)
    } else {
        tx.prepare_cached(
            "INSERT OR IGNORE INTO image_source (image_id, source, location, recorded_at)
         VALUES (?1, ?2, ?3, ?4)",
        )?
        .execute(params![image_id, SOURCE_FILE, r.location, now])?;
        None
    };
    save::assign(tx, &r.destination, image_id)?;
    let outcome = if was_duplicate
        && r.eagle.is_some()
        && tx.query_row(
            "SELECT deleted_at IS NOT NULL FROM image WHERE id = ?1",
            [image_id],
            |row| row.get::<_, bool>(0),
        )? {
        ImportOutcome::TrashDuplicate {
            image_id: image_id.to_owned(),
        }
    } else {
        outcome
    };
    if let Some(op) = pending {
        tx.execute("DELETE FROM import_pending WHERE id = ?1", [op])?;
    }
    fault::hit(fault::IMPORT_BEFORE_COMMIT);
    Ok((outcome, revision))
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

fn failed(error: ImportItemError) -> (ImportOutcome, Option<i64>) {
    (ImportOutcome::read_failed(error), None)
}

pub(super) fn complete_batch(inner: &Inner, prepared: Vec<Prepared>) -> Vec<(ImportOutcome, bool)> {
    let mut outcomes = vec![None; prepared.len()];
    let mut rows = Vec::new();
    for (index, item) in prepared.into_iter().enumerate() {
        let (record, pending, source, derivatives) = match item {
            Prepared::Done(outcome, changed) => {
                outcomes[index] = Some((outcome, changed));
                continue;
            }
            Prepared::Staged {
                record,
                pending,
                derivatives,
            } => (record, Some(pending), None, derivatives),
            Prepared::Merge {
                record,
                source,
                derivatives,
            } => (record, None, Some(source), derivatives),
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
        timed(|s| &mut s.commit, || commit_batch(inner, &mut rows));
    }
    let mut changed_ids = Vec::new();
    let mut placeholders = Vec::new();
    let mut grids = Vec::new();
    let mut latest_revision = None;
    for row in rows {
        let (outcome, revision) = row.result.expect("settled import");
        if let Some(id) = outcome.image_id() {
            if revision.is_some() {
                changed_ids.push(id.to_owned());
                latest_revision = revision;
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

fn commit_batch(inner: &Inner, rows: &mut Vec<BatchItem>) {
    let gate = publication_gate(inner);
    let guards = (|| {
        let local = rows[0].record.lock_publication(&gate)?;
        let file = publication_lock(&inner.root, || {
            rows[0]
                .record
                .cancel
                .as_ref()
                .is_some_and(|flag| flag.load(Ordering::SeqCst))
        })?
        .ok_or(Error::DestinationRevoked)?;
        Ok::<_, Error>((local, file))
    })();
    let held = match guards {
        Ok(guards) => Some(guards),
        Err(error) => {
            fail_remaining(rows, ImportItemError::WriteFailed(error));
            None
        }
    };
    if held.is_some()
        && let Err(error) = publish_batch(inner, rows)
    {
        fail_remaining(rows, ImportItemError::WriteFailed(error));
    }
    for row in rows {
        if let Some(mut pending) = row.pending.take() {
            pending.staging_file.take();
            if row.registered
                && row
                    .result
                    .as_ref()
                    .is_some_and(|(r, _)| r.image_id().is_none())
            {
                abandon(inner, pending);
            } else if !row.registered {
                let _ = std::fs::remove_file(inner.root.join(pending.staging_path));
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

fn publish_batch(inner: &Inner, rows: &mut Vec<BatchItem>) -> Result<(), Error> {
    save::validate(inner, &rows[0].record.destination)?;
    loop {
        let mut intents = Vec::new();
        for (index, row) in rows.iter_mut().enumerate() {
            if row.result.is_none()
                && !row.registered
                && let Some(pending) = &mut row.pending
            {
                fault::hit(fault::IMPORT_AFTER_STAGING);
                match inner.root.join(&pending.rel_path).try_exists() {
                    Ok(exists) => pending.target_existed = exists,
                    Err(error) => {
                        row.result = Some(failed(ImportItemError::Io(error)));
                        continue;
                    }
                }
                pending.staging_file.take();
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
        let authority = inner.write_revoked.clone();
        let translations = inner.translations();
        let owned = std::mem::take(rows);
        let (returned, pass) = inner.writer.run(move |conn| {
            let pass = write_batch(conn, &owned, &authority, &translations);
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
                let row = &mut rows[index];
                let source = row.source.take().expect("merge source");
                match source
                    .bytes(&row.record.sha)
                    .and_then(|(bytes, _permit)| stage(inner, &bytes, &row.record))
                {
                    Ok(pending) => row.pending = Some(pending),
                    Err(error) => row.result = Some(failed(error)),
                }
            }
        }
    }
}

type RecordResult = (ImportOutcome, Option<i64>);
enum WritePass {
    Committed(Vec<(usize, RecordResult)>),
    Restage(usize),
}

fn write_batch(
    conn: &mut rusqlite::Connection,
    rows: &[BatchItem],
    authority: &AtomicBool,
    translations: &tags::TranslationIndex,
) -> Result<WritePass, Error> {
    let tx = conn.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
    let library_id: String = tx.query_row("SELECT id FROM library", [], |row| row.get(0))?;
    if library_id != rows[0].record.destination.library_id {
        return Err(Error::SourceChanged);
    }
    let mut created = HashSet::new();
    let mut results = Vec::new();
    for (index, row) in rows
        .iter()
        .enumerate()
        .filter(|(_, row)| row.result.is_none())
    {
        save::validate_authority(authority)?;
        if row
            .record
            .cancel
            .as_ref()
            .is_some_and(|c| c.load(Ordering::SeqCst))
        {
            results.push((index, failed(ImportItemError::Cancelled)));
            continue;
        }
        tx.execute_batch("SAVEPOINT import_item")?;
        let pending = row.pending.as_ref().map(|p| p.id.as_str());
        let result = match write_record(&tx, &row.record, pending, translations, &created) {
            Ok(result) => result,
            Err(Error::MergeTargetGone) => return Ok(WritePass::Restage(index)),
            Err(error) => {
                tx.execute_batch("ROLLBACK TO import_item")?;
                failed(ImportItemError::WriteFailed(error))
            }
        };
        tx.execute_batch("RELEASE import_item")?;
        if result.0.image_id() == Some(row.record.id.as_str()) {
            created.insert(row.record.id.clone());
        }
        results.push((index, result));
    }
    save::validate_authority(authority)?;
    tx.commit()?;
    Ok(WritePass::Committed(results))
}
