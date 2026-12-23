use super::*;
use kinshoko_core::library::SmartFolderEdit;
use kinshoko_core::search::SearchInput;

#[test]
fn an_unchanged_eagle_rule_keeps_its_dangling_local_folder_reference() {
    let dir = tempfile::tempdir().unwrap();
    let path = sample(dir.path());
    let mut device = DeviceLibraries::open(dir.path()).unwrap();
    let library = device
        .create(&dir.path().join("library"), "Fixture")
        .unwrap();
    import(&library, &path);
    library.convert_eagle_smart_folders(true).unwrap();
    let name = "文件夹-任一-角色";
    let original = &snapshot(&library)[name].query;
    let TermInput::Folder { id } = &original.conditions[0].any[0] else {
        panic!("expected a folder reference");
    };
    library.delete_folder(id).unwrap();
    let meta_path = path.join("metadata.json");
    let mut metadata: Value = serde_json::from_slice(&fs::read(&meta_path).unwrap()).unwrap();
    let source = metadata["smartFolders"]
        .as_array_mut()
        .unwrap()
        .iter_mut()
        .find(|folder| folder["name"] == name)
        .unwrap();
    source["conditions"][0]["rules"][0]["$$hashKey"] = json!("object:regenerated");
    fs::write(&meta_path, metadata.to_string()).unwrap();
    import(&library, &path);
    library.convert_eagle_smart_folders(true).unwrap();
    let folders = snapshot(&library);
    assert_eq!(folders[name].query, *original);
    assert_eq!(folders[name].invalid_references[0].id, *id);
}

#[test]
fn reimport_follows_the_source_without_overwriting_local_edits_or_deletions() {
    let dir = tempfile::tempdir().unwrap();
    let root = sample(dir.path());
    let mut device = DeviceLibraries::open(dir.path()).unwrap();
    let library = device
        .create(&dir.path().join("library"), "Fixture")
        .unwrap();
    import(&library, &root);
    library.convert_eagle_smart_folders(true).unwrap();
    let originals = snapshot(&library);
    let local = &originals["文件夹-全部"].id;
    let mut catalog = TagCatalog::open(dir.path()).unwrap();
    let catalog = catalog.synchronize(&library).unwrap();
    library
        .edit_smart_folder(
            local,
            originals["文件夹-全部"].edit_token.clone(),
            SmartFolderEdit {
                name: "Renamed locally".into(),
                parent: Some(originals["分组A"].id.clone()),
                containing_folder_id: None,
                scope: originals["文件夹-全部"].scope.clone(),
                query: SearchInput::default(),
            },
            catalog,
        )
        .unwrap();
    library
        .move_smart_folder(
            local,
            Some(&originals["分组A"].id),
            None,
            0,
            snapshot(&library)["Renamed locally"].edit_token.clone(),
        )
        .unwrap();
    let deleted = &originals["网址-开头"].id;
    library.delete_smart_folder(deleted).unwrap();
    let deleted_parent = &originals["蓝发作品"].id;
    library.delete_smart_folder(deleted_parent).unwrap();

    let path = root.join("metadata.json");
    let mut source: Value = serde_json::from_slice(&fs::read(&path).unwrap()).unwrap();
    let roots = source["smartFolders"].as_array_mut().unwrap();
    let from = roots
        .iter()
        .position(|folder| folder["name"] == "标签-任一")
        .unwrap();
    let mut moved = roots.remove(from);
    moved["name"] = json!("Renamed upstream");
    moved["conditions"][0]["rules"][0]["value"] = json!(["Unused tag from Eagle"]);
    let group = roots
        .iter_mut()
        .find(|folder| folder["name"] == "分组A")
        .unwrap();
    group["children"].as_array_mut().unwrap().insert(0, moved);
    let edited = roots
        .iter_mut()
        .find(|folder| folder["name"] == "文件夹-全部")
        .unwrap();
    edited["name"] = json!("Should not replace the local name");
    let hidden = roots
        .iter_mut()
        .find(|folder| folder["name"] == "蓝发作品")
        .unwrap();
    let former_child = hidden["children"].as_array_mut().unwrap().remove(0);
    roots.push(former_child);
    let lost = roots
        .iter()
        .position(|folder| folder["name"] == "网址-包含")
        .unwrap();
    let removed = roots.remove(lost);
    fs::write(&path, source.to_string()).unwrap();
    import(&library, &root);
    assert_eq!(snapshot(&library)["标签-任一"], originals["标签-任一"]);
    assert!(
        library
            .convert_eagle_smart_folders(false)
            .unwrap()
            .is_empty()
    );
    let reports = library.convert_eagle_smart_folders(true).unwrap();
    let updated = snapshot(&library);
    let followed = &updated["Renamed upstream"];
    assert_eq!(followed.id, originals["标签-任一"].id);
    assert_eq!(
        followed.parent_id.as_deref(),
        Some(updated["分组A"].id.as_str())
    );
    assert_eq!(followed.ord, 1, "locally moved sibling keeps its slot");
    assert_eq!(followed.query.conditions[0].any.len(), 1);
    assert!(followed.invalid_references.is_empty());
    assert_eq!(updated["Renamed locally"].id, *local);
    assert_eq!(updated["Renamed locally"].query, SearchInput::default());
    assert_eq!(updated["Renamed locally"].ord, 0);
    assert!(!updated.values().any(|folder| &folder.id == deleted));
    assert!(!updated.contains_key("蓝发-五星"));
    assert!(!updated.contains_key("蓝发-五星-pixiv"));
    assert_eq!(updated["网址-包含"].id, originals["网址-包含"].id);
    assert!(
        reports
            .iter()
            .find(|report| report.name == "网址-包含")
            .unwrap()
            .source_deleted
    );

    source["smartFolders"].as_array_mut().unwrap().push(removed);
    fs::write(&path, source.to_string()).unwrap();
    import(&library, &root);
    let returned = library.convert_eagle_smart_folders(true).unwrap();
    let report = returned
        .iter()
        .find(|report| report.name == "网址-包含")
        .unwrap();
    assert!(!report.source_deleted);
    assert_eq!(report.smart_folder_id, originals["网址-包含"].id);
}

#[test]
fn unchanged_rules_follow_hierarchy_but_local_scope_is_protected_and_cycles_roll_back() {
    use kinshoko_core::library::{Error, SmartFolderScope as Scope};
    let dir = tempfile::tempdir().unwrap();
    let root = sample(dir.path());
    let path = root.join("metadata.json");
    let mut metadata: Value = serde_json::from_slice(&fs::read(&path).unwrap()).unwrap();
    let a = json!({"id":"a","name":"A","conditions":[]});
    let b = json!({"id":"b","name":"B","conditions":[]});
    let mut device = DeviceLibraries::open(dir.path()).unwrap();
    let library = device
        .create(&dir.path().join("library"), "Fixture")
        .unwrap();
    let mut sync = |nodes: Value| {
        metadata["smartFolders"] = nodes;
        fs::write(&path, metadata.to_string()).unwrap();
        import(&library, &root);
        library.convert_eagle_smart_folders(true)
    };
    sync(json!([a, b])).unwrap();
    sync(json!([{"id":"a","name":"A","children":[b]}])).unwrap();
    let rows = snapshot(&library);
    let a_id = rows["A"].id.clone();
    let b_id = rows["B"].id.clone();
    assert_eq!(rows["B"].scope, Scope::SmartFolder { id: a_id.clone() });
    sync(json!([a, b])).unwrap();
    let rows = snapshot(&library);
    assert_eq!(rows["B"].scope, Scope::Library);
    library
        .set_smart_folder_scope(
            &b_id,
            rows["B"].edit_token.clone(),
            Scope::SmartFolder { id: a_id },
        )
        .unwrap();
    let before = snapshot(&library);
    assert!(matches!(
        sync(json!([{"id":"b","name":"B","children":[{"id":"a","name":"Changed"}]}])),
        Err(Error::SmartFolderScopeCycle)
    ));
    assert_eq!(before, snapshot(&library));
    sync(json!([a, b])).unwrap();
    assert_eq!(before, snapshot(&library));
}
