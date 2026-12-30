//! Tag facts of a snapshot match the library's memberships (#147 S24).
use super::delta::{import_shade, provider};
use super::*;
use crate::library::provider::TagFacts;
use crate::library::{TagEdit, TagNamespace, TagRef};

fn add_tag(library: &crate::Library, images: &[String], name: &str) {
    library
        .edit_tags(
            images,
            &[TagEdit::Add {
                tag: TagRef::Named {
                    namespace: TagNamespace::General,
                    name: name.into(),
                    lang: "en".into(),
                },
            }],
        )
        .unwrap();
}

fn local_tag(library: &crate::Library, name: &str) -> String {
    library
        .vocabulary()
        .unwrap()
        .tags
        .into_iter()
        .find(|tag| tag.names.iter().any(|n| n.name == name))
        .unwrap()
        .id
}

/// The library's facts in `snapshot` count every membership, list the right tags, and list every
/// row whose original another row of the snapshot holds.
pub(super) fn assert_tags(snapshot: &Snapshot, library: &crate::Library) {
    let current = provider(snapshot, library);
    let conn =
        rusqlite::Connection::open(library.info().root.join(crate::library::DB_FILE)).unwrap();
    let mut memberships = BTreeMap::<String, Vec<String>>::new();
    let mut stmt = conn
        .prepare("SELECT image_id,tag_id FROM effective_tag_mat ORDER BY image_id,tag_id")
        .unwrap();
    for row in stmt
        .query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))
        .unwrap()
    {
        let (image, tag) = row.unwrap();
        memberships.entry(image).or_default().push(tag);
    }
    let rows: Vec<_> = current
        .images
        .iter()
        .map(|image| (image, memberships.remove(&image.id).unwrap_or_default()))
        .collect();
    let facts = current.images.tags();
    let expected = TagFacts::usage_of(rows.iter().map(|(image, tags)| (*image, tags.as_slice())));
    assert_eq!(facts.usage(), expected);
    let mut copies = BTreeMap::<&str, usize>::new();
    for image in snapshot.providers.iter().flat_map(|p| p.images.iter()) {
        *copies.entry(image.sha256.as_str()).or_default() += 1;
    }
    for (image, tags) in &rows {
        if copies[image.sha256.as_str()] > 1 {
            assert!(facts.is_listed(&image.id), "repeated {} unlisted", image.id);
        }
        if let Some((_, listed)) = facts.listed().find(|(id, _)| *id == image.id) {
            let mut listed: Vec<_> = listed.iter().cloned().collect();
            listed.sort();
            assert_eq!(&listed, tags, "{}", image.id);
        }
    }
}

#[test]
fn originals_held_twice_are_listed_and_counted_once() {
    let dir = tempfile::tempdir().unwrap();
    let mut device = DeviceLibraries::open(dir.path()).unwrap();
    let a = device.create(&dir.path().join("a"), "A").unwrap();
    let b = device.create(&dir.path().join("b"), "B").unwrap();
    let shared_a = import_shade(dir.path(), &a, 7);
    let alone = import_shade(dir.path(), &a, 8);
    let shared_b = import_shade(dir.path(), &b, 7);
    add_tag(&a, &[shared_a.clone(), alone.clone()], "sky");
    add_tag(&b, std::slice::from_ref(&shared_b), "sky");
    let mut catalog = TagCatalog::open(dir.path()).unwrap();
    let mut workspace = Workspace::open(dir.path()).unwrap();
    let snapshot = workspace.snapshot(&device, &mut catalog).unwrap();
    assert_tags(&snapshot, &a);
    assert_tags(&snapshot, &b);
    assert!(provider(&snapshot, &a).images.tags().is_listed(&shared_a));
    assert!(provider(&snapshot, &b).images.tags().is_listed(&shared_b));
    assert!(!provider(&snapshot, &a).images.tags().is_listed(&alone));
    // Named tags without an external name stay one shared tag per library: A's on a listed and
    // a counted row, B's on a listed row.
    let mut counts: Vec<_> = build_vocabulary(&snapshot, false)
        .tags
        .into_iter()
        .filter(|tag| tag.names.iter().any(|n| n.name == "sky"))
        .map(|tag| tag.count)
        .collect();
    counts.sort();
    assert_eq!(counts, [1, 2]);

    // A change in one library makes another library's row repeat: the reused inventory is listed.
    let later = import_shade(dir.path(), &b, 8);
    let snapshot = workspace.snapshot(&device, &mut catalog).unwrap();
    assert!(provider(&snapshot, &a).images.tags().is_listed(&alone));
    assert!(provider(&snapshot, &b).images.tags().is_listed(&later));
    assert_tags(&snapshot, &a);
    assert_tags(&snapshot, &b);
}

#[test]
fn a_top_up_reads_tags_and_group_usage_only_at_the_same_revisions() {
    let dir = tempfile::tempdir().unwrap();
    let mut device = DeviceLibraries::open(dir.path()).unwrap();
    let library = device.create(&dir.path().join("lib"), "A").unwrap();
    let first = import_shade(dir.path(), &library, 1);
    let second = import_shade(dir.path(), &library, 2);
    let trashed = import_shade(dir.path(), &library, 3);
    add_tag(&library, &[first.clone(), second.clone()], "sky");
    add_tag(&library, &[second.clone(), trashed.clone()], "blue");
    library
        .edit(std::slice::from_ref(&trashed), &[ImageEdit::Delete])
        .unwrap();
    let mut group = vec![local_tag(&library, "sky"), local_tag(&library, "blue")];
    group.sort();
    let revisions = library.provider_revision().unwrap();
    let mut top_up = library
        .provider_tags(std::slice::from_ref(&second), &[group.clone()], revisions)
        .unwrap()
        .unwrap();
    let mut tags: Vec<_> = top_up.take(&second).iter().cloned().collect();
    tags.sort();
    assert_eq!(tags, group);
    assert_eq!(top_up.groups.len(), 1);
    let (counted, all) = &top_up.groups[0];
    assert_eq!(counted, &group);
    assert_eq!(all.count(|_, live| live), 2);
    assert_eq!(all.count(|_, live| !live), 1);
    let stale = (revisions.0 - 1, revisions.1);
    assert!(library.provider_tags(&[], &[], stale).unwrap().is_none());
}

#[test]
fn selection_overview_counts_distinct_images_above_the_legacy_bind_limit() {
    let dir = tempfile::tempdir().unwrap();
    let mut device = DeviceLibraries::open(dir.path()).unwrap();
    let a = device.create(&dir.path().join("a"), "A").unwrap();
    let conn = rusqlite::Connection::open(a.info().root.join(crate::library::DB_FILE)).unwrap();
    conn.execute_batch(
        "WITH RECURSIVE ids(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM ids WHERE i<1024)
         INSERT INTO image(seq,id,sha256,size,format,rel_path,width,height,orientation,original_name,imported_at)
         SELECT i,i,i,1,'png',i,2,2,1,i,i FROM ids;",
    ).unwrap();
    let mut ids: Vec<_> = (1..=1024).map(|i| i.to_string()).collect();
    add_tag(&a, &ids[..2], "pair");
    ids.push(ids[0].clone());
    let mut w = Workspace::open(dir.path()).unwrap();
    let mut c = TagCatalog::open(dir.path()).unwrap();
    let mode = crate::safe_mode::SafeModeState::default();
    let view = w
        .selection_overview(&device, &mut c, &mode, &a.info().id, &ids, "en")
        .unwrap();
    assert_eq!(view.ratings[0].count, 1024);
    assert_eq!(view.tags[0].count, 2);
    assert_eq!(view.tags[0].local_ids, [local_tag(&a, "pair")]);
}
