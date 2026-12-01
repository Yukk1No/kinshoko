//! 工作区查询契约：分页、稳定 id、修订号与空条件组。
use super::*;

#[test]
fn paging_counts_stable_hash_ids_and_stale_provider_catalog_scope_and_safe_revisions_agree() {
    let dir = tempfile::tempdir().unwrap();
    let app = dir.path().join("app");
    let mut device = DeviceLibraries::open(&app).unwrap();
    let a = device.create(&dir.path().join("a"), "A").unwrap();
    let b = device.create(&dir.path().join("b"), "B").unwrap();
    let same = files(dir.path(), &[&a, &b], 55);
    files(dir.path(), &[&b], 66);
    files(dir.path(), &[&a], 77);
    let mut catalog = TagCatalog::open(&app).unwrap();
    let mut workspace = Workspace::open(&app).unwrap();
    let first = workspace
        .browse(&device, &mut catalog, &query(), true)
        .unwrap();
    let second = workspace
        .browse(
            &device,
            &mut catalog,
            &WorkspaceQuery {
                cursor: first.next_cursor.clone(),
                ..query()
            },
            true,
        )
        .unwrap();
    let third = workspace
        .browse(
            &device,
            &mut catalog,
            &WorkspaceQuery {
                cursor: second.next_cursor.clone(),
                ..query()
            },
            true,
        )
        .unwrap();
    assert_eq!([first.total, second.total, third.total], [3, 3, 3]);
    assert!(third.next_cursor.is_none());
    assert_eq!(
        [&first.cards[0].id, &second.cards[0].id, &third.cards[0].id]
            .into_iter()
            .collect::<std::collections::BTreeSet<_>>()
            .len(),
        3
    );
    let cursor = first.next_cursor.clone();
    assert!(
        workspace
            .browse(
                &device,
                &mut catalog,
                &WorkspaceQuery {
                    cursor: cursor.clone(),
                    ..query()
                },
                false
            )
            .is_err()
    );
    let scoped = WorkspaceQuery {
        scope: WorkspaceScope::Library {
            library_id: a.info().id.clone(),
            scope: Default::default(),
        },
        cursor: cursor.clone(),
        ..query()
    };
    assert!(
        workspace
            .browse(&device, &mut catalog, &scoped, true)
            .is_err()
    );
    tag(&a, &same[0], &["blue_eyes"]);
    assert!(
        workspace
            .browse(
                &device,
                &mut catalog,
                &WorkspaceQuery { cursor, ..query() },
                true
            )
            .is_err()
    );
    let first = workspace
        .browse(&device, &mut catalog, &query(), true)
        .unwrap();
    let same_id = workspace
        .browse(
            &device,
            &mut catalog,
            &WorkspaceQuery {
                limit: 10,
                ..query()
            },
            true,
        )
        .unwrap()
        .cards
        .into_iter()
        .find(|c| c.sources.len() == 2)
        .unwrap()
        .id;
    device.switch(&a.info().id).unwrap();
    assert_eq!(
        workspace
            .browse(
                &device,
                &mut catalog,
                &WorkspaceQuery {
                    limit: 10,
                    ..query()
                },
                true
            )
            .unwrap()
            .cards
            .into_iter()
            .find(|c| c.sources.len() == 2)
            .unwrap()
            .id,
        same_id
    );
    let local = a.vocabulary().unwrap().tags[0].id.clone();
    catalog
        .correct(&a, &local, CatalogCorrection::Separate)
        .unwrap();
    assert!(
        workspace
            .browse(
                &device,
                &mut catalog,
                &WorkspaceQuery {
                    cursor: first.next_cursor,
                    ..query()
                },
                true
            )
            .is_err()
    );
}

#[test]
fn an_explicit_empty_any_group_never_becomes_an_unconditional_workspace_query() {
    let dir = tempfile::tempdir().unwrap();
    let app = dir.path().join("app");
    let mut device = DeviceLibraries::open(&app).unwrap();
    let a = device.create(&dir.path().join("a"), "A").unwrap();
    files(dir.path(), &[&a], 150);
    let mut catalog = TagCatalog::open(&app).unwrap();
    let mut workspace = Workspace::open(&app).unwrap();
    let mut input = SearchInput {
        conditions: vec![ConditionInput {
            any: vec![],
            negate: false,
        }],
        exact: true,
    };
    let tree = workspace
        .resolve(
            &device,
            &mut catalog,
            &input,
            "en",
            true,
            &BuiltinApproxTable::default(),
        )
        .unwrap();
    assert_eq!(
        workspace
            .browse(
                &device,
                &mut catalog,
                &WorkspaceQuery {
                    conditions: tree,
                    ..query()
                },
                true
            )
            .unwrap()
            .total,
        0
    );
    input.conditions[0].negate = true;
    let tree = workspace
        .resolve(
            &device,
            &mut catalog,
            &input,
            "en",
            true,
            &BuiltinApproxTable::default(),
        )
        .unwrap();
    assert_eq!(
        workspace
            .browse(
                &device,
                &mut catalog,
                &WorkspaceQuery {
                    conditions: tree,
                    ..query()
                },
                true
            )
            .unwrap()
            .total,
        1
    );
}

/// 查找范围与来源的失败送到界面的错误代码与写进日志的原文（#860）：走应用壳的同一条投影路径。
mod failures {
    use super::*;
    use kinshoko_core::error_projection::ErrorKind;
    use kinshoko_core::session::WorkspaceLensError;
    use kinshoko_core::tag_catalog::CatalogError;
    use kinshoko_core::workspace::WorkspaceSourceTarget;
    use serde_json::json;

    fn projected(error: CatalogError) -> (serde_json::Value, String) {
        let error = WorkspaceLensError::from(error);
        let text = error.to_string();
        (serde_json::to_value(ErrorKind::from(error)).unwrap(), text)
    }

    fn scoped(library_id: &str) -> WorkspaceQuery {
        WorkspaceQuery {
            scope: WorkspaceScope::Library {
                library_id: library_id.into(),
                scope: Default::default(),
            },
            ..query()
        }
    }

    #[test]
    fn a_scope_on_an_unregistered_library_is_unknown_library() {
        let dir = tempfile::tempdir().unwrap();
        let app = dir.path().join("app");
        let mut device = DeviceLibraries::open(&app).unwrap();
        let a = device.create(&dir.path().join("a"), "A").unwrap();
        files(dir.path(), &[&a], 40);
        let mut catalog = TagCatalog::open(&app).unwrap();
        let mut workspace = Workspace::open(&app).unwrap();
        let expected = (
            json!({ "code": "unknownLibrary" }),
            "本设备没有登记这个资料库；当前查找范围保持原值".to_string(),
        );
        let browse = workspace
            .browse(&device, &mut catalog, &scoped("missing"), true)
            .unwrap_err();
        assert_eq!(projected(browse), expected);
        let all = workspace
            .select_all(&device, &mut catalog, &scoped("missing"), true)
            .unwrap_err();
        assert_eq!(projected(all), expected);
    }

    #[test]
    fn a_scope_on_an_unavailable_library_reports_its_registration_reason() {
        let dir = tempfile::tempdir().unwrap();
        let app = dir.path().join("app");
        let mut device = DeviceLibraries::open(&app).unwrap();
        let a = device.create(&dir.path().join("a"), "A").unwrap();
        let b = Library::create(&dir.path().join("b"), "B").unwrap();
        device.add_registration(&b.info().root).unwrap();
        files(dir.path(), &[&a, &b], 41);
        let b_id = b.info().id.clone();
        let b_root = b.info().root.clone();
        let mut catalog = TagCatalog::open(&app).unwrap();
        let mut workspace = Workspace::open(&app).unwrap();
        workspace
            .browse(&device, &mut catalog, &query(), false)
            .unwrap();
        drop(b);
        workspace.release_readers();
        std::fs::rename(&b_root, dir.path().join("offline-b")).unwrap();

        let root = b_root.display().to_string();
        let reason = json!({
            "code": "libraryUnavailable",
            "root": root,
            "reason": { "code": "notALibrary", "path": root },
        });
        let text = kinshoko_core::DeviceLibraryError::Unavailable {
            root: b_root.clone(),
            reason: kinshoko_core::library::Error::NotALibrary(b_root.clone()),
        }
        .to_string();
        let browse = workspace
            .browse(&device, &mut catalog, &scoped(&b_id), true)
            .unwrap_err();
        assert_eq!(projected(browse), (reason.clone(), text.clone()));
        let all = workspace
            .select_all(&device, &mut catalog, &scoped(&b_id), true)
            .unwrap_err();
        assert_eq!(projected(all), (reason.clone(), text.clone()));

        // 浏览全部时这个来源仍列出，带着同一个原因。
        let page = workspace
            .browse(
                &device,
                &mut catalog,
                &WorkspaceQuery {
                    limit: 10,
                    ..query()
                },
                false,
            )
            .unwrap();
        let source = page
            .cards
            .iter()
            .flat_map(|card| &card.sources)
            .find(|source| source.library_id == b_id)
            .unwrap();
        assert_eq!(serde_json::to_value(source).unwrap()["unavailable"], reason);
        assert_eq!(source.unavailable.as_ref().unwrap().to_string(), text);
        let registration = page
            .status
            .libraries
            .iter()
            .find(|l| l.library.id == b_id)
            .unwrap();
        assert_eq!(
            serde_json::to_value(registration).unwrap()["unavailable"],
            reason
        );
    }

    #[test]
    fn malformed_and_outdated_cursors_keep_their_codes() {
        let dir = tempfile::tempdir().unwrap();
        let app = dir.path().join("app");
        let mut device = DeviceLibraries::open(&app).unwrap();
        let a = device.create(&dir.path().join("a"), "A").unwrap();
        let ids = files(dir.path(), &[&a], 42);
        files(dir.path(), &[&a], 43);
        let mut catalog = TagCatalog::open(&app).unwrap();
        let mut workspace = Workspace::open(&app).unwrap();
        let malformed = workspace
            .browse(
                &device,
                &mut catalog,
                &WorkspaceQuery {
                    cursor: Some("no-separator".into()),
                    ..query()
                },
                true,
            )
            .unwrap_err();
        assert_eq!(
            projected(malformed),
            (
                json!({ "code": "invalidCursor" }),
                kinshoko_core::library::Error::InvalidCursor.to_string()
            )
        );
        let first = workspace
            .browse(&device, &mut catalog, &query(), true)
            .unwrap();
        tag(&a, &ids[0], &["blue_eyes"]);
        let outdated = workspace
            .browse(
                &device,
                &mut catalog,
                &WorkspaceQuery {
                    cursor: first.next_cursor,
                    ..query()
                },
                true,
            )
            .unwrap_err();
        assert_eq!(
            projected(outdated),
            (
                json!({ "code": "cursorExpired" }),
                kinshoko_core::library::Error::CursorExpired.to_string()
            )
        );
    }

    #[test]
    fn a_reference_to_a_source_without_its_original_is_source_original_missing() {
        let dir = tempfile::tempdir().unwrap();
        let app = dir.path().join("app");
        let mut device = DeviceLibraries::open(&app).unwrap();
        let a = device.create(&dir.path().join("a"), "A").unwrap();
        let ids = files(dir.path(), &[&a], 44);
        let mut catalog = TagCatalog::open(&app).unwrap();
        let mut workspace = Workspace::open(&app).unwrap();
        let card = workspace
            .browse(&device, &mut catalog, &query(), true)
            .unwrap()
            .cards
            .remove(0);
        let target = WorkspaceSourceTarget {
            library_id: a.info().id.clone(),
            image_id: ids[0].clone(),
            content_id: card.id,
        };
        std::fs::remove_file(a.original_path(&ids[0]).unwrap()).unwrap();
        let missing = workspace
            .source_reference(&device, &mut catalog, &target, true)
            .unwrap_err();
        assert_eq!(
            projected(missing),
            (
                json!({ "code": "sourceOriginalMissing" }),
                "此来源的原图文件不可用，请连接原资料库".to_string()
            )
        );
    }
}
