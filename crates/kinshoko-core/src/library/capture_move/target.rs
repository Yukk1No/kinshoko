//! 跨库移动时目标库：收法、私有准备行与发布（#149）。

use super::*;

impl Library {
    /// 目标库：这份内容要怎么收下。没有同内容时新建；有同内容的活图且此刻看得见时复用（它与它的
    /// 整理归本库的画师，只加这次的文件夹与来源）；同内容在回收站、被安全视角挡住，或目标是
    /// 未归类而那张图已经在文件夹里时，不恢复、不改它的整理，按移动冲突拒绝，不说出是哪张图。
    pub fn moving_target_plan(
        &self,
        sha: &str,
        location: &str,
        destination: &SaveDestination,
    ) -> Result<TargetPlan, Error> {
        if destination.library_id != self.inner.info.id {
            return Err(Error::SourceChanged);
        }
        save::validate(&self.inner, destination)?;
        let conn = self.inner.readers.get();
        plan(&conn, &self.inner.lens_filter(), sha, location, destination)
    }

    /// 目标库在同卷的私有暂存位置（`capture-moves/<操作>/`）。
    pub fn moving_target_staging(&self, operation: &str) -> PathBuf {
        self.inner.root.join(MOVES_DIR).join(operation)
    }

    /// 目标库：在写事务里再核对一次收法，写下私有准备行。新图此刻还不在图片表里，任何读取都看不到。
    pub fn reserve_moving_target(
        &self,
        operation: &str,
        source: &MovedSource,
        placement: &PlacementRecord,
        destination: &SaveDestination,
        expected: &TargetPlan,
    ) -> Result<(), Error> {
        save::validate_library(&self.inner, destination)?;
        let lens = self.inner.lens_filter();
        let operation = operation.to_owned();
        let destination = destination.clone();
        let detail = TargetDetail {
            plan: expected.clone(),
            folder_id: destination.folder_id.clone(),
            rel_path: original_rel_path(&source.sha256, source.ext()),
            rows: source.rows.clone(),
            placement: placement.clone(),
        };
        let sha = source.sha256.clone();
        self.inner.commit(move |tx, _| {
            if let Some(row) = move_row(tx, &operation, "target")? {
                let known: TargetDetail =
                    serde_json::from_str(&row.detail).map_err(|_| Error::CaptureMoveConflict)?;
                if row.applied || known != detail {
                    return conflict();
                }
                return Ok(());
            }
            if sha_reserved(tx, &sha)? {
                return conflict();
            }
            // 核对与写事务之间目标文件夹可能已被删掉：在这里再看一次，不留一笔发布不了的预留。
            save::validate_folder(tx, &destination)?;
            let now = plan(tx, &lens, &sha, &detail.rows.source_location, &destination)?;
            if now.created != detail.plan.created
                || (!now.created && now.image_id != detail.plan.image_id)
                || now.folder_added != detail.plan.folder_added
                || now.source_added != detail.plan.source_added
            {
                return conflict();
            }
            record(
                tx,
                &operation,
                ("target", "prepared"),
                &detail.placement.placement_id,
                &detail.plan.image_id,
                &sha,
                &serde_json::to_string(&detail).unwrap_or_default(),
            )
            .map_err(Error::from)
        })
    }

    /// 目标库：按准备行发布（决定已提交之后）。新图先把暂存的原图发布到原图目录（同卷），再在
    /// 一个事务里写图片、颜色、占位图、分级事实、来源、文件夹、放置记录，记为已发布（仍锁着，
    /// 见 [`Self::finish_moving_target`]）。复用和重放也核对活图及其原文件。
    /// 暂存文件不在（例如上次已改名进去）时，原图目录里已有同内容的文件就直接用；都没有时从
    /// `fallback`（设备数据根下移动日志里的那份）复制。
    pub fn publish_moving_target(&self, operation: &str, fallback: &Path) -> Result<String, Error> {
        let root = self.inner.root.clone();
        let guard = crate::library::import::lock_file(&root, ".import.lock")?;
        guard.lock()?;
        let prepared = move_row(&self.inner.readers.get(), operation, "target")?
            .ok_or(Error::CaptureMoveConflict)?;
        let detail = if prepared.applied {
            None
        } else {
            let detail: TargetDetail =
                serde_json::from_str(&prepared.detail).map_err(|_| Error::CaptureMoveConflict)?;
            if detail.plan.created {
                crate::library::recovery::prepare_publication(&self.inner, &detail.rel_path)?;
            }
            Some(detail)
        };
        let staging = self.moving_target_staging(operation);
        let cleanup = staging.clone();
        let operation = operation.to_owned();
        let fallback = fallback.to_path_buf();
        let image = self.inner.commit(move |tx, effects| {
            let row = move_row(tx, &operation, "target")?.ok_or(Error::CaptureMoveConflict)?;
            let sha = row_sha(tx, &operation)?;
            if row.applied {
                // 已放开的记录可能已由画师删除，清理日志不能把它复活。
                if row.finished
                    && !tx.query_row(
                        "SELECT EXISTS(SELECT 1 FROM image WHERE id = ?1 AND deleted_at IS NULL)",
                        [&row.image_id],
                        |r| r.get::<_, bool>(0),
                    )?
                {
                    return Ok(row.image_id);
                }
                let path = live_original(tx, &root, &row.image_id, &sha)?;
                let staged = staging.join(staged_name(&sha, &path.to_string_lossy()));
                ensure_original(&path, &sha, &staged, &fallback)?;
                return Ok(row.image_id);
            }
            if row != prepared {
                return conflict();
            }
            let detail = detail.ok_or(Error::CaptureMoveConflict)?;
            let mut plan = detail.plan.clone();
            // 预留挡住了同内容的导入；万一已有同内容的活图（例如别的版本写入），并进它，不另建一张。
            let existing: Option<String> = tx
                .query_row("SELECT id FROM image WHERE sha256 = ?1", [&sha], |r| {
                    r.get(0)
                })
                .optional()?;
            if plan.created
                && let Some(id) = existing
            {
                plan = TargetPlan {
                    image_id: id,
                    created: false,
                    folder_added: true,
                    source_added: true,
                };
            }
            let target = if plan.created {
                root.join(&detail.rel_path)
            } else {
                live_original(tx, &root, &plan.image_id, &sha)?
            };
            let staged = staging.join(staged_name(&sha, &detail.rel_path));
            ensure_original(&target, &sha, &staged, &fallback)?;
            let now = crate::library::now_ms();
            if plan.created {
                tx.execute(
                    "DELETE FROM original_removal WHERE rel_path = ?1",
                    [&detail.rel_path],
                )?;
                insert_row(
                    tx,
                    "image",
                    &detail.rows.image,
                    &[
                        // 序号与派生的分级由目标库自己定：分级随下面的事实由触发器算出。
                        ("seq", Value::Null),
                        ("effective_rank", Value::Null),
                        ("id", Value::Text(plan.image_id.clone())),
                        ("rel_path", Value::Text(detail.rel_path.clone())),
                        ("imported_at", Value::Integer(now)),
                        ("deleted_at", Value::Null),
                        ("eagle_initial_trash", Value::Integer(0)),
                        ("previous_image_id", Value::Null),
                        ("note_manual", Value::Null),
                        ("rating_manual", Value::Null),
                    ],
                    false,
                )?;
                for colour in &detail.rows.colour {
                    insert_row(
                        tx,
                        "image_colour",
                        colour,
                        &[("image_id", Value::Text(plan.image_id.clone()))],
                        true,
                    )?;
                }
                for rating in &detail.rows.rating {
                    insert_row(
                        tx,
                        "rating_fact",
                        rating,
                        &[("image_id", Value::Text(plan.image_id.clone()))],
                        true,
                    )?;
                }
                if let Some(placeholder) = &detail.rows.placeholder {
                    insert_row(tx, "placeholder", placeholder, &[], true)?;
                }
            }
            let source_added = tx.execute(
                "INSERT OR IGNORE INTO image_source (image_id, source, location, recorded_at)
                 VALUES (?1, 'file', ?2, ?3)",
                params![
                    plan.image_id,
                    detail.rows.source_location,
                    detail.rows.source_recorded_at
                ],
            )? > 0;
            let destination = SaveDestination {
                library_id: String::new(),
                folder_id: detail.folder_id.clone(),
            };
            let folder_added = match &detail.folder_id {
                Some(folder) => {
                    let before = crate::library::placement::in_folder(tx, folder, &plan.image_id)?;
                    save::assign(tx, &destination, &plan.image_id)?;
                    !before
                }
                None => false,
            };
            let p = detail.placement.clone();
            tx.execute(
                "INSERT INTO collect_placement (placement_id, request_id, location, image_id,
                     created, folder_id, folder_added, source_added, members, recorded_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)
                 ON CONFLICT DO NOTHING",
                params![
                    p.placement_id,
                    p.request_id,
                    p.location,
                    plan.image_id,
                    plan.created,
                    detail.folder_id,
                    folder_added,
                    source_added,
                    p.members,
                    now
                ],
            )?;
            record(
                tx,
                &operation,
                ("target", "published"),
                &p.placement_id,
                &plan.image_id,
                &sha,
                &serde_json::to_string(&TargetDetail {
                    plan: plan.clone(),
                    ..detail
                })
                .unwrap_or_default(),
            )?;
            effects.list_stale();
            effects.images([plan.image_id.clone()]);
            Ok(plan.image_id)
        })?;
        let _ = std::fs::remove_dir_all(cleanup);
        Ok(image)
    }

    /// 参考组和历史改连期间，目标文件也可能被外部移走或替换。
    pub(crate) fn verify_moving_target(
        &self,
        operation: &str,
        image_id: &str,
        sha: &str,
        fallback: &Path,
    ) -> Result<(), Error> {
        let path = live_original(&self.inner.readers.get(), &self.inner.root, image_id, sha)?;
        if !verified(&path, sha)? && self.publish_moving_target(operation, fallback)? != image_id {
            return conflict();
        }
        Ok(())
    }

    /// 目标库：整笔移动都做完了（原库那张已回收），放开收下的那张图。已放开时是空操作。
    pub fn finish_moving_target(&self, operation: &str) -> Result<(), Error> {
        let operation = operation.to_owned();
        self.inner.commit(move |tx, _| {
            tx.execute(
                "UPDATE capture_move SET phase = 'applied'
                 WHERE operation_id = ?1 AND role = 'target' AND phase = 'published'",
                [&operation],
            )?;
            Ok(())
        })
    }
}

fn live_original(conn: &Connection, root: &Path, id: &str, sha: &str) -> Result<PathBuf, Error> {
    let rel: String = conn
        .query_row(
            "SELECT rel_path FROM image WHERE id = ?1 AND sha256 = ?2 AND deleted_at IS NULL",
            params![id, sha],
            |row| row.get(0),
        )
        .optional()?
        .ok_or(Error::CaptureMoveConflict)?;
    let rel = Path::new(&rel);
    if !rel.starts_with(crate::library::ORIGINALS_DIR)
        || !rel
            .components()
            .all(|c| matches!(c, std::path::Component::Normal(_)))
    {
        return conflict();
    }
    Ok(root.join(rel))
}

fn verified(path: &Path, sha: &str) -> Result<bool, Error> {
    match path.symlink_metadata() {
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(false),
        Err(e) => Err(e.into()),
        Ok(meta) if meta.is_file() && crate::library::hash_file(path)? == sha => Ok(true),
        Ok(_) => conflict(),
    }
}

/// 只有缺失才补。先验证副本，发布时拒绝覆盖，再从目标路径复读。
fn ensure_original(target: &Path, sha: &str, staged: &Path, fallback: &Path) -> Result<(), Error> {
    use std::fs;
    if verified(target, sha)? {
        return Ok(());
    }
    if !verified(staged, sha)? {
        // 日志要独立保留。先在目标卷私有目录复制并落盘，中断不留下半张原图。
        use crate::library::CopyError;
        fs::create_dir_all(staged.parent().ok_or(Error::CaptureMoveConflict)?)?;
        let tmp = staged.with_extension("tmp");
        let copied = crate::library::copy_hashed(fallback, &tmp).map_err(|e| match e {
            CopyError::Read(e) | CopyError::Write(e) => e,
        })?;
        if copied != sha {
            return conflict();
        }
        fs::rename(tmp, staged)?;
    }
    if let Some(parent) = target.parent() {
        fs::create_dir_all(parent)?;
    }
    // 同卷发布完整文件。即使不支持硬链接，也不直接写正式路径或覆盖并发出现的文件。
    let mut staged = tempfile::TempPath::try_from_path(staged)?;
    staged.disable_cleanup(true);
    staged.persist_noclobber(target).map_err(|e| e.error)?;
    if !verified(target, sha)? {
        return conflict();
    }
    Ok(())
}

fn plan(
    conn: &Connection,
    lens: &str,
    sha: &str,
    location: &str,
    destination: &SaveDestination,
) -> Result<TargetPlan, Error> {
    let existing: Option<(String, bool)> = conn
        .query_row(
            "SELECT id, deleted_at IS NOT NULL FROM image WHERE sha256 = ?1",
            [sha],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()?;
    let Some((image_id, trashed)) = existing else {
        return Ok(TargetPlan {
            image_id: uuid::Uuid::now_v7().simple().to_string(),
            created: true,
            folder_added: destination.folder_id.is_some(),
            source_added: true,
        });
    };
    if trashed || lens::require_visible(conn, lens, &image_id).is_err() {
        return conflict();
    }
    let in_folders: bool = conn.query_row(
        "SELECT EXISTS (SELECT 1 FROM folder_member WHERE image_id = ?1)",
        [&image_id],
        |r| r.get(0),
    )?;
    let folder_added = match &destination.folder_id {
        // 目标是未归类，可那张图已经在文件夹里：不能说它“在未归类”，也不清掉它的文件夹。
        None if in_folders => return conflict(),
        None => false,
        Some(folder) => !crate::library::placement::in_folder(conn, folder, &image_id)?,
    };
    let has_source: bool = conn.query_row(
        "SELECT EXISTS (SELECT 1 FROM image_source WHERE image_id = ?1 AND source = 'file'
                        AND location = ?2)",
        params![image_id, location],
        |r| r.get(0),
    )?;
    Ok(TargetPlan {
        image_id,
        created: false,
        folder_added,
        source_added: !has_source,
    })
}

fn insert_row(
    tx: &Connection,
    table: &str,
    row: &Row,
    overrides: &[(&str, Value)],
    or_ignore: bool,
) -> rusqlite::Result<usize> {
    let mut names = Vec::new();
    let mut values = Vec::new();
    for (name, cell) in row {
        names.push(format!("\"{}\"", name.replace('"', "\"\"")));
        values.push(
            overrides
                .iter()
                .find(|(n, _)| *n == name)
                .map(|(_, v)| v.clone())
                .unwrap_or_else(|| cell.value()),
        );
    }
    let marks = (1..=values.len())
        .map(|i| format!("?{i}"))
        .collect::<Vec<_>>()
        .join(", ");
    let verb = if or_ignore {
        "INSERT OR IGNORE"
    } else {
        "INSERT"
    };
    tx.execute(
        &format!(
            "{verb} INTO {table} ({}) VALUES ({marks})",
            names.join(", ")
        ),
        rusqlite::params_from_iter(values),
    )
}
