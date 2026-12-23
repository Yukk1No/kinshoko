//! 同库换文件夹：一个写事务里改归属与放置记录（#149）。

use super::*;

impl Library {
    /// 同库换文件夹（`A/f → A/g`）：一个写事务里核对放置记录，加上目标文件夹，只去掉这次收藏加上、
    /// 仍属于它的旧文件夹，并改写放置记录。目标是未归类、而图还在别人的文件夹里时原样拒绝，
    /// 什么也不写。同一操作重试时按已应用的记录回答。参考图 id、参考组与钉图都不变。
    pub fn move_placement_within(
        &self,
        operation: &str,
        placement_id: &str,
        destination: &SaveDestination,
    ) -> Result<LocalMove, Error> {
        if destination.library_id != self.inner.info.id {
            return Err(Error::SourceChanged);
        }
        save::validate(&self.inner, destination)?;
        let (operation, placement_id) = (operation.to_owned(), placement_id.to_owned());
        let to = destination.folder_id.clone();
        self.inner.commit(move |tx, effects| {
            if let Some(done) = move_row(tx, &operation, "local")? {
                let done: LocalMove = serde_json::from_str(&done.detail)
                    .map_err(|_| Error::CaptureMoveConflict)?;
                if done.placement_id != placement_id || done.to != to {
                    return conflict();
                }
                return Ok(done);
            }
            if placement_moved(tx, &placement_id, &operation)? {
                return conflict();
            }
            let p = placement::find(tx, &placement_id)?.ok_or(Error::CaptureMoveConflict)?;
            let live: bool = tx
                .query_row(
                    "SELECT deleted_at IS NULL FROM image WHERE id = ?1",
                    [&p.image_id],
                    |r| r.get(0),
                )
                .optional()?
                .unwrap_or(false);
            if !live {
                return conflict();
            }
            require_unreserved(tx, std::slice::from_ref(&p.image_id))?;
            let destination = SaveDestination {
                library_id: String::new(),
                folder_id: to.clone(),
            };
            save::validate_folder(tx, &destination)?;
            let from = p.folder_id.clone();
            // 收藏之后画师可能自己改过文件夹：只有图此刻确实还在那里，才算原位置。
            let still_there = match &to {
                Some(folder) => crate::library::placement::in_folder(tx, folder, &p.image_id)?,
                None => !tx.query_row::<bool, _, _>(
                    "SELECT EXISTS (SELECT 1 FROM folder_member WHERE image_id = ?1)",
                    [&p.image_id],
                    |r| r.get(0),
                )?,
            };
            let outcome = LocalMove {
                placement_id: placement_id.clone(),
                image_id: p.image_id.clone(),
                from: from.clone(),
                to: to.clone(),
                changed: !(from == to && still_there),
            };
            let sha = image_sha(tx, &p.image_id)?;
            let detail = serde_json::to_string(&outcome).unwrap_or_default();
            if !outcome.changed {
                // 原位置：图与放置都不动，只记下这个请求，换了目标的重试按它拒绝。
                record(
                    tx,
                    &operation,
                    ("local", "applied"),
                    &placement_id,
                    &p.image_id,
                    &sha,
                    &detail,
                )?;
                return Ok(outcome);
            }
            if p.folder_added
                && let Some(old) = &from
            {
                tx.execute(
                    "DELETE FROM folder_member WHERE folder_id = ?1 AND image_id = ?2",
                    params![old, p.image_id],
                )?;
                tx.execute(
                    "DELETE FROM folder_decision WHERE folder_id = ?1 AND image_id = ?2 AND member = 1",
                    params![old, p.image_id],
                )?;
            }
            let added = match &to {
                Some(folder) => {
                    let before = crate::library::placement::in_folder(tx, folder, &p.image_id)?;
                    save::assign(tx, &destination, &p.image_id)?;
                    !before
                }
                None => {
                    let left: bool = tx.query_row(
                        "SELECT EXISTS (SELECT 1 FROM folder_member WHERE image_id = ?1)",
                        [&p.image_id],
                        |r| r.get(0),
                    )?;
                    // 还在别人的文件夹里：说成“已存到未归类”就是虚报。整个事务撤回。
                    if left {
                        return conflict();
                    }
                    false
                }
            };
            tx.execute(
                "UPDATE collect_placement SET folder_id = ?2, folder_added = ?3 WHERE placement_id = ?1",
                params![placement_id, to, added],
            )?;
            record(
                tx,
                &operation,
                ("local", "applied"),
                &placement_id,
                &p.image_id,
                &sha,
                &detail,
            )?;
            effects.list_stale();
            effects.images([p.image_id.clone()]);
            Ok(outcome)
        })
    }
}
