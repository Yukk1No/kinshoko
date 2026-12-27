use super::*;
use crate::workspace::selection::SelectionLibrary;

/// Per-result counts and offsets. The common unstacked order needs no second index.
pub(super) struct SelectionFacts {
    pub(super) images: usize,
    libraries: Vec<SelectionLibrary>,
    adult: usize,
    multi: usize,
    stacked: usize,
    ends: Vec<usize>,
}

impl SelectionFacts {
    pub(super) fn new(snapshot: &Snapshot, rows: &[BrowseRow]) -> Self {
        let mut facts = Self {
            images: 0,
            libraries: vec![],
            adult: 0,
            multi: 0,
            stacked: 0,
            ends: vec![],
        };
        let mut slots = vec![None; snapshot.providers.len()];
        for (r, row) in rows.iter().enumerate() {
            let pages = row.pages();
            if pages.len() > 1 {
                facts.stacked += pages.len();
                if facts.ends.is_empty() {
                    facts.ends.extend(1..=r);
                }
            }
            facts.images += pages.len();
            if facts.stacked > 0 {
                facts.ends.push(facts.images);
            }
            for &(p, i) in pages {
                let provider = &snapshot.providers[p];
                let slot = *slots[p].get_or_insert_with(|| {
                    let slot = facts.libraries.len();
                    facts.libraries.push(SelectionLibrary {
                        library_id: provider.registration.library.id.clone(),
                        count: 0,
                        unavailable: provider.registration.unavailable.is_some(),
                    });
                    slot
                });
                facts.libraries[slot].count += 1;
                let sha = &provider.images[i].sha256;
                facts.adult += usize::from(snapshot.adult.contains(sha));
                facts.multi += usize::from(snapshot.order.duplicates.contains_key(sha));
            }
        }
        facts
    }
}

impl BrowseResult {
    pub(in crate::workspace) fn aggregates(
        &self,
    ) -> (Vec<SelectionLibrary>, usize, usize, usize, usize) {
        let f = &self.facts;
        (f.libraries.clone(), f.images, f.adult, f.multi, f.stacked)
    }

    pub(in crate::workspace) fn row_count(&self) -> usize {
        self.rows.len()
    }

    pub(in crate::workspace) fn contains(&self, id: &str) -> bool {
        self.position(id).is_some()
    }

    fn sources_from(&self, offset: usize) -> impl Iterator<Item = (Source, bool, bool)> + '_ {
        let ends = &self.facts.ends;
        let (row, page) = if ends.is_empty() {
            (offset, 0)
        } else {
            let row = ends.partition_point(|&end| end <= offset);
            (row, offset - row.checked_sub(1).map_or(0, |i| ends[i]))
        };
        self.rows
            .iter()
            .skip(row)
            .enumerate()
            .flat_map(move |(r, row)| {
                let pages = row.pages();
                pages
                    .iter()
                    .enumerate()
                    .skip(if r == 0 { page } else { 0 })
                    .map(move |(p, &s)| (s, pages.len() > 1, p + 1 == pages.len()))
            })
    }

    pub(in crate::workspace) fn visit(
        &self,
        mut leaf: impl FnMut(&LibraryRegistration, &ProviderImage, bool, bool, bool, bool),
    ) {
        for ((p, i), stacked, last) in self.sources_from(0) {
            let provider = &self.snapshot.providers[p];
            let image = &provider.images[i];
            leaf(
                &provider.registration,
                image,
                self.snapshot.adult.contains(&image.sha256),
                self.snapshot.order.duplicates.contains_key(&image.sha256),
                stacked,
                last,
            );
        }
    }

    pub(in crate::workspace) fn targets(
        &self,
        offset: usize,
        limit: usize,
        destination: Option<&str>,
    ) -> (Vec<WorkspaceSourceTarget>, usize, Option<u32>) {
        let mut targets = Vec::new();
        let mut skipped = 0;
        let mut it = self.sources_from(offset);
        let mut next = offset;
        while targets.len() < limit {
            let Some((source, _, _)) = it.next() else {
                break;
            };
            next += 1;
            let (p, i) = source;
            let id = &self.snapshot.providers[p].images[i].sha256;
            let entries = self
                .snapshot
                .order
                .duplicates
                .get(id)
                .map_or(std::slice::from_ref(&source), Vec::as_slice);
            let choice = match destination {
                None => Some(source),
                Some(dest) if self.separate_copies => {
                    (self.snapshot.providers[p].registration.library.id == dest).then_some(source)
                }
                Some(dest) => entries
                    .iter()
                    .copied()
                    .find(|&(p, _)| self.snapshot.providers[p].registration.library.id == dest),
            };
            if let Some((p, i)) = choice {
                let provider = &self.snapshot.providers[p];
                if provider.registration.unavailable.is_none()
                    && (destination.is_none() || !provider.images[i].deleted)
                {
                    targets.push(WorkspaceSourceTarget {
                        library_id: provider.registration.library.id.clone(),
                        image_id: provider.images[i].id.clone(),
                        content_id: self
                            .row_id(&provider.registration.library.id, &provider.images[i]),
                    });
                    continue;
                }
            }
            skipped += 1;
        }
        (
            targets,
            skipped,
            (next < self.images).then_some(next as u32),
        )
    }
}
