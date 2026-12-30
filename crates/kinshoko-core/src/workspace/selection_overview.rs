//! 详情面板的两处汇总：选中几张时它们共有与部分有的标签、文件夹、分级；没有选中时的常用标签。
use super::*;
use crate::library::ContentRating;

/// 一次最多给出多少个标签：详情面板放不下更多，超出的是张数最少的。
const TAG_LIMIT: usize = 60;

/// 一个标签有几张。
#[derive(Debug, Clone, PartialEq, Serialize, TS)]
#[ts(export)]
pub struct TagTally {
    pub tag: TagLabel,
    pub count: u32,
}

/// 一个标签在选中的图里有几张。
#[derive(Debug, Clone, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct SelectionTag {
    pub tag: TagLabel,
    pub count: u32,
    /// 选中的图上算作这个标签的全部本库标签；否决、改回自动要对每一个都做，才和张数说的是同一件事。
    pub local_ids: Vec<String>,
}

/// 一个文件夹里直接放着选中的几张。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct FolderTally {
    pub folder_id: String,
    pub count: u32,
}

/// 选中的图里某一档有效分级有几张；还没有分级时 `rating` 为空。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[ts(export)]
pub struct RatingTally {
    pub rating: Option<ContentRating>,
    pub count: u32,
}

/// 同一资料库里选中的几张图的汇总，各项都按张数从多到少。
#[derive(Debug, Clone, PartialEq, Serialize, TS)]
#[ts(export)]
pub struct SelectionOverview {
    pub tags: Vec<SelectionTag>,
    pub folders: Vec<FolderTally>,
    pub ratings: Vec<RatingTally>,
}

fn ranked<K: Ord>(tally: BTreeMap<K, u32>) -> Vec<(K, u32)> {
    let mut list: Vec<_> = tally.into_iter().collect();
    list.sort_by_key(|(_, count)| std::cmp::Reverse(*count));
    list
}

impl Workspace {
    /// 标签 id 是 `library_id` 这个资料库的，可以直接用来整理。同一个统一标签的几个本库标签
    /// 在一张图上只算一次。有一张看不见时与单张详情一样报 [`Error::UnknownImage`]。
    #[allow(clippy::too_many_arguments)]
    pub fn selection_overview(
        &mut self,
        device: &DeviceLibraries,
        catalog: &mut TagCatalog,
        safe_mode: &crate::safe_mode::SafeModeState,
        library_id: &str,
        image_ids: &[String],
        lang: &str,
    ) -> Result<SelectionOverview, CatalogError> {
        let lens = safe_mode.lens();
        let safe = lens.on();
        let (snapshot, index) = self.snapshot_for_library(device, catalog, library_id)?;
        let provider = &snapshot.providers[index];
        let mut ids = image_ids.to_vec();
        ids.sort_unstable();
        ids.dedup();
        let mut folders = BTreeMap::<&str, u32>::new();
        let mut ratings = BTreeMap::<Option<ContentRating>, u32>::new();
        for id in &ids {
            let image = snapshot.visible_image(provider, id, safe)?;
            for folder in &image.folders {
                *folders.entry(folder).or_default() += 1;
            }
            *ratings.entry(image.effective_rating()).or_default() += 1;
        }
        let library = device.resolve(library_id, safe)?;
        let rows = provider.tag_rows(&library, &ids)?;
        let shared = snapshot.tag_key(library_id, safe);
        // Keep the membership dictionary alive so every tally borrows its IDs.
        let mut tally = BTreeMap::new();
        let mut locals = BTreeMap::new();
        for (id, row) in ids.iter().zip(&rows) {
            for local in row {
                let key = shared(local).unwrap_or(local);
                let (_, last, names) = locals.entry(key).or_insert((id, None, BTreeSet::new()));
                names.insert(local);
                if last.replace(id) != Some(id) {
                    *tally.entry(key).or_default() += 1;
                }
            }
        }
        let mut top = ranked(tally);
        top.truncate(TAG_LIMIT);
        let mut labels = BTreeMap::<String, TagLabel>::new();
        for &(key, _) in &top {
            if labels.contains_key(key) {
                continue;
            }
            let read = catalog.resolved_image_tags(&library, locals[key].0, lang, false)?;
            for entry in read.image.tags {
                let owner = shared(&entry.tag.id).unwrap_or(&entry.tag.id).to_owned();
                labels.entry(owner).or_insert(entry.tag);
            }
        }
        let tags = top
            .into_iter()
            .filter_map(|(key, count)| {
                let local_ids = locals.remove(key)?.2.into_iter().cloned().collect();
                labels.remove(key).map(|tag| SelectionTag {
                    tag,
                    count,
                    local_ids,
                })
            })
            .collect();

        lens.confirm(safe_mode).map_err(Error::from)?;
        snapshot.confirm_revision(self.snapshot(device, catalog)?.as_ref())?;
        Ok(SelectionOverview {
            tags,
            folders: ranked(folders)
                .into_iter()
                .map(|(id, count)| FolderTally {
                    folder_id: id.to_owned(),
                    count,
                })
                .collect(),
            ratings: ranked(ratings)
                .into_iter()
                .map(|(rating, count)| RatingTally { rating, count })
                .collect(),
        })
    }

    /// 全部图片里张数最多的一般标签。标签 id 是统一标签的，可以直接拿去查找。
    pub fn top_tags(
        &mut self,
        device: &DeviceLibraries,
        catalog: &mut TagCatalog,
        lang: &str,
        limit: usize,
        safe: bool,
    ) -> Result<Vec<TagTally>, CatalogError> {
        let snapshot = self.snapshot(device, catalog)?;
        let mut tags = vocabulary::global_vocabulary(&snapshot, safe)
            .tags
            .iter()
            .filter(|tag| tag.count > 0 && tag.namespace == crate::library::TagNamespace::General)
            .collect::<Vec<_>>();
        tags.sort_by(|a, b| b.count.cmp(&a.count).then_with(|| a.id.cmp(&b.id)));
        Ok(tags
            .into_iter()
            .take(limit)
            .map(|tag| TagTally {
                tag: crate::library::display_label(
                    &tag.id,
                    tag.namespace,
                    &tag.names,
                    &tag.external,
                    lang,
                ),
                count: tag.count,
            })
            .collect())
    }
}
