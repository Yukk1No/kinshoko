use super::*;
mod frozen;
use frozen::SelectionFacts;
use std::collections::{HashMap, HashSet};
use std::sync::Arc;

/// Index into one immutable provider snapshot.
pub(super) type Source = (usize, usize);

pub(super) enum ProviderMatch {
    Outside,
    Live,
    Filtered(Arc<BTreeSet<String>>),
    Compact(Arc<crate::library::provider::MatchIds>),
}

impl ProviderMatch {
    pub(super) fn includes(&self, image: &ProviderImage) -> bool {
        match self {
            Self::Outside => false,
            Self::Live => !image.deleted,
            Self::Filtered(ids) => ids.contains(&image.id),
            Self::Compact(ids) => ids.contains(&image.id),
        }
    }
}

#[derive(Serialize, Deserialize)]
pub(super) enum BrowseRow {
    Image(Source),
    Set { key: String, pages: Vec<Source> },
}
impl BrowseRow {
    fn pages(&self) -> &[Source] {
        match self {
            Self::Image(source) => std::slice::from_ref(source),
            Self::Set { pages, .. } => pages,
        }
    }
}

/// The order and source decisions are shared by every page. DTOs are created
/// only for the requested window (or for an explicit whole-result selection).
pub(in crate::workspace) struct BrowseResult {
    separate_copies: bool,
    facts: SelectionFacts,
    snapshot: Arc<Snapshot>,
    providers: Arc<Vec<ProviderMatch>>,
    rows: Vec<BrowseRow>,
    images: usize,
    positions: std::sync::OnceLock<HashMap<Source, (usize, usize)>>,
    // A restored ordinary wall needs only shared identities to fill visible cards.
    duplicates: Option<Arc<HashMap<String, Vec<Source>>>>,
}
impl BrowseResult {
    pub(super) fn new(
        snapshot: Arc<Snapshot>,
        providers: Vec<ProviderMatch>,
        rows: Vec<BrowseRow>,
    ) -> Self {
        let facts = SelectionFacts::new(&snapshot, &rows);
        let images = facts.images;
        Self {
            separate_copies: false,
            facts,
            snapshot,
            providers: Arc::new(providers),
            rows,
            images,
            positions: Default::default(),
            duplicates: None,
        }
    }
    pub(super) fn trash(
        snapshot: Arc<Snapshot>,
        providers: Vec<ProviderMatch>,
        rows: Vec<BrowseRow>,
    ) -> Self {
        Self {
            separate_copies: true,
            ..Self::new(snapshot, providers, rows)
        }
    }
    /// 同一个位置里挑出的几格，按给的顺序排；来源的取舍不变。
    pub(super) fn pick(&self, rows: Vec<BrowseRow>) -> Self {
        let facts = SelectionFacts::new(&self.snapshot, &rows);
        Self {
            separate_copies: self.separate_copies,
            images: facts.images,
            facts,
            snapshot: self.snapshot.clone(),
            providers: self.providers.clone(),
            rows,
            positions: Default::default(),
            duplicates: self.duplicates.clone(),
        }
    }
    /// 每一格显示用的来源。只用于没有叠摞的结果。
    pub(super) fn source(&self, row: usize) -> Source {
        self.rows[row].pages()[0]
    }
    /// 每一格的原图内容，顺序同墙。只用于没有叠摞的结果。
    pub(super) fn contents(&self) -> impl Iterator<Item = &str> {
        self.rows.iter().map(|row| {
            let (p, i) = row.pages()[0];
            self.snapshot.providers[p].images[i].sha256.as_str()
        })
    }
    /// 这一格的原图此刻能从哪里读，显示用的来源在前。
    pub(super) fn available_sources(&self, row: usize) -> Vec<WorkspaceSourceTarget> {
        let shown = self.source(row);
        let (p, i) = shown;
        let sha = &self.snapshot.providers[p].images[i].sha256;
        let copies = self.snapshot.order.duplicates.get(sha);
        std::iter::once(shown)
            .chain(
                copies
                    .into_iter()
                    .flatten()
                    .copied()
                    .filter(|&s| s != shown),
            )
            .filter_map(|(p, i)| {
                let provider = &self.snapshot.providers[p];
                let online = provider.registration.unavailable.is_none();
                online.then(|| WorkspaceSourceTarget {
                    library_id: provider.registration.library.id.clone(),
                    image_id: provider.images[i].id.clone(),
                    content_id: sha.clone(),
                })
            })
            .collect()
    }
    pub(in crate::workspace) fn row_id(&self, lib: &str, image: &ProviderImage) -> String {
        if self.separate_copies {
            copy_id(lib, image)
        } else {
            image.sha256.clone()
        }
    }
    fn position(&self, id: &str) -> Option<&(usize, usize)> {
        let positions = self.source_positions();
        self.snapshot
            .by_sha256()
            .get(byte_id(id))?
            .iter()
            .find_map(|&(p, i)| {
                let provider = &self.snapshot.providers[p];
                let position = positions.get(&(p, i))?;
                if self.separate_copies {
                    (copy_id(&provider.registration.library.id, &provider.images[i]) == id)
                        .then_some(position)
                } else {
                    (byte_id(id) == id).then_some(position)
                }
            })
    }
    /// Walk the shared addition order. The newest match sets the position but the
    /// first matching provider in registration order supplies the card and set.
    pub(super) fn from_order(
        snapshot: Arc<Snapshot>,
        providers: Vec<ProviderMatch>,
        safe: bool,
        stacked: bool,
    ) -> Self {
        let order = &snapshot.order;
        let mut shown = vec![usize::MAX; order.originals];
        let mut matched = Vec::with_capacity(order.originals);
        for (position, entry) in order.entries.iter().enumerate() {
            match &providers[entry.source.0] {
                ProviderMatch::Live => {}
                ProviderMatch::Compact(ids) if ids.includes_live_seq(entry.seq) => {}
                _ => continue,
            }
            let old = &mut shown[entry.original];
            if *old == usize::MAX {
                let (p, i) = entry.source;
                if safe
                    && snapshot
                        .adult
                        .contains(&snapshot.providers[p].images[i].sha256)
                {
                    continue;
                }
                *old = position;
                matched.push(entry.original);
            } else if entry.source < order.entries[*old].source {
                *old = position;
            }
        }
        let mut rows = Vec::with_capacity(matched.len());
        let mut groups = if stacked {
            vec![None; order.sets.len()]
        } else {
            Vec::new()
        };
        struct Stack {
            slot: usize,
            group: usize,
            pages: Vec<(Option<u32>, usize)>,
        }
        let mut stacks = Vec::<Stack>::new();
        for id in matched {
            let position = shown[id];
            let entry = &order.entries[position];
            if stacked && let Some((group, page)) = entry.set {
                let stack = *groups[group].get_or_insert_with(|| {
                    stacks.push(Stack {
                        slot: rows.len(),
                        group,
                        pages: Vec::new(),
                    });
                    rows.push(BrowseRow::Image(entry.source));
                    stacks.len() - 1
                });
                stacks[stack].pages.push((page, position));
            } else {
                rows.push(BrowseRow::Image(entry.source));
            }
        }
        for Stack {
            slot,
            group,
            mut pages,
        } in stacks
        {
            if pages.len() > 1 {
                // Tied or unnumbered pages follow ascending addition order.
                pages.sort_unstable_by_key(|(page, pos)| {
                    (page.is_none(), *page, std::cmp::Reverse(*pos))
                });
                rows[slot] = BrowseRow::Set {
                    key: order.sets[group].clone(),
                    pages: pages
                        .into_iter()
                        .map(|(_, pos)| order.entries[pos].source)
                        .collect(),
                };
            }
        }
        let duplicates = order.duplicates.clone();
        let mut result = Self::new(snapshot, providers, rows);
        result.duplicates = Some(duplicates);
        result
    }

    /// The images of one provider this result shows, one per original.
    pub(super) fn image_ids(&self, provider: usize) -> Vec<&str> {
        self.rows
            .iter()
            .flat_map(BrowseRow::pages)
            .filter(|(p, _)| *p == provider)
            .map(|&(p, i)| self.snapshot.providers[p].images[i].id.as_str())
            .collect()
    }
    pub(super) fn len(&self) -> usize {
        self.rows.len()
    }
    pub(super) fn images(&self) -> usize {
        self.images
    }
    pub(super) fn is_small(&self) -> bool {
        self.images() <= 512
            && self.providers.iter().all(|p| match p {
                ProviderMatch::Filtered(ids) => ids.len() <= 512,
                ProviderMatch::Compact(ids) => ids.len() <= 512,
                _ => true,
            })
    }
    fn card(&self, source: Source) -> WorkspaceCard {
        let (provider_index, image_index) = source;
        let shown = &self.snapshot.providers[provider_index];
        let image = &shown.images[image_index];
        let entries = match &self.duplicates {
            Some(shared) => shared
                .get(&image.sha256)
                .map_or(std::slice::from_ref(&source), Vec::as_slice),
            None => self.snapshot.by_sha256()[&image.sha256].as_slice(),
        };
        let sources = entries
            .iter()
            .map(|&(p, i)| {
                let provider = &self.snapshot.providers[p];
                let source = &provider.images[i];
                WorkspaceSource {
                    library_id: provider.registration.library.id.clone(),
                    library_name: provider.registration.library.name.clone(),
                    image_id: source.id.clone(),
                    deleted: source.deleted,
                    unavailable: provider.registration.unavailable.clone(),
                    matches: if self.separate_copies {
                        p == provider_index && i == image_index
                    } else {
                        self.providers[p].includes(source)
                    },
                }
            })
            .collect();
        WorkspaceCard {
            id: self.row_id(&shown.registration.library.id, image),
            width: image.width,
            height: image.height,
            adult: self.snapshot.adult.contains(&image.sha256),
            placeholder: None,
            library_id: shown.registration.library.id.clone(),
            image_id: image.id.clone(),
            sources,
            set: None,
        }
    }
    pub(super) fn window(&self, offset: usize, limit: usize) -> Vec<WorkspaceCard> {
        self.rows
            .iter()
            .skip(offset)
            .take(limit)
            .map(|row| match row {
                BrowseRow::Image(source) => self.card(*source),
                BrowseRow::Set { key, pages } => {
                    let pages: Vec<_> = pages.iter().map(|&source| self.card(source)).collect();
                    let cover = pages[0].clone();
                    WorkspaceCard {
                        set: Some(WorkspaceImageSet {
                            key: key.clone(),
                            pages,
                        }),
                        ..cover
                    }
                }
            })
            .collect()
    }
    pub(super) fn selection_chunk(
        &self,
        [mut row, mut page]: [usize; 2],
        limit: usize,
    ) -> Result<SelectionChunk, CatalogError> {
        let mut cards = Vec::with_capacity(limit.min(self.images()));
        if row > self.rows.len() || (row == self.rows.len() && page != 0) {
            return Err(Error::InvalidCursor.into());
        }
        while let Some(entry) = self.rows.get(row) {
            let pages = entry.pages();
            if page >= pages.len() {
                return Err(Error::InvalidCursor.into());
            }
            let count = (limit - cards.len()).min(pages.len() - page);
            cards.extend(
                pages[page..page + count]
                    .iter()
                    .map(|&source| self.card(source)),
            );
            page += count;
            if page == pages.len() {
                row += 1;
                page = 0;
            }
            if cards.len() == limit {
                break;
            }
        }
        Ok(SelectionChunk(
            (row < self.rows.len()).then_some([row, page]),
            cards,
        ))
    }
    fn source_positions(&self) -> &HashMap<Source, (usize, usize)> {
        self.positions.get_or_init(|| {
            self.rows
                .iter()
                .enumerate()
                .flat_map(|(r, row)| {
                    row.pages()
                        .iter()
                        .enumerate()
                        .map(move |(p, &source)| (source, (r, p)))
                })
                .collect()
        })
    }
    pub(super) fn review(&self, ids: &HashSet<String>) -> Vec<WorkspaceCard> {
        let mut hits: Vec<_> = ids
            .iter()
            .filter_map(|id| self.position(id))
            .copied()
            .collect();
        hits.sort_unstable();
        hits.into_iter()
            .map(|(r, p)| self.card(self.rows[r].pages()[p]))
            .collect()
    }
}

impl BrowseResult {
    pub(super) fn restore(conn: &Connection, slot: u8, snapshot: &Arc<Snapshot>) -> Option<Self> {
        type Stored = (Vec<BrowseRow>, HashMap<String, Vec<Source>>);
        let (rows, duplicates) = wall_index::read::<Stored>(conn, slot, &snapshot.wall_proof)?;
        let providers = snapshot
            .providers
            .iter()
            .map(|p| {
                if p.registration.unavailable.is_none() {
                    ProviderMatch::Live
                } else {
                    ProviderMatch::Outside
                }
            })
            .collect();
        let mut result = Self::new(snapshot.clone(), providers, rows);
        result.duplicates = Some(Arc::new(duplicates));
        Some(result)
    }

    pub(super) fn store(&self, conn: &Connection, slot: u8) {
        if let Some(duplicates) = &self.duplicates {
            wall_index::write(
                conn,
                slot,
                &self.snapshot.wall_proof,
                &(&self.rows, duplicates.as_ref()),
            );
            return;
        }
        let duplicates: HashMap<_, _> = self
            .snapshot
            .by_sha256()
            .iter()
            .filter(|(_, entries)| entries.len() > 1)
            .collect();
        wall_index::write(
            conn,
            slot,
            &self.snapshot.wall_proof,
            &(&self.rows, duplicates),
        )
    }
}
