// Additional checks only. Reuse the fixture, never the user's data.
#[allow(dead_code)]
mod cases {
    include!("astra_flow.rs");

    fn prepare_stack(root: &Path) -> Data {
        let f = prepare(root);
        let conn = rusqlite::Connection::open(root.join("a/library.sqlite")).unwrap();
        // The first page is sealed, page 1 is blue, page 2 is red.
        for (n, i) in [1usize, 8, 4].into_iter().enumerate() {
            conn.execute(
            "INSERT INTO image_source(image_id,source,location,recorded_at) VALUES (?1,'pixiv:123',?2,0)",
            rusqlite::params![&f.ids[i],format!("work#p{n}")]).unwrap();
        }
        f
    }

    fn no_hidden(text: &str, f: &Data) {
        for i in [1, 2, 3, 9] {
            assert!(!text.contains(&f.ids[i]));
            assert!(!text.contains(&f.hashes[i]));
        }
        assert!(!text.contains(&f.peer_hidden));
    }
    fn verify(root: &Path, f: &Data) {
        let s = WorkspaceSession::new(
            root.to_owned(),
            SafeMode::new(true, SafeModeScope::Sensitive),
            CatalogSearch::new(
                root.to_owned(),
                TagTranslations::default(),
                BuiltinApproxTable::default(),
            ),
        );
        let mut all = query(WorkspaceScope::All);
        all.limit = 20;
        assert!(s.browse_json(false, &all).is_err());
        assert!(s.browse_packed(false, &all).is_err());
        let (n, json) = s.browse_json(true, &all).unwrap();
        assert_eq!(n, 5);
        no_hidden(&json, f);
        let safe = s.browse(true, &all, |_, _| {}).unwrap();
        assert_eq!(safe.total, 5);
        let mut trash = query(WorkspaceScope::Trash);
        trash.stack_sets = true;
        let mut ids = vec![];
        for page_idx in 0..2 {
            let page = s.browse(true, &trash, |_, _| {}).unwrap();
            no_hidden(&serde_json::to_string(&page).unwrap(), f);
            assert_eq!((page.total, page.images, page.cards.len()), (2, Some(2), 1));
            assert_eq!(page.next_cursor.is_some(), page_idx == 0);
            assert!(page.cards[0].set.is_none());
            assert_eq!(
                page.cards[0].sources.iter().filter(|x| x.matches).count(),
                1
            );
            ids.push(page.cards[0].id.clone());
            trash.cursor = page.next_cursor;
        }
        assert_ne!(ids[0], ids[1]);
        trash.limit = 20;
        let full = s.browse(true, &trash, |_, _| {}).unwrap();
        let stop = AtomicBool::new(false);
        assert_eq!(
            project(&full.cards, &f.cache, &stop, None).unwrap(),
            (ids, 0)
        );
        println!(
            "strict JSON excludes hidden IDs; wrong lens JSON and packed rejected; trash pages 1+1 = two unique copies in full order"
        );

        let mut stacked = all.clone();
        stacked.stack_sets = true;
        let page = s.browse(true, &stacked, |_, _| {}).unwrap();
        no_hidden(&serde_json::to_string(&page).unwrap(), f);
        assert_eq!((page.total, page.images), (4, Some(5)));
        let cover = page.cards.iter().find(|x| x.set.is_some()).unwrap();
        let leaves = &cover.set.as_ref().unwrap().pages;
        assert_eq!(
            leaves
                .iter()
                .map(|x| x.image_id.as_str())
                .collect::<Vec<_>>(),
            vec![f.ids[8].as_str(), f.ids[4].as_str()]
        );
        assert_eq!(cover.id, f.hashes[8]);
        assert_eq!(
            project(std::slice::from_ref(cover), &f.cache, &stop, None).unwrap(),
            (vec![], 0)
        );
        assert_eq!(
            project(leaves, &f.cache, &stop, None).unwrap(),
            (vec![f.hashes[4].clone()], 0)
        );
        println!("stack total=4 images=5 sealed page removed; cover red=0 vs leaf red=1");

        let empty = BTreeMap::new();
        assert_eq!(
            project(&safe.cards, &empty, &stop, None).unwrap(),
            (vec![], 5)
        );
        assert!(project(&safe.cards, &empty, &stop, Some(0)).is_none());
        stop.store(false, Ordering::Release);
        assert!(project(&safe.cards, &f.cache, &stop, Some(1)).is_none());
        stop.store(false, Ordering::Release);
        assert!(project(&safe.cards, &f.cache, &stop, Some(2)).is_none());
        stop.store(false, Ordering::Release);
        println!(
            "all absent=5; cancelled without hits, after partial hits and after final block; no partial payload"
        );

        let pending = project(&safe.cards, &f.cache, &stop, None).unwrap();
        let grant = s.grant_expecting(true).unwrap();
        let mut newer = all.clone();
        newer.scope = WorkspaceScope::Trash;
        s.browse(true, &newer, |_, _| {}).unwrap();
        // A successful permit alone has no idea the artist started another request.
        let accepted =
            VisibilityPermit::commit_grant(&s, &grant, |e| e, |_| Ok(pending.0.len())).unwrap();
        assert_eq!(accepted, 3);
        s.visibility().revoke();
        let mut called = false;
        let stale = VisibilityPermit::commit_grant(
            &s,
            &grant,
            |e| e,
            |_| {
                called = true;
                Ok(())
            },
        );
        assert_eq!(stale, Err(LensStale));
        assert!(!called);
        println!(
            "counterexample: later trash query alone did not revoke prior grant; explicit revocation rejected it"
        );

        let mut device = DeviceLibraries::open(root).unwrap();
        let mut w = Workspace::open(root).unwrap();
        let mut c = TagCatalog::open(root).unwrap();
        device.set_safe_mode_scope(SafeModeScope::Explicit).unwrap();
        let relaxed = w.browse_rows(&device, &mut c, &all, true).unwrap();
        device
            .set_safe_mode_scope(SafeModeScope::Sensitive)
            .unwrap();
        assert!(w.confirm(&device, &mut c, relaxed).is_err());
        println!("pending page rejected on scope change Explicit -> Sensitive");
    }

    pub fn run() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        let f = prepare_stack(root);
        let fingerprint = || ["a", "b", "old"].map(|name| db(&root.join(name)));
        let before = fingerprint();
        verify(root, &f);
        assert_eq!(before, fingerprint());
        println!("all three main database hashes unchanged");
    }
}
fn main() {
    cases::run();
}
