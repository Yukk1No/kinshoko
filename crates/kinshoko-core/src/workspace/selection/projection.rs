use super::*;

impl FrozenSelection {
    #[cfg(test)]
    pub(in crate::workspace) fn fresh_handle(&self) -> Self {
        let handle = SelectionHandle::new();
        Self {
            handle,
            revision: handle,
            ..self.clone()
        }
    }

    #[cfg(test)]
    pub(in crate::workspace) fn push_row(&mut self, card: WorkspaceCard) -> Result<(), Error> {
        if let Some(set) = card.set {
            let stacked = set.pages.len() > 1;
            for page in set.pages {
                self.push_page(page, stacked)?;
            }
        } else {
            self.push_page(card, false)?;
        }
        Arc::make_mut(&mut self.row_ends).push(self.leaves.len() as u32);
        Ok(())
    }

    #[cfg(test)]
    fn push_page(&mut self, page: WorkspaceCard, stacked: bool) -> Result<(), Error> {
        let shown = page
            .sources
            .iter()
            .find(|s| s.library_id == page.library_id && s.image_id == page.image_id)
            .ok_or(Error::SourceChanged)?;
        self.append(
            WorkspaceSourceTarget {
                library_id: page.library_id,
                image_id: page.image_id,
                content_id: page.id,
            },
            shown.unavailable.is_some(),
            shown.deleted,
            page.adult,
            page.sources.len() > 1,
            stacked,
        )
    }

    pub(super) fn append(
        &mut self,
        target: WorkspaceSourceTarget,
        unavailable: bool,
        deleted: bool,
        adult: bool,
        multi: bool,
        stacked: bool,
    ) -> Result<(), Error> {
        if self.leaves.len() >= u32::MAX as usize {
            return Err(Error::InvalidCursor);
        }
        let library = *self
            .library_slots
            .entry(target.library_id.clone())
            .or_insert_with(|| {
                let slot = self.libraries.len();
                self.libraries.push(SelectionLibrary {
                    library_id: target.library_id,
                    count: 0,
                    unavailable,
                });
                slot
            });
        let id: Arc<str> = target.content_id.into();
        Arc::make_mut(&mut self.by_id).insert(id.clone(), self.leaves.len() as u32);
        let index = self.leaves.len();
        Arc::make_mut(&mut self.leaves).push(Leaf {
            id,
            image_id: target.image_id,
            library,
            deleted,
            adult,
            multi,
            stacked,
        });
        self.selected.push(false);
        self.set(index, true);
        Ok(())
    }

    pub(super) fn set(&mut self, index: usize, selected: bool) -> bool {
        let leaf = &self.leaves[index];
        if self.selected[index] == selected {
            return false;
        }
        self.selected[index] = selected;
        let adjust = |count: &mut usize, amount: usize| {
            if selected {
                *count += amount;
            } else {
                *count -= amount;
            }
        };
        adjust(&mut self.counts.selected, 1);
        adjust(&mut self.counts.multi, usize::from(leaf.multi));
        adjust(&mut self.counts.adult, usize::from(leaf.adult));
        adjust(&mut self.counts.stacked, usize::from(leaf.stacked));
        adjust(&mut self.libraries[leaf.library].count, 1);
        true
    }

    pub(super) fn view(&mut self) -> SelectionView<'_> {
        SelectionView(self)
    }

    /// Recheck the exact original source. Never substitute a copy from another library.
    /// Repack the visible rows: even a cursor offset or an empty row must not count sealed pages.
    pub(super) fn refresh(&mut self, snapshot: &Snapshot, safe: bool) {
        self.materialize();
        let mut changed = false;
        for group in &mut self.libraries {
            let offline = snapshot
                .provider(&group.library_id)
                .is_none_or(|p| p.registration.unavailable.is_some());
            changed |= group.unavailable != offline;
            group.unavailable = offline;
            group.count = 0;
        }
        self.counts = Counts::default();
        self.by_id = Default::default();
        if safe {
            self.disappeared = 0;
        }
        let mut old = Arc::unwrap_or_clone(std::mem::take(&mut self.leaves)).into_iter();
        let selected = std::mem::take(&mut self.selected);
        let ends = std::mem::take(&mut self.row_ends);
        Arc::make_mut(&mut self.leaves).reserve(old.len());
        Arc::make_mut(&mut self.by_id).reserve(old.len());
        self.selected.reserve(old.len());
        let mut removed = Vec::new();
        let mut lost = Vec::new();
        let mut previous = 0;
        for &end in ends.iter() {
            let start = self.leaves.len();
            for (index, mut leaf) in (previous..end).zip(&mut old) {
                let adult = snapshot.adult.contains(browse::byte_id(&leaf.id));
                if safe && adult {
                    removed.push(index);
                    changed = true;
                    continue;
                }
                let sources = snapshot.by_sha256().get(browse::byte_id(&leaf.id));
                let present = sources.is_some_and(|entries| {
                    entries.iter().any(|&(p, i)| {
                        let provider = &snapshot.providers[p];
                        let image = &provider.images[i];
                        provider.registration.library.id == self.libraries[leaf.library].library_id
                            && image.id == leaf.image_id
                            && image.deleted == leaf.deleted
                    })
                });
                if !present {
                    removed.push(index);
                    if !safe && selected[index as usize] {
                        lost.push(index);
                    }
                    changed = true;
                    continue;
                }
                let multi = sources.is_some_and(|entries| entries.len() > 1);
                changed |= adult != leaf.adult || multi != leaf.multi;
                leaf.adult = adult;
                leaf.multi = multi;
                Arc::make_mut(&mut self.by_id).insert(leaf.id.clone(), self.leaves.len() as u32);
                Arc::make_mut(&mut self.leaves).push(leaf);
                self.selected.push(selected[index as usize]);
            }
            previous = end;
            let len = self.leaves.len();
            if len > start {
                Arc::make_mut(&mut self.row_ends).push(len as u32);
                for i in start..len {
                    let leaf = &mut Arc::make_mut(&mut self.leaves)[i];
                    leaf.stacked = len - start > 1;
                    if std::mem::take(&mut self.selected[i]) {
                        self.set(i, true);
                    }
                }
            }
        }
        self.disappeared += lost.len();
        for resume in &mut self.continuations {
            // Removed prefix entries have already been delivered to this consumer. Update
            // its next position and report only selected sources lost in its unread suffix.
            resume.skipped += lost.len() - lost.partition_point(|&i| i < resume.offset);
            resume.offset -= removed.partition_point(|&i| i < resume.offset) as u32;
        }
        if changed {
            self.revision = SelectionHandle::new();
        }
    }

    fn span(&self, row: usize) -> Option<std::ops::Range<usize>> {
        let end = *self.row_ends.get(row)? as usize;
        let start = row.checked_sub(1).map_or(0, |r| self.row_ends[r] as usize);
        Some(start..end)
    }

    fn selection_edited(&mut self) {
        self.revision = SelectionHandle::new();
        self.continuations.clear();
        self.disappeared = 0;
    }

    /// Each active stream needs only its most recent position. Keep a bounded replay window.
    fn continuation(&mut self, offset: u32) -> SelectionCursor {
        let position = self
            .continuations
            .iter()
            .position(|c| c.offset == offset && c.skipped == 0);
        let resume = position
            .and_then(|i| self.continuations.remove(i))
            .unwrap_or_else(|| Continuation {
                cursor: SelectionCursor(SelectionHandle::new()),
                offset,
                skipped: 0,
            });
        let token = resume.cursor;
        self.continuations.push_front(resume);
        self.continuations.truncate(32);
        token
    }
}

/// Available only inside the session's visibility permit and workspace lock.
pub struct SelectionView<'a>(pub(super) &'a mut FrozenSelection);

impl SelectionView<'_> {
    pub(super) fn edit_sources(
        &mut self,
        snapshot: &Snapshot,
        safe: bool,
        excluded: &[&str],
        included: &[WorkspaceSourceTarget],
    ) -> Result<(), Error> {
        self.0.materialize();
        // Validate capacity before changing the selection, even if every include is new.
        if included.len() > (u32::MAX as usize - self.0.leaves.len()) {
            return Err(Error::InvalidCursor);
        }
        self.apply_delta(excluded, &[]);
        for target in included {
            let hash = browse::byte_id(&target.content_id);
            let adult = snapshot.adult.contains(hash);
            if safe && adult {
                continue;
            }
            let Some(entries) = snapshot.by_sha256().get(hash) else {
                continue;
            };
            let Some(image) = entries.iter().find_map(|&(p, i)| {
                let provider = &snapshot.providers[p];
                let image = &provider.images[i];
                (provider.registration.unavailable.is_none()
                    && provider.registration.library.id == target.library_id
                    && target.matches_image(image))
                .then_some(image)
            }) else {
                continue;
            };
            if let Some(&i) = self.0.by_id.get(target.content_id.as_str()) {
                // Re-selecting a byte identity retains its original display source.
                if self.0.set(i as usize, true) {
                    self.0.selection_edited();
                }
            } else {
                self.0.append(
                    target.clone(),
                    false,
                    image.deleted,
                    adult,
                    entries.len() > 1,
                    false,
                )?;
                Arc::make_mut(&mut self.0.row_ends).push(self.0.leaves.len() as u32);
                self.0.selection_edited();
            }
        }
        Ok(())
    }

    /// O(number of display libraries); no per-image work on a click.
    pub fn summary(&self) -> SelectionSummary {
        let f = &self.0;
        let libraries: Vec<_> = f
            .libraries
            .iter()
            .filter(|g| g.count != 0)
            .cloned()
            .collect();
        let sole_library = if libraries.len() == 1 && f.counts.multi == 0 {
            Some(libraries[0].library_id.clone())
        } else {
            None
        };
        SelectionSummary {
            handle: f.handle,
            revision: f.revision,
            count: f.counts.selected,
            libraries,
            sole_library,
            hidden_by_safe_mode: f.counts.adult,
            stacked_pages: f.counts.stacked,
            multi_source_count: f.counts.multi,
        }
    }

    /// Preserve the exact display source for each selected image during trash preflight and commit.
    pub fn delete_batches(&self) -> Vec<crate::library_batch::LibraryBatch> {
        use crate::library_batch::LibraryBatch;
        let frozen = &self.0;
        let mut batches: Vec<_> = frozen
            .libraries
            .iter()
            .map(|library| LibraryBatch {
                library_id: library.library_id.clone(),
                image_ids: Vec::with_capacity(library.count),
            })
            .collect();
        if let Some(browse) = &frozen.browse {
            browse.visit(|registration, image, _, _, _, _| {
                batches[frozen.library_slots[&registration.library.id]]
                    .image_ids
                    .push(image.id.clone());
            });
            return batches;
        }
        for (i, leaf) in frozen.leaves.iter().enumerate() {
            if frozen.selected[i] {
                batches[leaf.library].image_ids.push(leaf.image_id.clone());
            }
        }
        batches.retain(|batch| !batch.image_ids.is_empty());
        batches
    }

    /// Frozen row coordinates are meaningful only within this projection.
    pub fn revision(&self) -> SelectionHandle {
        self.0.revision
    }

    pub fn contains_ids(&self, ids: &[&str]) -> Vec<bool> {
        ids.iter().map(|id| self.0.contains(id)).collect()
    }

    /// A collapsed row is fully selected when every visible page is selected.
    /// Reordered live pages should ask by byte identity via contains_ids.
    pub fn contains_rows(&self, rows: &[usize]) -> Vec<bool> {
        if let Some(browse) = &self.0.browse {
            return rows.iter().map(|&r| r < browse.row_count()).collect();
        }
        rows.iter()
            .map(|&row| {
                self.0
                    .span(row)
                    .is_some_and(|mut pages| pages.all(|i| self.0.selected[i]))
            })
            .collect()
    }

    /// Idempotent leaf edits within the frozen query. Includes win overlaps.
    pub fn apply_delta(&mut self, excluded: &[&str], included: &[&str]) {
        self.0.materialize();
        let mut changed = false;
        for (ids, selected) in [(excluded, false), (included, true)] {
            for id in ids {
                if let Some(&i) = self.0.by_id.get(*id) {
                    changed |= self.0.set(i as usize, selected);
                }
            }
        }
        if changed {
            self.0.selection_edited();
        }
    }

    /// Inclusive in either drag direction. A stack is a single row for Shift selection.
    pub fn range(
        &mut self,
        revision: SelectionHandle,
        anchor: usize,
        target: usize,
        edit: RangeEdit,
    ) -> Result<(), Error> {
        if revision != self.0.revision {
            return Err(Error::CursorExpired);
        }
        self.0.materialize();
        let start = self
            .0
            .span(anchor.min(target))
            .ok_or(Error::InvalidCursor)?
            .start;
        let end = self
            .0
            .span(anchor.max(target))
            .ok_or(Error::InvalidCursor)?
            .end;
        let mut changed = false;
        if edit == RangeEdit::Replace {
            for i in (0..start).chain(end..self.0.leaves.len()) {
                changed |= self.0.set(i, false);
            }
        }
        for i in start..end {
            changed |= self.0.set(i, edit != RangeEdit::Exclude);
        }
        if changed {
            self.0.selection_edited();
        }
        Ok(())
    }

    pub(super) fn chunk(
        &mut self,
        cursor: Option<SelectionCursor>,
        limit: usize,
    ) -> Result<ActionChunk, Error> {
        self.project_chunk(cursor, limit, None)
    }

    pub(super) fn project_chunk(
        &mut self,
        cursor: Option<SelectionCursor>,
        limit: usize,
        destination: Option<(&Snapshot, &str)>,
    ) -> Result<ActionChunk, Error> {
        let f = &mut self.0;
        let (offset, mut skipped) = match cursor {
            Some(cursor) => {
                let resume = f
                    .continuations
                    .iter()
                    .find(|c| c.cursor == cursor)
                    .ok_or(Error::CursorExpired)?;
                (resume.offset as usize, resume.skipped)
            }
            None => (0, f.disappeared),
        };
        if let Some(rows) = &f.browse {
            let (targets, offline, next) =
                rows.targets(offset, limit.clamp(1, 4096), destination.map(|(_, id)| id));
            return Ok(ActionChunk {
                targets,
                skipped: skipped + offline,
                next: next.map(|i| f.continuation(i)),
            });
        }
        let mut selected = f
            .leaves
            .iter()
            .enumerate()
            .skip(offset)
            .filter(|(i, _)| f.selected[*i]);
        let targets = selected
            .by_ref()
            .filter_map(|(_, leaf)| {
                if let Some((snapshot, library_id)) = destination {
                    if browse::byte_id(&leaf.id) != leaf.id.as_ref()
                        && f.libraries[leaf.library].library_id != library_id
                    {
                        skipped += 1;
                        return None;
                    }
                    let target = snapshot
                        .by_sha256()
                        .get(browse::byte_id(&leaf.id))
                        .and_then(|sources| {
                            sources.iter().find_map(|&(p, i)| {
                                let provider = &snapshot.providers[p];
                                (provider.registration.library.id == library_id
                                    && provider.registration.unavailable.is_none()
                                    && !provider.images[i].deleted)
                                    .then(|| WorkspaceSourceTarget {
                                        library_id: library_id.to_owned(),
                                        image_id: provider.images[i].id.clone(),
                                        content_id: leaf.id.to_string(),
                                    })
                            })
                        });
                    skipped += usize::from(target.is_none());
                    return target;
                }
                let group = &f.libraries[leaf.library];
                if group.unavailable {
                    skipped += 1;
                    return None;
                }
                Some(WorkspaceSourceTarget {
                    library_id: group.library_id.clone(),
                    image_id: leaf.image_id.clone(),
                    content_id: leaf.id.to_string(),
                })
            })
            .take(limit.clamp(1, 4096))
            .collect();
        let next = selected.next().map(|(i, _)| i as u32);
        let next = next.map(|offset| f.continuation(offset));
        Ok(ActionChunk {
            targets,
            skipped,
            next,
        })
    }
}
