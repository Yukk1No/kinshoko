//! 跨库移动时原库那张图：独占核对、资源预留与最后的释放（#149）。

use super::*;

impl Library {
    /// 原库：这张图此刻是不是仍只属于这次收藏（见 [`exclusive`]）。只读，准备前先问一次；
    /// 真正的预留在 [`Self::reserve_moving_source`] 的写事务里再核对。
    pub fn moving_source(&self, placement: &PlacementRecord) -> Result<Option<MovedSource>, Error> {
        let conn = self.inner.readers.get();
        if !exclusive(&conn, placement, "")? {
            return Ok(None);
        }
        source_facts(&conn, placement).map(Some)
    }

    /// 原库的放置记录（不经浏览视角）。
    pub(crate) fn placement_row(
        &self,
        placement_id: &str,
    ) -> Result<Option<PlacementRecord>, Error> {
        placement::find(&self.inner.readers.get(), placement_id)
    }

    /// 原库：在写事务里再核对一次独占，记下资源预留。之后到移动做完或撤回，这张图不接受整理、
    /// 回收与永久删除，导入也不合并进来。同一操作重放时是空操作。
    pub fn reserve_moving_source(
        &self,
        operation: &str,
        placement: &PlacementRecord,
    ) -> Result<MovedSource, Error> {
        let (operation, placement) = (operation.to_owned(), placement.clone());
        self.inner.commit(move |tx, _| {
            if let Some(row) = move_row(tx, &operation, "source")? {
                if row.applied || row.placement_id != placement.placement_id {
                    return conflict();
                }
                return serde_json::from_str(&row.detail).map_err(|_| Error::CaptureMoveConflict);
            }
            let current = placement::find(tx, &placement.placement_id)?;
            if current.as_ref() != Some(&placement)
                || placement_moved(tx, &placement.placement_id, &operation)?
                || !exclusive(tx, &placement, &operation)?
            {
                return conflict();
            }
            let facts = source_facts(tx, &placement)?;
            let detail = serde_json::to_string(&facts).unwrap_or_default();
            record(
                tx,
                &operation,
                ("source", "prepared"),
                &placement.placement_id,
                &facts.image_id,
                &facts.sha256,
                &detail,
            )?;
            Ok(facts)
        })
    }

    /// 原图文件（不经浏览视角）。
    pub fn moving_original(&self, source: &MovedSource) -> PathBuf {
        self.inner.root.join(&source.rel_path)
    }

    /// 原库：所有参与者都改到目标库以后，释放这次独占的那张图。写事务里再核对一次：仍只属于这次
    /// 收藏且 `still_referenced` 为假时删掉记录、整理与放置，原文件随后按引用回收；有了别的引用时
    /// 留在原处（只是不再算这次收藏的）。不经回收站，不记“画师删过这份内容”。已应用时是空操作。
    pub fn release_moving_source(
        &self,
        operation: &str,
        still_referenced: bool,
    ) -> Result<SourceReleased, Error> {
        let operation = operation.to_owned();
        let released = self.inner.commit(move |tx, effects| {
            let row = move_row(tx, &operation, "source")?.ok_or(Error::CaptureMoveConflict)?;
            if row.applied {
                return serde_json::from_str(&row.detail)
                    .map(|done: SourceReleased| (done, None))
                    .map_err(|_| Error::CaptureMoveConflict);
            }
            let placement = placement::find(tx, &row.placement_id)?;
            let removed = !still_referenced
                && match &placement {
                    Some(p) => p.image_id == row.image_id && exclusive(tx, p, &operation)?,
                    None => false,
                };
            if removed {
                remove_moved_image(tx, &row.image_id)?;
            }
            // 这次收藏已经改到目标库：原库的放置记录不再代表它。
            tx.execute(
                "DELETE FROM collect_placement WHERE placement_id = ?1",
                [&row.placement_id],
            )?;
            let done = SourceReleased { removed };
            let sha = row_sha(tx, &operation)?;
            record(
                tx,
                &operation,
                ("source", "applied"),
                &row.placement_id,
                &row.image_id,
                &sha,
                &serde_json::to_string(&done).unwrap_or_default(),
            )?;
            effects.list_stale();
            effects.images([row.image_id.clone()]);
            effects.vocabulary();
            Ok((done, Some(row.image_id)))
        })?;
        if released.0.removed {
            let root = self.inner.root.clone();
            let cleared = self
                .inner
                .writer
                .run(move |conn| crate::library::permanent_delete::clear_removals(conn, &root))?;
            for sha in cleared {
                thumbnail::remove_for(&self.inner.root, &sha);
            }
        }
        if let Some(image) = released.1 {
            self.inner.hub.publish(LibraryEvent::ImagesChanged {
                library_id: self.inner.info.id.clone(),
                image_ids: vec![image],
            });
        }
        Ok(released.0)
    }
}

/// 跨库移走前，这张图在原库仍只属于这次收藏：新建的活图，没有人工整理，文件夹只有这次加的那个，
/// 来源只有这次收藏的那条，没有别的收藏、版本或 Eagle 绑定指着它，也没有别的移动预留着它。
fn exclusive(conn: &Connection, p: &PlacementRecord, operation: &str) -> Result<bool, Error> {
    if !p.created || !p.source_added || p.members.is_none() {
        return Ok(false);
    }
    let folder = p.folder_id.as_deref().filter(|_| p.folder_added);
    let mut stmt = conn.prepare_cached(
        "SELECT i.deleted_at IS NULL AND i.note_manual IS NULL AND i.rating_manual IS NULL
            AND i.previous_image_id IS NULL
            AND NOT EXISTS (SELECT 1 FROM image o WHERE o.previous_image_id = i.id)
            AND NOT EXISTS (SELECT 1 FROM tag_decision WHERE image_id = i.id)
            AND NOT EXISTS (SELECT 1 FROM source_binding WHERE image_id = i.id)
            AND NOT EXISTS (SELECT 1 FROM collect_placement WHERE image_id = i.id AND placement_id <> ?2)
            AND NOT EXISTS (SELECT 1 FROM collect_relink WHERE placement_id = ?2 AND confirmed = 0)
            AND NOT EXISTS (SELECT 1 FROM folder_member WHERE image_id = i.id AND folder_id IS NOT ?3)
            AND NOT EXISTS (SELECT 1 FROM folder_decision
                            WHERE image_id = i.id AND (folder_id IS NOT ?3 OR member <> 1))
            AND (SELECT count(*) FROM image_source WHERE image_id = i.id) = 1
            AND EXISTS (SELECT 1 FROM image_source
                        WHERE image_id = i.id AND source = 'file' AND location = ?4)
            AND NOT EXISTS (SELECT 1 FROM capture_move
                            WHERE image_id = i.id AND phase = 'prepared' AND operation_id <> ?5)
         FROM image i WHERE i.id = ?1",
    )?;
    Ok(stmt
        .query_row(
            params![p.image_id, p.placement_id, folder, p.location, operation],
            |row| row.get::<_, bool>(0),
        )
        .optional()?
        .unwrap_or(false))
}

/// 删掉换走的那张图的记录与全部整理结果，记下待清除的原文件。不同于永久删除：不记“这份内容
/// 被画师删过”，同一内容以后照常可以再收进来。
fn remove_moved_image(tx: &Transaction, id: &str) -> Result<(), Error> {
    let (rel_path, sha): (String, String) = tx
        .query_row(
            "SELECT rel_path, sha256 FROM image WHERE id = ?1",
            [id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()?
        .ok_or(Error::UnknownImage)?;
    tx.execute(
        "INSERT OR IGNORE INTO original_removal (rel_path, sha256) VALUES (?1, ?2)",
        params![rel_path, sha],
    )?;
    for sql in [
        "DELETE FROM image_source WHERE image_id = ?1",
        "DELETE FROM image_colour WHERE image_id = ?1",
        "DELETE FROM folder_member WHERE image_id = ?1",
        "DELETE FROM folder_decision WHERE image_id = ?1",
        "DELETE FROM rating_fact WHERE image_id = ?1",
        "DELETE FROM tagging_state WHERE image_id = ?1",
        "DELETE FROM tag_fact WHERE image_id = ?1",
        "DELETE FROM tag_decision WHERE image_id = ?1",
        "DELETE FROM image WHERE id = ?1",
    ] {
        tx.prepare_cached(sql)?.execute([id])?;
    }
    Ok(())
}

fn source_facts(conn: &Connection, p: &PlacementRecord) -> Result<MovedSource, Error> {
    let image = read_rows(conn, "SELECT * FROM image WHERE id = ?1", &p.image_id)?
        .into_iter()
        .next()
        .ok_or(Error::CaptureMoveConflict)?;
    let text = |name: &str| {
        image
            .iter()
            .find(|(n, _)| n == name)
            .and_then(|(_, c)| match c {
                Cell::Text(t) => Some(t.clone()),
                _ => None,
            })
    };
    let sha256 = text("sha256").ok_or(Error::CaptureMoveConflict)?;
    let rel_path = text("rel_path").ok_or(Error::CaptureMoveConflict)?;
    let colour = read_rows(
        conn,
        "SELECT * FROM image_colour WHERE image_id = ?1",
        &p.image_id,
    )?;
    let rating = read_rows(
        conn,
        "SELECT * FROM rating_fact WHERE image_id = ?1",
        &p.image_id,
    )?;
    let placeholder = read_rows(conn, "SELECT * FROM placeholder WHERE sha256 = ?1", &sha256)?
        .into_iter()
        .next();
    let source_recorded_at: i64 = conn.query_row(
        "SELECT recorded_at FROM image_source WHERE image_id = ?1 AND source = 'file' AND location = ?2",
        params![p.image_id, p.location],
        |r| r.get(0),
    )?;
    Ok(MovedSource {
        image_id: p.image_id.clone(),
        sha256,
        rel_path,
        rows: MovedImageRows {
            image,
            colour,
            placeholder,
            rating,
            source_location: p.location.clone(),
            source_recorded_at,
        },
    })
}
