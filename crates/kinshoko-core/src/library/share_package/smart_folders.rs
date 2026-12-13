//! 分享包里的智能文件夹：`content.json` 的 `smartFolders`，根清单里是可选段（ADR-0021），
//! 不认识它的版本跳过这一段、照常导入图片。
//!
//! 条件里的标签换成可移植定义的 id（定义随段带上），文件夹用包内 id；导出前已经失效的引用写成
//! [`INVALID`]，导入后仍然失效。标签分组是应用级的，不进分享包：导出时展开成当时的标签。
//! 用到文字项或来源链接项的智能文件夹，在这次不带备注或来源链接时整个不带，连同下面各级。

use super::*;
use crate::library::smart_folders::{StoredSmartFolder, bound_definition, references, stored};
use crate::library::{Library, SmartFolderReferenceKind};
use crate::portable_tags::PortableTagDefinition;
use crate::search::{SearchInput, TermInput};
use crate::tag_catalog::{CatalogGroupDefinition, CatalogInspection, content_definition};
use std::collections::{BTreeMap, BTreeSet, HashMap};

/// 根清单里的段名。不认识它的版本会在预览里列出这个名字。
pub(super) const SECTION: &str = "smartFolders";
const LOCATION_VERSION: u32 = 2;
/// 导出前就已失效的标签或文件夹引用。它不是合法的定义 id，也不会是文件夹 id。
const INVALID: &str = "";

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct SharedSmartFolders {
    version: u32,
    /// 条件里引用到的标签定义，各一份。
    tags: Vec<PortableTagDefinition>,
    folders: Vec<SharedSmartFolder>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct SharedSmartFolder {
    id: String,
    name: String,
    parent_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    folder_id: Option<String>,
    ord: u32,
    query: SearchInput,
}

/// 智能文件夹要原样带上，这次导出得带上什么：自己的条件和上面各级的条件都算，
/// 因为子智能文件夹只在上一级的结果里再筛。
fn needs(folders: &[StoredSmartFolder]) -> HashMap<&str, SmartFolderNeeds> {
    let own: HashMap<&str, (Option<&str>, SmartFolderNeeds)> = folders
        .iter()
        .map(|folder| {
            let mut needs = SmartFolderNeeds::default();
            for term in folder.query.conditions.iter().flat_map(|c| &c.any) {
                match term {
                    // 文字项也查备注与来源链接（image_fts）。
                    TermInput::Text { text, .. } if !text.trim().is_empty() => {
                        needs.notes = true;
                        needs.source_links = true;
                    }
                    TermInput::SourceLink { text } if !text.trim().is_empty() => {
                        needs.source_links = true;
                    }
                    _ => {}
                }
            }
            (folder.id.as_str(), (folder.parent_id.as_deref(), needs))
        })
        .collect();
    own.keys()
        .map(|&id| {
            let mut total = SmartFolderNeeds::default();
            let mut next = Some(id);
            // 活动的智能文件夹没有环；步数上限只防坏数据。
            for _ in 0..=own.len() {
                let Some((parent, needs)) = next.and_then(|id| own.get(id)) else {
                    break;
                };
                total.notes |= needs.notes;
                total.source_links |= needs.source_links;
                next = *parent;
            }
            (id, total)
        })
        .collect()
}

/// 导出前预览：每个要带上备注或来源链接才能带上的智能文件夹一项。
pub(super) fn preview(conn: &rusqlite::Connection) -> Result<Vec<SmartFolderNeeds>, Error> {
    let folders = stored(conn)?;
    let needs = needs(&folders);
    Ok(folders
        .iter()
        .map(|folder| needs[folder.id.as_str()])
        .filter(|needs| needs.notes || needs.source_links)
        .collect())
}

/// 这次导出带上的智能文件夹；一个也不带时是 `None`，包里就没有这一段。
pub(super) fn export(
    conn: &rusqlite::Connection,
    library_id: &str,
    options: ShareExportOptions,
    catalog: Option<&CatalogInspection>,
    groups: &[CatalogGroupDefinition],
    images: &[ShareImage],
    folders: &[ShareFolder],
) -> Result<Option<serde_json::Value>, Error> {
    let all = stored(conn)?;
    let needs = needs(&all);
    let mut kept: BTreeMap<_, Vec<_>> = BTreeMap::new();
    for folder in &all {
        let needs = needs[folder.id.as_str()];
        if (needs.notes && !options.include_notes)
            || (needs.source_links && !options.include_source_links)
        {
            continue;
        }
        kept.entry((folder.parent_id.as_deref(), folder.folder_id.as_deref()))
            .or_default()
            .push(folder);
    }
    if kept.is_empty() {
        return Ok(None);
    }
    // 定义先取包里图片上同一个本库标签用的那份，导入后智能文件夹与图落到同一个标签。
    // 没有图用它时，统一标签目录里这个本库标签当前的对应优先于本库记下的：改过对应但还没
    // 写回资料库时，工作区已经按新的对应读条件（同 `apply_content_definitions`）。
    // 再按 id 取图片标签用的定义，同一个 id 在包里只有一种定义；然后取应用的统一标签目录，
    // 最后取本库记下的定义。
    let image_tags: HashMap<&str, &PortableTagDefinition> = images
        .iter()
        .flat_map(|image| &image.snapshot.tags)
        .filter_map(|tag| Some((tag.local_tag_id.as_deref()?, tag.definition.as_ref()?)))
        .collect();
    let image_definitions: HashMap<&str, &PortableTagDefinition> = images
        .iter()
        .flat_map(|image| &image.snapshot.tags)
        .filter_map(|tag| tag.definition.as_ref())
        .map(|definition| (definition.id.as_str(), definition))
        .collect();
    let definition_of = |id: &str, fallback: Option<PortableTagDefinition>| {
        image_definitions
            .get(id)
            .map(|definition| (*definition).clone())
            .or_else(|| {
                catalog
                    .and_then(|catalog| catalog.tags.iter().find(|tag| tag.id == id))
                    .map(content_definition)
            })
            .or(fallback)
    };
    let folder_ids: BTreeSet<&str> = folders.iter().map(|folder| folder.id.as_str()).collect();
    let mut tags: BTreeMap<String, PortableTagDefinition> = BTreeMap::new();
    let mut shared = Vec::new();
    for siblings in kept.values_mut() {
        siblings.sort_by_key(|folder| folder.ord);
        for (ord, folder) in siblings.iter().enumerate() {
            let mut query = folder.query.clone();
            references(&mut query, |kind, id| {
                if kind == SmartFolderReferenceKind::Folder {
                    if !folder_ids.contains(id.as_str()) {
                        *id = INVALID.into();
                    }
                    return Ok(());
                }
                match bound_definition(conn, id)? {
                    Some(bound) => {
                        let definition = match image_tags.get(id.as_str()) {
                            Some(definition) => (*definition).clone(),
                            None => {
                                let shared_id = catalog
                                    .and_then(|catalog| {
                                        catalog.mappings.iter().find(|mapping| {
                                            mapping.library_id == library_id
                                                && mapping.local_tag_id == *id
                                        })
                                    })
                                    .map_or_else(|| bound.id.clone(), |m| m.catalog_id.clone());
                                definition_of(&shared_id, Some(bound))
                                    .expect("a fallback definition is present")
                            }
                        };
                        id.clone_from(&definition.id);
                        tags.entry(definition.id.clone()).or_insert(definition);
                    }
                    None => *id = INVALID.into(),
                }
                Ok(())
            })?;
            for condition in &mut query.conditions {
                condition.any = std::mem::take(&mut condition.any)
                    .into_iter()
                    .flat_map(|term| {
                        let TermInput::Group { id } = term else {
                            return vec![term];
                        };
                        // 分组里的标签在这一刻的样子；分组删掉了就什么都不剩，和读取时一样谁都不满足。
                        groups
                            .iter()
                            .find(|group| group.id == id)
                            .map(|group| group.members.as_slice())
                            .unwrap_or_default()
                            .iter()
                            .filter_map(|member| definition_of(member, None))
                            .map(|definition| {
                                let id = definition.id.clone();
                                tags.entry(id.clone()).or_insert(definition);
                                TermInput::Tag {
                                    id,
                                    dismissed: Vec::new(),
                                }
                            })
                            .collect()
                    })
                    .collect();
            }
            shared.push(SharedSmartFolder {
                id: folder.id.clone(),
                name: folder.name.clone(),
                parent_id: folder.parent_id.clone(),
                folder_id: folder.folder_id.clone(),
                ord: ord as u32,
                query,
            });
        }
    }
    serde_json::to_value(SharedSmartFolders {
        // A v1 reader would silently widen a located root to the entire library.
        version: if shared.iter().any(|folder| folder.folder_id.is_some()) {
            LOCATION_VERSION
        } else {
            1
        },
        tags: tags.into_values().collect(),
        folders: shared,
    })
    .map(Some)
    .map_err(Error::SmartFolderQuery)
}

/// 读包里的这一段并核对结构。段版本比这个程序新，或内容读不懂（例如以后的条件项），
/// 都是 `None`：照 ADR-0021 跳过这一段，图照常导入。
// 不上界面：detail 只进日志，界面只显示「图库文件已损坏」
pub(super) fn parse(
    value: &serde_json::Value,
    folders: &[ShareFolder],
) -> Result<Option<SharedSmartFolders>, SharePackageError> {
    let version = value
        .get("version")
        .and_then(serde_json::Value::as_u64)
        .ok_or_else(|| damaged("smartFolders: 段版本无效"))?;
    if version > u64::from(LOCATION_VERSION) {
        return Ok(None);
    }
    if version == 0 {
        return Err(damaged("smartFolders: 段版本无效"));
    }
    let Ok(section) = serde_json::from_value::<SharedSmartFolders>(value.clone()) else {
        return Ok(None);
    };
    let mut tags = BTreeSet::new();
    for definition in &section.tags {
        definition
            .validate()
            .map_err(|e| damaged(format!("smartFolders: 标签定义无效：{e:?}")))?;
        if !tags.insert(definition.id.as_str()) {
            return Err(damaged("smartFolders: 标签定义重复"));
        }
    }
    let package_folders: BTreeSet<&str> = folders.iter().map(|folder| folder.id.as_str()).collect();
    let parents: HashMap<&str, Option<&str>> = section
        .folders
        .iter()
        .map(|folder| (folder.id.as_str(), folder.parent_id.as_deref()))
        .collect();
    if parents.len() != section.folders.len() {
        return Err(damaged("smartFolders: 智能文件夹重复"));
    }
    for folder in &section.folders {
        if let Some(id) = &folder.folder_id
            && (section.version < LOCATION_VERSION
                || folder.parent_id.is_some()
                || !package_folders.contains(id.as_str()))
        {
            return Err(damaged("smartFolders: 所在文件夹无效"));
        }
        if folder.name.trim().is_empty() {
            return Err(damaged("smartFolders: 名称为空"));
        }
        // 每一级上级都要在包里，并且走得到顶层。
        let mut next = folder.parent_id.as_deref();
        let mut steps = 0;
        while let Some(parent) = next {
            steps += 1;
            if steps > parents.len() {
                return Err(damaged("smartFolders: 层级有环"));
            }
            next = *parents
                .get(parent)
                .ok_or_else(|| damaged("smartFolders: 上级不在包里"))?;
        }
        let mut query = folder.query.clone();
        let mut valid = true;
        references(&mut query, |kind, id| {
            valid &= id == INVALID
                || match kind {
                    SmartFolderReferenceKind::Folder => package_folders.contains(id.as_str()),
                    _ => tags.contains(id.as_str()),
                };
            Ok(())
        })
        .map_err(SharePackageError::Library)?;
        let groups = query
            .conditions
            .iter()
            .flat_map(|condition| &condition.any)
            .any(|term| matches!(term, TermInput::Group { .. }));
        if !valid || groups {
            return Err(damaged("smartFolders: 条件引用无效"));
        }
    }
    Ok(Some(section))
}

impl SharedSmartFolders {
    pub(super) fn tags(&self) -> &[PortableTagDefinition] {
        &self.tags
    }

    /// 在新图库里建出这些智能文件夹；`folders` 是包内文件夹 id 到新 id 的对应。
    pub(super) fn import(
        self,
        library: &Library,
        folders: HashMap<String, String>,
    ) -> Result<(), Error> {
        library.insert_shared_smart_folders(
            self.folders
                .into_iter()
                .map(|folder| StoredSmartFolder {
                    id: folder.id,
                    name: folder.name,
                    parent_id: folder.parent_id,
                    folder_id: folder.folder_id,
                    ord: folder.ord,
                    query: folder.query,
                })
                .collect(),
            self.tags,
            folders,
        )
    }
}
