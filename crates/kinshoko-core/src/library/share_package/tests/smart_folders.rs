//! 分享包里的智能文件夹：往返换 id、不带备注或来源链接时整个不带、旧版跳过这一段。

use super::*;
use crate::library::SmartFolderEdit;
use crate::library::SmartFolderScope;
use crate::library::{SmartFolderReferenceKind, TagEdit, TagNamespace, TagRef};
use crate::search::{ConditionInput, SearchInput, TermInput};
use crate::tag_catalog::{CatalogCorrection, CatalogGroupEdit, TagCatalog};

fn import_png(library: &Library, path: &Path, rgb: [u8; 3]) -> String {
    png(path, rgb);
    library
        .import(ImportSource {
            paths: vec![path.to_path_buf()],
        })
        .wait()
        .items[0]
        .outcome
        .image_id()
        .unwrap()
        .to_owned()
}

fn tag(library: &Library, image: &str, name: &str) -> String {
    library
        .edit_tags(
            &[image.to_owned()],
            &[TagEdit::Add {
                tag: TagRef::Named {
                    namespace: TagNamespace::General,
                    name: name.into(),
                    lang: "zh-CN".into(),
                },
            }],
        )
        .unwrap();
    library.vocabulary().unwrap().tags[0].id.clone()
}

fn shared(catalog: &mut TagCatalog, library: &Library, local: &str) -> String {
    catalog
        .synchronize(library)
        .unwrap()
        .mappings
        .into_iter()
        .find(|m| m.library_id == library.info().id && m.local_tag_id == local)
        .unwrap()
        .catalog_id
}

fn one(any: Vec<TermInput>) -> ConditionInput {
    ConditionInput { any, negate: false }
}

fn export(library: &Library, out: &Path, options: ShareExportOptions, catalog: &TagCatalog) {
    library
        .export_share_package(
            out,
            options,
            Some(&catalog.inspect().unwrap()),
            &catalog.group_definitions().unwrap(),
            VolumeLimits::default(),
            &mut tick,
        )
        .unwrap();
}

#[test]
fn a_round_trip_keeps_conditions_with_the_receivers_ids() {
    let (dir, library, image) = fixture();
    let local_white = tag(&library, &image, "白");
    let folder = library.create_folder("姿势", None).unwrap();
    library
        .edit(
            std::slice::from_ref(&image),
            &[Edit::AddToFolder {
                folder_id: folder.clone(),
            }],
        )
        .unwrap();
    let gone = library.create_folder("删掉的", None).unwrap();
    // 只在别的图库里有的标签：分享包里没有用它的图。
    let other = Library::create(&dir.path().join("other"), "别的").unwrap();
    let other_image = import_png(&other, &dir.path().join("other.png"), [200, 10, 10]);
    let local_black = tag(&other, &other_image, "黑");

    let mut catalog = TagCatalog::open(&dir.path().join("app")).unwrap();
    let white = shared(&mut catalog, &library, &local_white);
    let black = shared(&mut catalog, &other, &local_black);
    let group = catalog.create_group("颜色", None).unwrap();
    let mut vocabulary = library.vocabulary().unwrap();
    vocabulary.tags.extend(other.vocabulary().unwrap().tags);
    for tag in &mut vocabulary.tags {
        tag.id = if tag.id == local_white {
            white.clone()
        } else {
            black.clone()
        };
    }
    catalog
        .edit_group(
            &CatalogGroupEdit::AddMembers {
                group_id: group.clone(),
                tag_ids: vec![white.clone(), black.clone()],
            },
            &vocabulary,
        )
        .unwrap();
    let parent_input = SearchInput {
        conditions: vec![
            one(vec![TermInput::Tag {
                id: white.clone(),
                dismissed: vec![black.clone()],
            }]),
            one(vec![
                TermInput::Folder { id: folder.clone() },
                TermInput::Folder { id: gone.clone() },
            ]),
            ConditionInput {
                any: vec![TermInput::Group { id: group }],
                negate: true,
            },
            one(vec![TermInput::Collected {
                after: Some(1),
                before: None,
                within_days: None,
            }]),
        ],
        exact: true,
    };
    let parent = library
        .create_smart_folder(
            SmartFolderEdit {
                name: "人物".into(),
                parent: None,
                containing_folder_id: Some(folder.clone()),
                scope: SmartFolderScope::Folder { id: folder.clone() },
                query: parent_input,
            },
            catalog.inspect().unwrap(),
        )
        .unwrap();
    let child_input = SearchInput {
        conditions: vec![one(vec![TermInput::Collected {
            after: None,
            before: None,
            within_days: Some(7),
        }])],
        exact: false,
    };
    library
        .create_smart_folder(
            SmartFolderEdit {
                name: "最近".into(),
                parent: Some(parent.clone()),
                containing_folder_id: None,
                scope: SmartFolderScope::SmartFolder { id: parent.clone() },
                query: child_input.clone(),
            },
            catalog.inspect().unwrap(),
        )
        .unwrap();
    library.delete_folder(&gone).unwrap();

    let out = dir.path().join("分享.ksk");
    export(&library, &out, ShareExportOptions::default(), &catalog);
    let reader = PackageReader::open(&out).unwrap();
    let content: serde_json::Value =
        serde_json::from_slice(&reader.read(CONTENT, CONTENT_LIMIT).unwrap()).unwrap();
    assert_eq!(content["smartFolders"]["version"], 2);
    let restored = Library::create(&dir.path().join("restored"), "角色参考 2").unwrap();
    import_share_package(
        &out,
        &restored,
        Some(&catalog.inspect().unwrap()),
        &mut tick,
    )
    .unwrap();

    // 图片与智能文件夹按同一份定义落到同一个本库标签；只在条件里用到的标签登记成没有图的标签。
    let tags = restored.vocabulary().unwrap().tags;
    assert_eq!(tags.len(), 2, "{tags:?}");
    let local_white_copy = &tags.iter().find(|tag| tag.count == 1).unwrap().id;
    let saved = restored.smart_folders().unwrap();
    let parent_copy = saved.iter().find(|f| f.name == "人物").unwrap();
    let child_copy = saved.iter().find(|f| f.name == "最近").unwrap();
    assert_ne!(parent_copy.id, parent);
    assert_eq!(
        child_copy.parent_id.as_deref(),
        Some(parent_copy.id.as_str())
    );
    assert_eq!(child_copy.query, child_input);
    let raw: String = rusqlite::Connection::open(restored.info().root.join("library.sqlite"))
        .unwrap()
        .query_row(
            "SELECT query FROM smart_folder WHERE id=?1",
            [&parent_copy.id],
            |row| row.get(0),
        )
        .unwrap();
    let raw: serde_json::Value = serde_json::from_str(&raw).unwrap();
    assert_eq!(
        &raw["conditions"][0]["any"][0]["id"],
        local_white_copy.as_str()
    );

    // 删掉的文件夹导出前就失效，导入后仍然失效；分组展开成导出时的标签。
    assert_eq!(parent_copy.invalid_references.len(), 1);
    let invalid = &parent_copy.invalid_references[0];
    assert_eq!(
        (invalid.condition, invalid.term, invalid.kind),
        (1, 1, SmartFolderReferenceKind::Folder)
    );
    restored.set_safe_mode(false);
    let detail = restored
        .browse(&crate::library::BrowseQuery {
            scope: Default::default(),
            conditions: Default::default(),
            cursor: None,
            limit: 10,
            thumbnail_px: 128,
        })
        .unwrap();
    let folder_copy = restored.image(&detail.cards[0].id).unwrap().folders[0]
        .id
        .clone();
    assert_ne!(folder_copy, folder);
    assert_eq!(parent_copy.folder_id.as_ref(), Some(&folder_copy));
    let expected = SearchInput {
        conditions: vec![
            one(vec![TermInput::Tag {
                id: white.clone(),
                dismissed: vec![black.clone()],
            }]),
            one(vec![
                TermInput::Folder { id: folder_copy },
                TermInput::Folder {
                    id: invalid.id.clone(),
                },
            ]),
            ConditionInput {
                any: vec![
                    TermInput::Tag {
                        id: white,
                        dismissed: vec![],
                    },
                    TermInput::Tag {
                        id: black,
                        dismissed: vec![],
                    },
                ],
                negate: true,
            },
            one(vec![TermInput::Collected {
                after: Some(1),
                before: None,
                within_days: None,
            }]),
        ],
        exact: true,
    };
    assert_eq!(parent_copy.query, expected);
}

#[test]
fn smart_folders_that_use_left_out_notes_or_links_stay_out() {
    let (dir, library, _) = fixture();
    let catalog = TagCatalog::open(&dir.path().join("app")).unwrap();
    let create = |name: &str, parent: Option<&str>, any: Vec<TermInput>| {
        let input = SearchInput {
            conditions: if any.is_empty() {
                vec![]
            } else {
                vec![one(any)]
            },
            exact: false,
        };
        library
            .create_smart_folder(
                SmartFolderEdit {
                    name: name.into(),
                    parent: parent.map(str::to_owned),
                    containing_folder_id: None,
                    scope: parent.map_or(SmartFolderScope::Library, |id| {
                        SmartFolderScope::SmartFolder { id: id.to_owned() }
                    }),
                    query: input,
                },
                catalog.inspect().unwrap(),
            )
            .unwrap()
    };
    let text = create(
        "文字",
        None,
        vec![TermInput::Text {
            text: "草图".into(),
            dismissed: vec![],
        }],
    );
    create("文字下", Some(&text), vec![]);
    create(
        "链接",
        None,
        vec![TermInput::SourceLink {
            text: "pixiv".into(),
        }],
    );
    create(
        "普通",
        None,
        vec![TermInput::Collected {
            after: None,
            before: None,
            within_days: Some(3),
        }],
    );

    let mut needs = library.share_export_preview().unwrap().smart_folder_needs;
    needs.sort_by_key(|needs| (needs.notes, needs.source_links));
    let both = SmartFolderNeeds {
        notes: true,
        source_links: true,
    };
    let links = SmartFolderNeeds {
        notes: false,
        source_links: true,
    };
    assert_eq!(needs, [links, both, both]);

    for (index, (include_notes, include_source_links, expected)) in [
        (true, true, vec![("文字", 0), ("链接", 1), ("普通", 2)]),
        (false, true, vec![("链接", 0), ("普通", 1)]),
        (true, false, vec![("普通", 0)]),
    ]
    .into_iter()
    .enumerate()
    {
        let out = dir.path().join(format!("{index}.ksk"));
        let options = ShareExportOptions {
            include_notes,
            include_source_links,
        };
        export(&library, &out, options, &catalog);
        let restored =
            Library::create(&dir.path().join(format!("restored-{index}")), "副本").unwrap();
        import_share_package(&out, &restored, None, &mut tick).unwrap();
        let saved = restored.smart_folders().unwrap();
        let mut roots = saved
            .iter()
            .filter(|f| f.parent_id.is_none())
            .map(|f| (f.name.as_str(), f.ord))
            .collect::<Vec<_>>();
        roots.sort_by_key(|root| root.1);
        assert_eq!(roots, expected, "{options:?}");
        assert_eq!(
            saved.iter().any(|f| f.name == "文字下"),
            include_notes && include_source_links
        );
    }
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
#[allow(dead_code)]
struct ContentBeforeSmartFolders {
    content_version: u32,
    library_id: String,
    library_name: String,
    exported_at: i64,
    images: Vec<ShareImage>,
    folders: Vec<ShareFolder>,
}

#[test]
fn a_version_without_smart_folders_skips_the_section() {
    let (dir, library, _) = fixture();
    let catalog = TagCatalog::open(&dir.path().join("app")).unwrap();
    let plain = dir.path().join("plain.ksk");
    export(&library, &plain, ShareExportOptions::default(), &catalog);
    let reader = PackageReader::open(&plain).unwrap();
    assert!(
        reader
            .manifest()
            .section(super::super::smart_folders::SECTION)
            .is_none()
    );
    let content: serde_json::Value =
        serde_json::from_slice(&reader.read(CONTENT, CONTENT_LIMIT).unwrap()).unwrap();
    assert!(content.get("smartFolders").is_none());

    library
        .create_smart_folder(
            SmartFolderEdit {
                name: "全部".into(),
                parent: None,
                containing_folder_id: None,
                scope: SmartFolderScope::Library,
                query: SearchInput::default(),
            },
            catalog.inspect().unwrap(),
        )
        .unwrap();
    let out = dir.path().join("分享.ksk");
    export(&library, &out, ShareExportOptions::default(), &catalog);
    // 1.2 的读法：认识 content 与 originals 两段，内容版本 1，内容清单按旧结构读。
    let reader = PackageReader::open(&out).unwrap();
    const BEFORE: [&str; 2] = ["content", "originals"];
    reader.manifest().require(&[], &BEFORE).unwrap();
    assert_eq!(
        reader.manifest().unknown_optional_sections(&BEFORE),
        ["smartFolders"]
    );
    let compatible: serde_json::Value =
        serde_json::from_slice(&reader.read(CONTENT, CONTENT_LIMIT).unwrap()).unwrap();
    assert_eq!(compatible["smartFolders"]["version"], 1);
    let old: ContentBeforeSmartFolders =
        serde_json::from_slice(&reader.read(CONTENT, CONTENT_LIMIT).unwrap()).unwrap();
    assert_eq!(old.content_version, 1);
    assert_eq!(old.images.len(), 1);
    assert!(
        read_share_package(&out)
            .unwrap()
            .skipped_sections
            .is_empty()
    );

    // 以后的段版本，这个版本同样跳过。
    assert!(
        super::super::smart_folders::parse(
            &serde_json::json!({"version": 3, "tags": [], "folders": []}),
            &[]
        )
        .unwrap()
        .is_none()
    );
    // 同一段版本里读不懂的条件项（以后的查找框可能加）也只跳过这一段。
    let unknown_term = serde_json::json!({
        "version": 1,
        "tags": [],
        "folders": [{
            "id": "a", "name": "以后", "parentId": null, "ord": 0,
            "query": {"conditions": [{"any": [{"kind": "colour", "hex": "#fff"}]}]}
        }]
    });
    assert!(
        super::super::smart_folders::parse(&unknown_term, &[])
            .unwrap()
            .is_none()
    );
}

#[test]
fn a_corrected_mapping_counts_before_it_is_written_back() {
    let (dir, library, _) = fixture();
    let other = Library::create(&dir.path().join("other"), "别的").unwrap();
    let other_image = import_png(&other, &dir.path().join("other.png"), [200, 10, 10]);
    let local_black = tag(&other, &other_image, "黑");
    let mut catalog = TagCatalog::open(&dir.path().join("app")).unwrap();
    let black = shared(&mut catalog, &other, &local_black);
    library
        .create_smart_folder(
            SmartFolderEdit {
                name: "黑".into(),
                parent: None,
                containing_folder_id: None,
                scope: SmartFolderScope::Library,
                query: SearchInput {
                    conditions: vec![one(vec![TermInput::Tag {
                        id: black.clone(),
                        dismissed: vec![],
                    }])],
                    exact: true,
                },
            },
            catalog.inspect().unwrap(),
        )
        .unwrap();
    // 只在条件里用到、没有图的本库标签：改对应只存在统一标签目录里，还没写回资料库。
    let condition_only = library
        .tag_definition_dependencies()
        .unwrap()
        .into_iter()
        .find(|binding| binding.definition.id == black)
        .unwrap()
        .local_tag_id;
    let corrected = catalog
        .correct(&library, &condition_only, CatalogCorrection::Separate)
        .unwrap()
        .mappings
        .into_iter()
        .find(|m| m.library_id == library.info().id && m.local_tag_id == condition_only)
        .unwrap()
        .catalog_id;
    assert_ne!(corrected, black);

    let out = dir.path().join("分享.ksk");
    export(&library, &out, ShareExportOptions::default(), &catalog);
    let reader = PackageReader::open(&out).unwrap();
    let content: serde_json::Value =
        serde_json::from_slice(&reader.read(CONTENT, CONTENT_LIMIT).unwrap()).unwrap();
    let section = &content["smartFolders"];
    assert_eq!(
        section["folders"][0]["query"]["conditions"][0]["any"][0]["id"],
        corrected.as_str()
    );
    assert_eq!(section["tags"][0]["id"], corrected.as_str());
}
