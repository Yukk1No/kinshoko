//! 一条导入记录在提交事务里的写库：查重、插入或合并、来源层与 pending。
use super::*;

/// 这张图在回收站里。
fn in_trash(tx: &rusqlite::Connection, image_id: &str) -> rusqlite::Result<bool> {
    tx.prepare_cached("SELECT deleted_at IS NOT NULL FROM image WHERE id = ?1")?
        .query_row([image_id], |row| row.get(0))
}

/// 这条记录写进库了：去掉它的 pending。
fn settle_pending(tx: &rusqlite::Connection, op: &str) -> rusqlite::Result<()> {
    tx.prepare_cached("DELETE FROM import_pending WHERE id = ?1")?
        .execute([op])
        .map(drop)
}

pub(super) fn write_record(
    tx: &rusqlite::Transaction<'_>,
    r: &Record,
    pending: Option<&str>,
    translations: &tags::TranslationIndex,
    batch_created: &HashSet<String>,
    task: Option<&str>,
    existing: Option<String>,
) -> Result<(ImportOutcome, Option<i64>), Error> {
    save::validate_folder(tx, &r.destination)?;
    let now = now_ms();
    // The batch already resolved all live and trashed copies under BEGIN IMMEDIATE.
    if r.respects_deletion()
        && existing.is_none()
        && tx
            .prepare_cached("SELECT 1 FROM eagle_deleted_content WHERE sha256 = ?1")?
            .exists([&r.sha])?
    {
        // pending 留给调用方撤回；中断时由下次打开资料库的对账撤回。
        return Ok((ImportOutcome::SkippedDeleted, None));
    }
    // 这份内容正在换位置（#149）：既不合并进要移走的图，也不抢在目标库发布前另建一张；
    // 也不刷新已绑定的 Eagle 条目（那会改它的文件夹）。
    if crate::library::capture_move::sha_reserved(tx, &r.sha)? {
        return Err(Error::CaptureMoveConflict);
    }
    // Eagle 条目已迁入过：内容相同只刷新来源层；内容变了，新内容作为新版本进库。
    let mut previous = None;
    if let Some(item) = &r.eagle {
        match eagle::existing(tx, item, &r.sha)? {
            eagle::Existing::Bound {
                image_id,
                unchanged,
            } => {
                // 已发布、还锁着的那张（目标库收下或复用的图）同样不刷新。
                crate::library::capture_move::require_unreserved(
                    tx,
                    std::slice::from_ref(&image_id),
                )?;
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
                    settle_pending(tx, op)?;
                }
                let outcome = if in_trash(tx, &image_id)? {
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
    // 准备时判定为合并（没有暂存这份字节），到提交时那份原图却已被永久删除：不能插一条指向已删文件的
    // 记录，交回调用方用保留的字节重新暂存（#120）。
    if pending.is_none() && existing.is_none() {
        return Err(Error::MergeTargetGone);
    }
    let was_duplicate = existing.is_some();
    let outcome = match existing {
        Some(image_id) => match previous {
            Some(previous_image_id) => {
                tx.prepare_cached(
                    "UPDATE image SET previous_image_id = ?1
                     WHERE id = ?2 AND previous_image_id IS NULL",
                )?
                .execute(params![previous_image_id, image_id])?;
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
    let mut source_added = false;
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
        source_added = tx
            .prepare_cached(
                "INSERT OR IGNORE INTO image_source (image_id, source, location, recorded_at)
         VALUES (?1, ?2, ?3, ?4)",
            )?
            .execute(params![image_id, SOURCE_FILE, r.location, now])?
            > 0;
        None
    };
    // 回收站里的图不进文件夹，也就不为它建子文件夹。
    let subfolder: &[String] = if was_duplicate && in_trash(tx, image_id)? {
        &[]
    } else {
        &r.subfolder
    };
    let destination = r.subfolders.resolve(tx, &r.destination, subfolder)?;
    let folder = destination.folder_id.as_deref();
    let folder_before = match folder {
        Some(folder) if r.placement.is_some() => placement::in_folder(tx, folder, image_id)?,
        _ => false,
    };
    if let (Some(task), Some(folder)) = (task, folder)
        && r.eagle.is_none()
        && r.package.is_none()
        && r.subscription.is_none()
    {
        crate::library::import_undo::record(tx, task, folder, image_id, !was_duplicate)?;
    }
    save::assign(tx, &destination, image_id)?;
    if let Some(placed) = &r.placement
        && let Some(placement_id) = placed.slot(&r.location)
        && !(was_duplicate && in_trash(tx, image_id)?)
    {
        let folder_added = match folder {
            Some(folder) => !folder_before && placement::in_folder(tx, folder, image_id)?,
            None => false,
        };
        placement::record(
            tx,
            placement::Contribution {
                placement_id,
                request_id: placed.request_id(),
                location: &r.location,
                image_id,
                created: matches!(outcome, ImportOutcome::Imported { .. }),
                folder_id: folder,
                folder_added,
                source_added,
            },
            now,
        )?;
    }
    let outcome = if was_duplicate && r.eagle.is_some() && in_trash(tx, image_id)? {
        ImportOutcome::TrashDuplicate {
            image_id: image_id.to_owned(),
        }
    } else {
        outcome
    };
    if let Some(op) = pending {
        settle_pending(tx, op)?;
    }
    fault::hit(fault::IMPORT_BEFORE_COMMIT);
    Ok((outcome, revision))
}
