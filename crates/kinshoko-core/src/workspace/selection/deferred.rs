use super::*;

impl FrozenSelection {
    /// A confirmed all-selection owns the existing wall order. Counts are already available
    /// and a short action reads only its prefix, including pages of a stack.
    pub(in crate::workspace) fn from_browse(
        rows: Arc<browse::BrowseResult>,
    ) -> Result<Self, Error> {
        let (libraries, selected, adult, multi, stacked) = rows.aggregates();
        if selected > u32::MAX as usize {
            return Err(Error::InvalidCursor);
        }
        let library_slots = libraries
            .iter()
            .enumerate()
            .map(|(i, g)| (g.library_id.clone(), i))
            .collect();
        Ok(Self {
            browse: Some(rows),
            libraries,
            library_slots,
            counts: Counts {
                selected,
                adult,
                multi,
                stacked,
            },
            ..Self::default()
        })
    }

    pub(super) fn contains(&self, id: &str) -> bool {
        match &self.browse {
            Some(rows) => rows.contains(id),
            None => self
                .by_id
                .get(id)
                .is_some_and(|&i| self.selected[i as usize]),
        }
    }

    /// Only an explicit membership edit or a changed snapshot needs independent source
    /// identities. Keep continuation offsets, handle and revision across this transition.
    pub(super) fn materialize(&mut self) {
        let Some(rows) = self.browse.take() else {
            return;
        };
        self.counts = Counts::default();
        for lib in &mut self.libraries {
            lib.count = 0;
        }
        rows.visit(|lib, image, adult, multi, stacked, last| {
            self.append(
                WorkspaceSourceTarget {
                    library_id: lib.library.id.clone(),
                    image_id: image.id.clone(),
                    content_id: rows.row_id(&lib.library.id, image),
                },
                lib.unavailable.is_some(),
                image.deleted,
                adult,
                multi,
                stacked,
            )
            .expect("validated frozen image count");
            if last {
                Arc::make_mut(&mut self.row_ends).push(self.leaves.len() as u32);
            }
        });
    }
}
