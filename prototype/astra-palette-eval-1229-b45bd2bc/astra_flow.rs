use kinshoko_core::{
    DeviceLibraries, Library, VisibilityPermit, WorkspaceSession,
    approx::BuiltinApproxTable,
    library::*,
    safe_mode::LensStale,
    search::{CatalogSearch, ConditionInput, SearchInput, TermInput},
    tag_catalog::TagCatalog,
    workspace::*,
};
use sha2::{Digest, Sha256};
use std::{
    collections::BTreeMap,
    fs,
    path::Path,
    sync::atomic::{AtomicBool, Ordering},
};
fn digest(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}
fn db(root: &Path) -> String {
    digest(&fs::read(root.join("library.sqlite")).unwrap())
}
fn query(scope: WorkspaceScope) -> WorkspaceQuery {
    WorkspaceQuery {
        scope,
        conditions: Default::default(),
        cursor: None,
        limit: 1,
        known_placeholders: vec![],
        stack_sets: false,
    }
}
struct Data {
    lib: String,
    folder: String,
    smart: String,
    tag: SearchInput,
    ids: Vec<String>,
    hashes: Vec<String>,
    cache: BTreeMap<String, [u8; 48]>,
    peer_hidden: String,
}
fn add(lib: &Library, p: &Path) -> String {
    lib.import(ImportSource {
        paths: vec![p.to_owned()],
    })
    .wait()
    .items[0]
        .outcome
        .image_id()
        .unwrap()
        .to_string()
}
fn prepare(root: &Path) -> Data {
    let old = root.join("old");
    fs::create_dir(&old).unwrap();
    let conn = rusqlite::Connection::open(old.join("library.sqlite")).unwrap();
    conn.execute_batch(include_str!("../tests/fixtures/spec78-legacy-v16.sql"))
        .unwrap();
    conn.execute_batch("INSERT INTO library VALUES ('old-id','old',1,1000);")
        .unwrap();
    drop(conn);
    let mut d = DeviceLibraries::open(root).unwrap();
    let a = d.create(&root.join("a"), "A").unwrap();
    let b = d.create(&root.join("b"), "B").unwrap();
    a.set_safe_mode(false);
    b.set_safe_mode(false);
    let folder = a.create_folder("group", None).unwrap();
    let mut ids = vec![];
    let mut hashes = vec![];
    let mut cache = BTreeMap::new();
    for i in 0..10u8 {
        let p = root.join(format!("{i}.png"));
        let rgb = if i == 8 {
            [0, 0, 200]
        } else {
            [220, i + 35, 60]
        };
        image::RgbImage::from_pixel(3, 3, image::Rgb(rgb))
            .save(&p)
            .unwrap();
        let bytes = fs::read(&p).unwrap();
        let sha = digest(&bytes);
        let id = add(&a, &p);
        if i != 7 {
            cache.insert(sha.clone(), extract_palette(&bytes).unwrap().encode());
        }
        if i != 4 {
            a.edit(
                &[id.clone()],
                &[ImageEdit::AddToFolder {
                    folder_id: folder.clone(),
                }],
            )
            .unwrap();
        }
        if i != 5 {
            a.edit_tags(
                &[id.clone()],
                &[TagEdit::Add {
                    tag: TagRef::Named {
                        namespace: TagNamespace::General,
                        name: "sky".into(),
                        lang: "en".into(),
                    },
                }],
            )
            .unwrap();
        }
        let rating = match i {
            1 => ContentRating::Sensitive,
            2 => ContentRating::Questionable,
            9 => ContentRating::Explicit,
            _ => ContentRating::General,
        };
        a.edit(&[id.clone()], &[ImageEdit::SetRating { rating }])
            .unwrap();
        if i == 6 || i == 9 {
            a.edit(&[id.clone()], &[ImageEdit::Delete]).unwrap();
        }
        ids.push(id);
        hashes.push(sha);
    }
    let peer_hidden = add(&b, &root.join("3.png"));
    b.edit(
        &[peer_hidden.clone()],
        &[ImageEdit::SetRating {
            rating: ContentRating::Explicit,
        }],
    )
    .unwrap();
    let copy = add(&b, &root.join("6.png"));
    b.edit(&[copy], &[ImageEdit::Delete]).unwrap();
    let mut cat = TagCatalog::open(root).unwrap();
    let inspection = cat.synchronize(&a).unwrap();
    let tagid = inspection
        .mappings
        .iter()
        .find(|m| m.legacy.names.iter().any(|n| n.name == "sky"))
        .unwrap()
        .catalog_id
        .clone();
    let tag = SearchInput {
        conditions: vec![ConditionInput {
            negate: false,
            any: vec![TermInput::Tag {
                id: tagid,
                dismissed: vec![],
            }],
        }],
        exact: false,
    };
    let smart = a
        .create_smart_folder(
            SmartFolderEdit {
                name: "sky".into(),
                parent: None,
                containing_folder_id: None,
                scope: SmartFolderScope::Library,
                query: tag.clone(),
            },
            inspection,
        )
        .unwrap();
    Data {
        lib: a.info().id,
        folder,
        smart,
        tag,
        ids,
        hashes,
        cache,
        peer_hidden,
    }
}
// Only an experiment. Input must already be an authorized, frozen wall.
fn project(
    rows: &[WorkspaceCard],
    cache: &BTreeMap<String, [u8; 48]>,
    stop: &AtomicBool,
    interrupt: Option<usize>,
) -> Option<(Vec<String>, usize)> {
    let q = ColorQuery::new(&[[220, 40, 60]], ColorTolerance::Medium).unwrap();
    let mut found = vec![];
    let mut missing = 0;
    for (k, chunk) in rows.chunks(2).enumerate() {
        if stop.load(Ordering::Acquire) {
            return None;
        }
        let mut keys = vec![];
        let mut compact = vec![];
        for c in chunk {
            let key = c.id.split(':').next().unwrap();
            if let Some(p) = cache.get(key).and_then(|x| ImagePalette::decode(x).ok()) {
                keys.push(&c.id);
                compact.push(CompactPaletteRow::from(&p));
            } else {
                missing += 1
            }
        }
        found.extend(q.scan(&compact).map(|(i, _)| keys[i].clone()));
        if interrupt == Some(k) {
            stop.store(true, Ordering::Release)
        }
    }
    (!stop.load(Ordering::Acquire)).then_some((found, missing))
}
fn check(root: &Path, f: &Data) {
    let mut d = DeviceLibraries::open(root).unwrap();
    d.set_safe_mode_scope(SafeModeScope::Sensitive).unwrap();
    let mut w = Workspace::open(root).unwrap();
    let mut c = TagCatalog::open(root).unwrap();
    let local = |scope| {
        query(WorkspaceScope::Library {
            library_id: f.lib.clone(),
            scope,
        })
    };
    let all = local(BrowseScope::All);
    let folder = local(BrowseScope::Folder {
        id: f.folder.clone(),
    });
    let smart = query(WorkspaceScope::SmartFolder {
        library_id: f.lib.clone(),
        id: f.smart.clone(),
    });
    let mut tag = all.clone();
    tag.conditions = w
        .resolve(
            &d,
            &mut c,
            &f.tag,
            "en",
            true,
            &BuiltinApproxTable::default(),
        )
        .unwrap();
    let mut both = folder.clone();
    both.conditions = tag.conditions.clone();
    let mut saved = smart.clone();
    saved.conditions = tag.conditions.clone();
    for (name, base, expected, red) in [
        ("library", all.clone(), vec![8, 7, 5, 4, 0], vec![5, 4, 0]),
        ("folder", folder, vec![8, 7, 5, 0], vec![5, 0]),
        ("smart", smart, vec![8, 7, 4, 0], vec![4, 0]),
        ("tag", tag, vec![8, 7, 4, 0], vec![4, 0]),
        ("folder+tag", both, vec![8, 7, 0], vec![0]),
        ("smart+tag", saved, vec![8, 7, 4, 0], vec![4, 0]),
        ("trash", local(BrowseScope::Trash), vec![6], vec![6]),
        (
            "global",
            query(WorkspaceScope::All),
            vec![8, 7, 5, 4, 0],
            vec![5, 4, 0],
        ),
    ] {
        let rows = w.select_all(&d, &mut c, &base, true).unwrap();
        let actual: Vec<_> = rows
            .iter()
            .map(|r| f.ids.iter().position(|id| id == &r.image_id).unwrap())
            .collect();
        println!("{name} strict={actual:?}");
        assert_eq!(actual, expected);
        for limit in [1, 2, 20] {
            let mut q = base.clone();
            q.limit = limit;
            let mut seen = vec![];
            loop {
                let page = w.browse(&d, &mut c, &q, true).unwrap();
                let json = serde_json::to_string(&page).unwrap();
                for i in [1, 2, 3, 9] {
                    assert!(!json.contains(&f.ids[i]) && !json.contains(&f.hashes[i]))
                }
                assert!(!json.contains(&f.peer_hidden));
                assert_eq!(page.total as usize, expected.len());
                seen.extend(page.cards.into_iter().map(|r| r.id));
                assert!(seen.len() <= expected.len());
                assert_eq!(page.next_cursor.is_some(), seen.len() < expected.len());
                q.cursor = page.next_cursor;
                if q.cursor.is_none() {
                    break;
                }
            }
            assert_eq!(
                seen,
                expected
                    .iter()
                    .map(|&i| f.hashes[i].clone())
                    .collect::<Vec<_>>()
            );
        }
        let stop = AtomicBool::new(false);
        let (result, missing) = project(&rows, &f.cache, &stop, None).unwrap();
        assert_eq!(missing, usize::from(expected.contains(&7)));
        assert_eq!(
            result,
            red.iter().map(|&i| f.hashes[i].clone()).collect::<Vec<_>>()
        );
        for n in [1, 2, 20] {
            let pages: Vec<_> = result.chunks(n).collect();
            assert_eq!(pages.len(), red.len().div_ceil(n));
            for (page, chunk) in pages.iter().enumerate() {
                assert_eq!(chunk.len(), n.min(red.len() - page * n));
                for (k, id) in chunk.iter().enumerate() {
                    assert_eq!(id, &f.hashes[red[page * n + k]])
                }
            }
        }
        if name == "library" {
            assert!(
                project(&rows[..1], &f.cache, &stop, None)
                    .unwrap()
                    .0
                    .is_empty()
            );
            assert_eq!(result.len(), 3);
            let mut newer = rows.clone();
            newer[4].id = digest(b"unseen original bytes");
            let (changed, unknown) = project(&newer, &f.cache, &stop, None).unwrap();
            assert_eq!(changed, result[..2]);
            assert_eq!(unknown, 2);
            let mut poisoned = f.cache.clone();
            poisoned.insert(f.hashes[0].clone(), f.cache[&f.hashes[8]]);
            assert_eq!(
                project(&rows, &poisoned, &stop, None).unwrap().0,
                result[..2]
            );
            println!(
                "page-first false empty; changed content miss; valid wrong binding accepted (counterexample)"
            );
        }
        println!("{name} red={red:?} missing={missing}");
        assert!(project(&rows, &f.cache, &stop, Some(0)).is_none());
        assert!(project(&rows, &f.cache, &stop, None).is_none());
    }
    let trash = w
        .select_all(&d, &mut c, &query(WorkspaceScope::Trash), true)
        .unwrap();
    assert_eq!(trash.len(), 2);
    assert_ne!(trash[0].id, trash[1].id);
    assert!(trash.iter().all(|x| x.id.starts_with(&f.hashes[6])));
    assert_eq!(
        project(&trash, &f.cache, &AtomicBool::new(false), None)
            .unwrap()
            .0
            .len(),
        2
    );
    let rows = w.select_all(&d, &mut c, &all, true).unwrap();
    let mut broken = f.cache.clone();
    broken.get_mut(&f.hashes[0]).unwrap()[0] += 1;
    broken.get_mut(&f.hashes[4]).unwrap()[20] ^= 1;
    let (hits, absent) = project(&rows, &broken, &AtomicBool::new(false), None).unwrap();
    assert_eq!((hits, absent), (vec![f.hashes[5].clone()], 3));
    let unsafe_rows = w.select_all(&d, &mut c, &all, false).unwrap();
    assert_eq!(unsafe_rows.len(), 8);
    let mut late = all.clone();
    late.cursor = w.browse(&d, &mut c, &all, false).unwrap().next_cursor;
    assert!(late.cursor.is_some());
    assert!(w.browse(&d, &mut c, &late, true).is_err());
    println!("trash copies=2 invalid+missing=3 unsafe=8 switched cursor rejected");
}
fn old_check(root: &Path) {
    let p = root.join("old");
    let before = db(&p);
    for pass in 0..2 {
        assert_eq!(Library::inspect(&p).unwrap().id, "old-id");
        assert!(matches!(
            Library::open_read_only(&p, "old-id"),
            Err(Error::OutdatedLibrary)
        ));
        let reg = kinshoko_core::RegisteredLibrary {
            id: "old-id".into(),
            root: p.clone(),
            name: "old".into(),
        };
        assert!(DeviceLibraries::read_registered(&reg).is_err());
        assert_eq!(db(&p), before);
        assert_eq!(fs::read_dir(&p).unwrap().count(), 1);
        println!("v16 pass={pass} OutdatedLibrary sha256={before} no sidecars");
    }
}
fn permit(root: &Path) {
    let s = WorkspaceSession::new(
        root.to_owned(),
        SafeMode::new(false, SafeModeScope::Sensitive),
        CatalogSearch::new(
            root.to_owned(),
            TagTranslations::default(),
            BuiltinApproxTable::default(),
        ),
    );
    let q = query(WorkspaceScope::All);
    let (json_n, json) = s.browse_json(false, &q).unwrap();
    let (packed_n, packed) = s.browse_packed(false, &q).unwrap();
    assert_eq!((json_n, packed_n), (1, 1));
    let mut revoked = false;
    let revoked_page = s.browse(false, &q, |_, _| {
        s.visibility().revoke();
        revoked = true;
    });
    assert!(revoked && revoked_page.is_err());
    println!(
        "session json_bytes={} packed_bytes={} revoked pending page rejected",
        json.len(),
        packed.len()
    );
    let mut published = false;
    let result: Result<(), LensStale> = VisibilityPermit::commit(
        &s,
        |_| {
            s.visibility()
                .replace_safe_mode(SafeMode::new(true, SafeModeScope::Sensitive));
            s.visibility()
                .replace_safe_mode(SafeMode::new(false, SafeModeScope::Sensitive));
            Ok(vec![1, 2])
        },
        |_, _| {
            published = true;
            Ok(())
        },
    );
    assert_eq!(result, Err(LensStale));
    assert!(!published);
    println!("off-on-off LensStale; publish=false");
}
fn relocation() {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path();
    let mut device = DeviceLibraries::open(root).unwrap();
    let source = Library::create(&root.join("src"), "src").unwrap();
    let reg = device.add_registration(&source.info().root).unwrap();
    drop(source);
    let dest = root.join("dest");
    fs::create_dir(&dest).unwrap();
    let plan = device
        .plan_move(&reg, &dest, "moved")
        .unwrap()
        .stage(None, |_, _| true)
        .unwrap();
    let moved = device.commit_move(plan).unwrap();
    drop(device);
    let reopened = DeviceLibraries::open(root).unwrap();
    assert_eq!(reopened.read(&reg.id).unwrap().info().root, moved.root);
    let wrong = kinshoko_core::RegisteredLibrary {
        id: "wrong".into(),
        ..moved.clone()
    };
    assert!(DeviceLibraries::read_registered(&wrong).is_err());
    assert_eq!(moved.id, reg.id);
    assert_ne!(moved.root, reg.root);
    println!("move same id new path reopened; wrong id rejected");
}
fn main() {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path();
    let f = prepare(root);
    let fingerprint = || {
        [
            db(&root.join("a")),
            db(&root.join("b")),
            db(&root.join("old")),
        ]
    };
    let initial = fingerprint();
    old_check(root);
    for pass in 0..2 {
        check(root, &f);
        assert_eq!(fingerprint(), initial);
        println!("reopen={pass} all three sqlite byte hashes unchanged");
    }
    old_check(root);
    permit(root);
    relocation();
}
