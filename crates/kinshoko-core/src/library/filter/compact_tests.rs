//! The bitmap answers every whole-library tree without free text with exactly the
//! members of the SQL filter (`Library::read_matches`), image by image.

use super::*;
use crate::approx::ApproxSource;
use crate::library::{TagLabel, TagNamespace};
use crate::search::{RatingLabel, SimilarTag};

fn label(id: &str) -> TagLabel {
    TagLabel {
        id: id.to_owned(),
        namespace: TagNamespace::General,
        name: id.to_owned(),
        untranslated: false,
        has_external: false,
    }
}

fn tag(id: &str, similar: &[&str]) -> Term {
    Term::Tag {
        tag: label(id),
        similar: similar
            .iter()
            .map(|s| SimilarTag {
                tag: label(s),
                source: ApproxSource::Builtin,
                of: vec![id.to_owned()],
            })
            .collect(),
    }
}

fn rating(ratings: &[ContentRating]) -> Term {
    Term::Rating {
        rating: RatingLabel {
            ratings: ratings.to_vec(),
            r18: false,
        },
    }
}

fn text(text: &str) -> Term {
    Term::Text {
        text: text.to_owned(),
        tags: vec![],
        similar: vec![],
        ratings: vec![],
    }
}

fn any(terms: Vec<Term>) -> Condition {
    Condition {
        any: terms,
        negate: false,
    }
}

fn none(terms: Vec<Term>) -> Condition {
    Condition {
        any: terms,
        negate: true,
    }
}

fn tree(conditions: Vec<Condition>) -> ConditionTree {
    ConditionTree { conditions }
}

struct Fixture {
    _dir: tempfile::TempDir,
    lib: Library,
    db: Connection,
}

fn image(seq: usize) -> String {
    format!(
        "INSERT INTO image(seq,id,sha256,size,format,rel_path,width,height,orientation,original_name,imported_at)
         VALUES ({seq},'i{seq:02}','s{seq}',1,'png','i{seq:02}',2,2,1,'i{seq:02}',{seq});"
    )
}

fn tagged(seq: usize, tag: &str) -> String {
    format!("INSERT INTO effective_tag_mat(image_id,tag_id) VALUES ('i{seq:02}','{tag}');")
}

/// Forty images: grades rotate with one unrated in five, every seventh is in the trash,
/// `t1`/`t2`/`t3` sit on every second/third/fifth image, and `gone` only on trashed ones.
fn fixture() -> Fixture {
    let dir = tempfile::tempdir().unwrap();
    let lib = Library::create(&dir.path().join("lib"), "A").unwrap();
    let db = Connection::open(lib.info().root.join(super::super::DB_FILE)).unwrap();
    let grades = ["general", "sensitive", "questionable", "explicit"];
    let mut sql = String::new();
    for seq in 1..=40 {
        sql += &image(seq);
        if let Some(grade) = grades.get(seq % 5) {
            sql += &format!("UPDATE image SET rating_manual='{grade}' WHERE seq={seq};");
        }
        for (name, every) in [("t1", 2), ("t2", 3), ("t3", 5)] {
            if seq % every == 0 {
                sql += &tagged(seq, name);
            }
        }
        if seq % 7 == 0 {
            sql += &format!("UPDATE image SET deleted_at=1 WHERE seq={seq};");
            sql += &tagged(seq, "gone");
        }
    }
    sql += "INSERT INTO tagging_state(image_id,source,status,at)
            VALUES ('i03','m1','failed',0),('i03','m2','failed',0),('i06','m1','failed',0),
                   ('i07','m1','failed',0),('i09','m1','done',0);";
    db.execute_batch(&sql).unwrap();
    Fixture { _dir: dir, lib, db }
}

fn xor(ids: &BTreeSet<String>) -> [u8; 32] {
    let mut proof = [0; 32];
    for id in ids {
        include_identity(&mut proof, id);
    }
    proof
}

/// Compare the tracked bitmap with the SQL filter for every image row, and return its proof.
fn check(f: &Fixture, tree: &ConditionTree) -> [u8; 32] {
    let got = f.lib.tracked_matches(&BrowseScope::All, tree).unwrap();
    assert!(
        matches!(got.ids.as_ref(), MatchIds::SeqBits { .. }),
        "{tree:?}"
    );
    let expected = Library::read_matches(&f.db, &BrowseScope::All, tree, None).unwrap();
    let live =
        Library::read_matches(&f.db, &BrowseScope::All, &ConditionTree::default(), None).unwrap();
    let inventory = change_cursor(&f.db).unwrap().unwrap();
    assert_eq!(got.ids.covers_all_live(inventory), Some(expected == live));
    let mut stmt = f.db.prepare("SELECT id, seq FROM image").unwrap();
    let rows: Vec<(String, i64)> = stmt
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))
        .unwrap()
        .collect::<Result<_, _>>()
        .unwrap();
    for (id, seq) in rows {
        let want = expected.contains(&id);
        assert_eq!(got.ids.contains(&id), want, "{id} for {tree:?}");
        assert_eq!(got.ids.includes_live_seq(seq), want, "{seq} for {tree:?}");
    }
    for outside in [i64::MIN, -1, 0, 10_000, i64::MAX] {
        assert!(!got.ids.includes_live_seq(outside), "{outside}");
    }
    assert!(!got.ids.contains("missing"));
    assert_eq!(got.ids.len(), expected.len(), "{tree:?}");
    assert_eq!(got.fingerprint, xor(&expected), "{tree:?}");
    got.fingerprint
}

#[test]
fn tag_trees_match_the_sql_filter_image_by_image() {
    let f = fixture();
    use ContentRating::{Explicit, General, Sensitive};
    for t in [
        tree(vec![any(vec![Term::Group {
            id: "group".into(),
            tags: vec![label("t1"), label("t3")],
        }])]),
        tree(vec![none(vec![Term::Group {
            id: "group".into(),
            tags: vec![label("t1"), label("t3")],
        }])]),
        tree(vec![any(vec![tag("t1", &[])])]),
        tree(vec![any(vec![tag("t1", &["t2"])])]),
        tree(vec![none(vec![tag("t1", &[])])]),
        tree(vec![none(vec![tag("t1", &["t3"])])]),
        tree(vec![any(vec![tag("t1", &[]), tag("t3", &["t1"])])]),
        tree(vec![any(vec![tag("t1", &[])]), any(vec![tag("t2", &[])])]),
        tree(vec![any(vec![tag("t1", &[])]), none(vec![tag("t2", &[])])]),
        tree(vec![any(vec![
            tag("t1", &[]),
            rating(&[General, Explicit]),
        ])]),
        tree(vec![
            any(vec![tag("t2", &[])]),
            any(vec![rating(&[Sensitive])]),
        ]),
        tree(vec![
            any(vec![tag("t2", &[])]),
            none(vec![rating(&[General])]),
        ]),
        tree(vec![
            any(vec![tag("t3", &[])]),
            none(vec![Term::TaggingUnfinished]),
        ]),
        tree(vec![any(vec![Term::TaggingUnfinished, tag("t1", &[])])]),
        tree(vec![
            any(vec![Term::TaggingUnfinished]),
            any(vec![tag("t2", &[])]),
        ]),
        tree(vec![any(vec![rating(&[])]), any(vec![tag("t1", &[])])]),
        tree(vec![none(vec![rating(&[])]), any(vec![tag("t1", &[])])]),
        // Only on trashed images, and not in this library at all.
        tree(vec![any(vec![tag("gone", &[])])]),
        tree(vec![none(vec![tag("gone", &[])])]),
        tree(vec![any(vec![tag("elsewhere", &[])])]),
        // A tag the library lacks leaves an empty condition in its local tree.
        tree(vec![any(vec![])]),
        tree(vec![none(vec![])]),
        tree(vec![any(vec![tag("t1", &[])]), none(vec![])]),
    ] {
        assert!(MatchIds::compactable(&t), "{t:?}");
        check(&f, &t);
    }
}

#[test]
fn collected_ranges_use_the_original_collection_time_and_fall_back_to_import() {
    let f = fixture();
    f.db.execute_batch(
        "UPDATE image SET collected_at=10 WHERE seq=1;
         UPDATE image SET collected_at=100 WHERE seq=11;",
    )
    .unwrap();
    let conditions = tree(vec![any(vec![Term::Collected {
        after: Some(10),
        before: Some(12),
    }])]);

    let ids = Library::read_matches(&f.db, &BrowseScope::All, &conditions, None).unwrap();
    assert_eq!(
        ids.iter().map(String::as_str).collect::<Vec<_>>(),
        ["i01", "i10"]
    );
    check(&f, &conditions);
    f.db.execute("UPDATE image SET collected_at=99 WHERE seq=1", [])
        .unwrap();
    let ids = Library::read_matches(&f.db, &BrowseScope::All, &conditions, None).unwrap();
    assert_eq!(ids.iter().map(String::as_str).collect::<Vec<_>>(), ["i10"]);
    check(&f, &conditions);
}

#[test]
fn folder_conditions_include_descendants_on_both_paths() {
    let f = fixture();
    f.db.execute_batch(
        "INSERT INTO folder(id,name,parent_id,ord,created_at) VALUES
         ('root','Root',NULL,0,0), ('child','Child','root',0,0),
         ('grandchild','Grandchild','child',0,0), ('elsewhere','Elsewhere',NULL,1,0);
         INSERT INTO folder_member(folder_id,image_id,added_at) VALUES
         ('root','i01',0), ('child','i01',0), ('grandchild','i02',0),
         ('child','i07',0), ('elsewhere','i03',0);",
    )
    .unwrap();
    let folder = |id: &str| Term::Folder {
        id: id.into(),
        library_id: None,
    };
    let subtree = tree(vec![any(vec![folder("root")])]);
    let ids = Library::read_matches(&f.db, &BrowseScope::All, &subtree, None).unwrap();
    assert_eq!(
        ids.iter().map(String::as_str).collect::<Vec<_>>(),
        ["i01", "i02"]
    );
    check(&f, &subtree);
    check(
        &f,
        &tree(vec![none(vec![folder("root")]), any(vec![tag("t1", &[])])]),
    );
    check(
        &f,
        &tree(vec![any(vec![folder("missing"), folder("elsewhere")])]),
    );
}

#[test]
fn source_link_conditions_use_only_the_url_field() {
    let f = fixture();
    f.db.execute_batch(
        "INSERT INTO image_source (image_id,source,location,recorded_at,note,url) VALUES
         ('i01','file','local.png',0,NULL,'https://EXAMPLE.com/Ａ%_'),
         ('i02','file','https://example.com/a%_',0,NULL,NULL),
         ('i03','eagle','https://example.com/a%_',0,'https://example.com/a%_',NULL),
         ('i04','eagle','elsewhere',0,NULL,'https://example.com/abx'),
         ('i07','file','trashed.png',0,NULL,'https://example.com/a%_');
         UPDATE image SET note_manual='https://example.com/a%_' WHERE seq=5;",
    )
    .unwrap();
    let conditions = tree(vec![any(vec![Term::SourceLink {
        text: "example.com/a%_".into(),
    }])]);
    assert!(!MatchIds::compactable(&conditions));
    let matched = f
        .lib
        .tracked_matches(&BrowseScope::All, &conditions)
        .unwrap();
    assert_eq!(matched.ids.len(), 1);
    assert!(matched.ids.contains("i01"));
}

#[test]
fn single_grade_and_failure_filters_keep_their_own_index_views() {
    let f = fixture();
    let rated = tree(vec![any(vec![rating(&[ContentRating::General])])]);
    let got = f.lib.tracked_matches(&BrowseScope::All, &rated).unwrap();
    assert!(matches!(got.ids.as_ref(), MatchIds::Rated { .. }));
    let inventory = change_cursor(&f.db).unwrap().unwrap();
    assert_eq!(got.ids.covers_all_live(inventory), Some(false));
    let failed = tree(vec![none(vec![Term::TaggingUnfinished])]);
    let got = f.lib.tracked_matches(&BrowseScope::All, &failed).unwrap();
    assert!(matches!(got.ids.as_ref(), MatchIds::ExceptFailed { .. }));
    assert_eq!(got.ids.covers_all_live(inventory), Some(false));

    // Leave one live grade; the remaining failed tagging belongs to trashed rows.
    f.db.execute_batch(
        "UPDATE image SET deleted_at=1 WHERE seq IN (3,6);
         UPDATE image SET rating_manual='general' WHERE deleted_at IS NULL;",
    )
    .unwrap();
    let current = change_cursor(&f.db).unwrap().unwrap();
    for t in [&rated, &failed] {
        let got = f.lib.tracked_matches(&BrowseScope::All, t).unwrap();
        assert_eq!(got.ids.covers_all_live(current), Some(true));
        assert_eq!(got.ids.covers_all_live(inventory), None);
    }
}

#[test]
fn writes_update_the_bits_and_unrelated_ones_keep_the_proof() {
    let f = fixture();
    let t = tree(vec![
        any(vec![tag("t1", &[])]),
        none(vec![rating(&[ContentRating::Explicit])]),
    ]);
    let mut previous = check(&f, &t);
    let first = previous;
    let mut step = |sql: &str, changes: bool| {
        f.db.execute_batch(sql).unwrap();
        let now = check(&f, &t);
        assert_eq!(now != previous, changes, "{sql}");
        previous = now;
    };
    step("UPDATE image SET note_manual='x' WHERE seq=2;", false);
    step(&tagged(1, "t1"), true);
    // Unrated image 4 becomes explicit and leaves.
    step(
        "UPDATE image SET rating_manual='explicit' WHERE seq=4;",
        true,
    );
    step("UPDATE image SET deleted_at=1 WHERE seq=2;", true);
    step(
        "DELETE FROM effective_tag_mat WHERE image_id='i06' AND tag_id='t1';",
        true,
    );
    step("UPDATE image SET deleted_at=NULL WHERE seq=2;", true);
    step(&format!("{}{}", image(41), tagged(41, "t1")), true);
    step(
        "DELETE FROM effective_tag_mat WHERE image_id IN ('i01','i41') AND tag_id='t1';
         INSERT INTO effective_tag_mat(image_id,tag_id) VALUES ('i06','t1');
         UPDATE image SET rating_manual=NULL WHERE seq=4;",
        true,
    );
    // The same members as at the start prove the same way.
    assert_eq!(previous, first);
}

#[test]
fn without_a_dense_index_the_same_members_prove_the_same_way() {
    let dir = tempfile::tempdir().unwrap();
    let lib = Library::create(&dir.path().join("lib"), "A").unwrap();
    let db = Connection::open(lib.info().root.join(super::super::DB_FILE)).unwrap();
    db.execute_batch(&format!(
        "{}{}{}{}",
        image(1),
        image(1000),
        tagged(1, "t1"),
        tagged(1000, "t1")
    ))
    .unwrap();
    let t = tree(vec![any(vec![tag("t1", &[])])]);
    let got = lib.tracked_matches(&BrowseScope::All, &t).unwrap();
    assert!(matches!(got.ids.as_ref(), MatchIds::Listed(_)));
    assert_eq!(
        got.ids
            .covers_all_live(change_cursor(&db).unwrap().unwrap()),
        None
    );
    let expected = Library::read_matches(&db, &BrowseScope::All, &t, None).unwrap();
    assert_eq!(expected.len(), 2);
    assert_eq!(got.fingerprint, xor(&expected));
}

#[test]
fn text_other_scopes_and_the_whole_wall_keep_the_sql_path() {
    let f = fixture();
    let words = tree(vec![any(vec![tag("t1", &[]), text("i0")])]);
    assert!(!MatchIds::compactable(&words));
    assert!(!MatchIds::compactable(&ConditionTree::default()));
    let got = f.lib.tracked_matches(&BrowseScope::All, &words).unwrap();
    assert!(matches!(got.ids.as_ref(), MatchIds::Listed(_)));
    let tagged = tree(vec![any(vec![tag("t1", &[])])]);
    let got = f.lib.tracked_matches(&BrowseScope::Trash, &tagged).unwrap();
    let MatchIds::Listed(ids) = got.ids.as_ref() else {
        panic!("the trash is answered by SQL");
    };
    assert_eq!(
        ids.iter().map(String::as_str).collect::<Vec<_>>(),
        ["i14", "i28"]
    );
}

#[test]
fn search_alternating_memberships_reuse_both_proofs() {
    let queries = [
        tree(vec![any(vec![tag("t1", &[])])]),
        tree(vec![none(vec![tag("t2", &[])])]),
    ];
    let libraries: Vec<_> = (0..4).map(|_| fixture()).collect();
    let warm: Vec<_> = libraries
        .iter()
        .map(|f| {
            queries
                .each_ref()
                .map(|q| f.lib.tracked_matches(&BrowseScope::All, q).unwrap())
        })
        .collect();
    super::super::MEMBERSHIP_READS.set(0);
    for i in 0..40 {
        for (f, pair) in libraries.iter().zip(&warm) {
            let hit = f
                .lib
                .tracked_matches(&BrowseScope::All, &queries[i % 2])
                .unwrap();
            assert_eq!(hit.fingerprint, pair[i % 2].fingerprint);
            assert_eq!(hit.ids.len(), pair[i % 2].ids.len());
        }
    }
    assert_eq!(super::super::MEMBERSHIP_READS.get(), 0);
}

#[test]
fn search_oversized_key_bypasses_both_slots_and_writes_expire_them() {
    let f = fixture();
    let read = |q: &ConditionTree| f.lib.tracked_matches(&BrowseScope::All, q).unwrap();
    let a = tree(vec![any(vec![tag("t1", &[])])]);
    let b = tree(vec![any(vec![tag("t2", &[])])]);
    let first = read(&a);
    let second = read(&b);
    let huge = tree(vec![any(vec![Term::Group {
        id: "x".repeat(8 * 1024 * 1024),
        tags: vec![label("t1")],
    }])]);
    assert_eq!(read(&huge).fingerprint, first.fingerprint);
    assert!(Arc::ptr_eq(&first, &read(&a)));
    assert!(Arc::ptr_eq(&second, &read(&b)));
    f.db.execute_batch(&format!(
        "{}{}{}",
        image(41),
        tagged(41, "t1"),
        tagged(41, "t2")
    ))
    .unwrap();
    assert_eq!(read(&a).ids.len(), first.ids.len() + 1);
    assert_eq!(read(&b).ids.len(), second.ids.len() + 1);
}

#[test]
fn orientation_refines_visible_tag_grade_and_time_matches() {
    use super::orientation::Orientation;
    let f = fixture();
    f.db.execute("UPDATE image SET width=4 WHERE seq=10", [])
        .unwrap();
    let query = tree(vec![
        any(vec![tag("t1", &[])]),
        any(vec![rating(&[ContentRating::General])]),
        any(vec![Term::Collected {
            after: Some(10),
            before: Some(30),
        }]),
    ]);
    let ids = |shape| {
        f.lib
            .filter_image_ids(&BrowseScope::All, &query, shape)
            .unwrap()
    };
    assert_eq!(ids(None), BTreeSet::from(["i10".into(), "i20".into()]));
    assert_eq!(
        ids(Some(Orientation::Landscape)),
        BTreeSet::from(["i10".into()])
    );
    assert_eq!(
        ids(Some(Orientation::Square)),
        BTreeSet::from(["i20".into()])
    );
}

#[test]
fn empty_intersection_skips_remaining_tag_postings() {
    use super::super::TAG_READS;

    let f = fixture();
    let conditions = tree(vec![
        any(vec![tag("gone", &[])]),
        none(vec![tag("t1", &[]), tag("t2", &[])]),
    ]);
    TAG_READS.set(0);
    assert_eq!(check(&f, &conditions), [0; 32]);
    assert_eq!(TAG_READS.get(), 1);
}

#[test]
fn large_tag_expansion_matches_sql_beyond_the_parameter_limit() {
    let f = fixture();
    register(&f.db).unwrap();
    let mut tags: Vec<_> = (0..33_000).map(|i| label(&format!("tag-{i}"))).collect();
    tags.push(label("t1"));
    let mut term = text("no filename matches this");
    if let Term::Text { tags: hits, .. } = &mut term {
        *hits = tags;
    }
    let query = tree(vec![any(vec![term])]);
    let expected = tree(vec![any(vec![tag("t1", &[])])]);
    let read = |tree| Library::read_matches(&f.db, &BrowseScope::All, tree, None).unwrap();
    assert_eq!(read(&query), read(&expected));
}

#[test]
fn large_folder_disjunction_matches_both_paths_with_overlapping_roots() {
    let f = fixture();
    f.db.execute_batch(
        "INSERT INTO folder(id,name,parent_id,ord,created_at) VALUES
         ('root','Root',NULL,0,0), ('child','Child','root',0,0);
         INSERT INTO folder_member(folder_id,image_id,added_at) VALUES
         ('root','i01',0), ('child','i02',0);",
    )
    .unwrap();
    let folder = |id| Term::Folder {
        id,
        library_id: None,
    };
    let mut roots: Vec<_> = (0..1100).map(|i| folder(format!("absent-{i}"))).collect();
    roots.extend([folder("root".into()), folder("child".into())]);
    let query = tree(vec![any(roots)]);
    let expected = BTreeSet::from(["i01".into(), "i02".into()]);
    assert_eq!(check(&f, &query), xor(&expected));
}
