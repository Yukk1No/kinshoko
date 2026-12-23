//! 分享包里的智能文件夹：`content.json` 的 `smartFolders`，根清单里是可选段（ADR-0021），
//! 不认识它的版本跳过这一段、照常导入图片。
//!
//! 条件里的标签换成可移植定义的 id（定义随段带上），文件夹用包内 id；导出前已经失效的引用写成
//! [`INVALID`]，导入后仍然失效。标签分组是应用级的，不进分享包：导出时展开成当时的标签。
//! 用到文字项或来源链接项的智能文件夹，在这次不带备注或来源链接时连同依赖这些条件的范围一起省略。

use super::*;
use crate::library::smart_folders::{StoredSmartFolder, bound_definition, references, stored};
use crate::library::{Library, SmartFolderReferenceKind, SmartFolderScope as Scope};
use crate::portable_tags::PortableTagDefinition;
use crate::search::{SearchInput, TermInput};
use crate::tag_catalog::{CatalogGroupDefinition, CatalogInspection, content_definition};
use std::collections::{BTreeMap, BTreeSet, HashMap};

/// 根清单里的段名。不认识它的版本会在预览里列出这个名字。
pub(super) const SECTION: &str = "smartFolders";
const LOCATION_VERSION: u32 = 2;
const SCOPE_VERSION: u32 = 3;
/// 导出前就已失效的标签或文件夹引用。它不是合法的定义 id，也不会是文件夹 id。
const INVALID: &str = "";

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct WireSection {
    version: u32,
    /// 条件里引用到的标签定义，各一份。
    tags: Vec<PortableTagDefinition>,
    folders: Vec<SharedSmartFolder>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct SharedSmartFolder {
    id: String,
    name: String,
    parent_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    folder_id: Option<String>,
    ord: u32,
    #[serde(skip_serializing_if = "Option::is_none")]
    scope: Option<WireScope>,
    query: serde_json::Value,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase", deny_unknown_fields)]
enum WireScope {
    Library {},
    Folder { id: String },
    SmartFolder { id: String },
    MissingFolder {},
    MissingSmartFolder {},
}

pub(super) struct SharedSmartFolders {
    tags: Vec<PortableTagDefinition>,
    folders: Vec<StoredSmartFolder>,
}

fn legacy_scope(parent: Option<&str>, ordinary: Option<&str>) -> WireScope {
    match (parent, ordinary) {
        (Some(id), _) => WireScope::SmartFolder { id: id.into() },
        (_, Some(id)) => WireScope::Folder { id: id.into() },
        _ => WireScope::Library {},
    }
}

// Visit a package relation in dependency order. No recursion or per-row path copies.
fn dependency_order<'a>(edges: &HashMap<&'a str, Option<&'a str>>) -> Option<Vec<&'a str>> {
    let mut done = BTreeSet::new();
    let mut order = Vec::new();
    for &start in edges.keys() {
        let mut path = Vec::new();
        let mut at = Some(start);
        while let Some(id) = at {
            if !done.insert(id) {
                break;
            }
            path.push(id);
            at = *edges.get(id)?;
        }
        if let Some(id) = at
            && path.contains(&id)
        {
            return None;
        }
        order.extend(path.into_iter().rev());
    }
    Some(order)
}

// Follow every active scope edge even when a later target is missing.
// A broken chain still carries its upstream private conditions.
fn needs(folders: &[StoredSmartFolder]) -> Result<HashMap<&str, SmartFolderNeeds>, Error> {
    let by_id: HashMap<_, _> = folders.iter().map(|f| (f.id.as_str(), f)).collect();
    let edges: HashMap<_, _> = folders
        .iter()
        .map(|f| {
            let target = match &f.scope {
                Scope::SmartFolder { id } if by_id.contains_key(id.as_str()) => Some(id.as_str()),
                _ => None,
            };
            (f.id.as_str(), target)
        })
        .collect();
    let mut total = HashMap::new();
    for id in dependency_order(&edges).ok_or(Error::SmartFolderScopeCycle)? {
        let folder = by_id[id];
        let mut needs: SmartFolderNeeds = edges[id].map(|target| total[target]).unwrap_or_default();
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
        total.insert(id, needs);
    }
    Ok(total)
}

/// 导出前预览：每个要带上备注或来源链接才能带上的智能文件夹一项。
pub(super) fn preview(conn: &rusqlite::Connection) -> Result<Vec<SmartFolderNeeds>, Error> {
    let folders = stored(conn)?;
    let needs = needs(&folders)?;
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
    let needs = needs(&all)?;
    let mut children: BTreeMap<_, Vec<_>> = BTreeMap::new();
    for row in &all {
        children
            .entry(row.parent_id.as_deref())
            .or_default()
            .push(row);
    }
    // Depth-first tree order lets a retained child occupy its omitted parent's slot.
    let mut kept: BTreeMap<_, Vec<_>> = BTreeMap::new();
    let mut stack: Vec<_> = children
        .remove(&None)
        .unwrap_or_default()
        .into_iter()
        .rev()
        .map(|row| (row, None, row.folder_id.as_deref()))
        .collect();
    while let Some((row, parent, ordinary)) = stack.pop() {
        let required = needs[row.id.as_str()];
        let omit = (required.notes && !options.include_notes)
            || (required.source_links && !options.include_source_links);
        let destination = if omit {
            (parent, ordinary)
        } else {
            kept.entry((parent, ordinary)).or_default().push(row);
            (Some(row.id.as_str()), None)
        };
        if let Some(nested) = children.remove(&Some(row.id.as_str())) {
            stack.extend(
                nested
                    .into_iter()
                    .rev()
                    .map(|child| (child, destination.0, destination.1)),
            );
        }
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
    let mut version = 1;
    for ((parent, ordinary), siblings) in kept {
        if ordinary.is_some() {
            version = version.max(LOCATION_VERSION);
        }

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
            let scope = match &folder.scope {
                Scope::Library => WireScope::Library {},
                Scope::Folder { id } if folder_ids.contains(id.as_str()) => {
                    WireScope::Folder { id: id.clone() }
                }
                Scope::Folder { .. } => WireScope::MissingFolder {},
                Scope::SmartFolder { id } if needs.contains_key(id.as_str()) => {
                    WireScope::SmartFolder { id: id.clone() }
                }
                Scope::SmartFolder { .. } => WireScope::MissingSmartFolder {},
            };
            if scope != legacy_scope(parent, ordinary) {
                version = SCOPE_VERSION;
            }
            shared.push(SharedSmartFolder {
                id: folder.id.clone(),
                name: folder.name.clone(),
                parent_id: parent.map(str::to_owned),
                folder_id: ordinary.map(str::to_owned),
                ord: ord as u32,
                scope: Some(scope),
                query: serde_json::to_value(query).map_err(Error::SmartFolderQuery)?,
            });
        }
    }
    if version < SCOPE_VERSION {
        for row in &mut shared {
            row.scope = None;
        }
    }
    serde_json::to_value(WireSection {
        version,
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
    if version > u64::from(SCOPE_VERSION) {
        return Ok(None);
    }
    if version == 0 {
        return Err(damaged("smartFolders: 段版本无效"));
    }
    let section: WireSection = serde_json::from_value(value.clone())
        .map_err(|_| damaged("smartFolders: invalid structure"))?;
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
    if parents.keys().any(|id| id.trim().is_empty()) || parents.len() != section.folders.len() {
        return Err(damaged("smartFolders: 智能文件夹重复"));
    }
    if dependency_order(&parents).is_none() {
        return Err(damaged("smartFolders: invalid placement"));
    }
    let mut scopes = HashMap::new();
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
        let wire = match (&folder.scope, section.version) {
            (Some(scope), SCOPE_VERSION) => scope.clone(),
            (None, 1 | LOCATION_VERSION) => {
                legacy_scope(folder.parent_id.as_deref(), folder.folder_id.as_deref())
            }
            _ => return Err(damaged("smartFolders: scope and version disagree")),
        };
        let scope = match wire {
            WireScope::Library {} => Scope::Library,
            WireScope::Folder { id }
                if !id.trim().is_empty() && package_folders.contains(id.as_str()) =>
            {
                Scope::Folder { id }
            }
            WireScope::SmartFolder { id } if parents.contains_key(id.as_str()) => {
                Scope::SmartFolder { id }
            }
            WireScope::MissingFolder {} => Scope::Folder { id: INVALID.into() },
            WireScope::MissingSmartFolder {} => Scope::SmartFolder { id: INVALID.into() },
            _ => return Err(damaged("smartFolders: unknown scope target")),
        };
        scopes.insert(folder.id.as_str(), scope);
    }
    let mut edges = HashMap::new();
    for (&id, scope) in &scopes {
        let target = match scope {
            Scope::SmartFolder { id } if id != INVALID => Some(id.as_str()),
            _ => None,
        };
        edges.insert(id, target);
    }
    if dependency_order(&edges).is_none() {
        return Err(damaged("smartFolders: scope cycle"));
    }
    let mut saved = Vec::new();
    for folder in &section.folders {
        let Ok(mut query) = serde_json::from_value::<SearchInput>(folder.query.clone()) else {
            return Ok(None);
        };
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
        saved.push(StoredSmartFolder {
            id: folder.id.clone(),
            name: folder.name.clone(),
            parent_id: folder.parent_id.clone(),
            folder_id: folder.folder_id.clone(),
            ord: folder.ord,
            scope: scopes[folder.id.as_str()].clone(),
            query,
        });
    }
    Ok(Some(SharedSmartFolders {
        tags: section.tags,
        folders: saved,
    }))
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
        library.insert_shared_smart_folders(self.folders, self.tags, folders)
    }
}
