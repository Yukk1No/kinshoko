use super::*;
use std::time::Instant;

fn database() -> rusqlite::Connection {
    let mut db = rusqlite::Connection::open_in_memory().unwrap();
    crate::library::store::migrate(&mut db).unwrap();
    db
}

fn collect(tx: &Transaction, tags: &[WorkTag]) -> Vec<String> {
    let index = tags::index(Default::default());
    resolve(tx, &index, tags.iter())
        .unwrap()
        .collect::<Result<_, _>>()
        .unwrap()
}

#[test]
fn work_tags_statement_runs() {
    let mut db = database();
    let tx = db.transaction().unwrap();
    let mut batch: Vec<_> = (0..257)
        .map(|i| WorkTag::from(format!("original{i}").as_str()))
        .collect();
    let mut ids = Vec::new();
    for (phase, prefix) in [
        ("first", "甲"),
        ("refresh", "乙"),
        ("unchanged", "乙"),
        ("external", "丙"),
    ] {
        if phase == "external" {
            tx.execute(
                "INSERT INTO tag_external(name,tag_id) SELECT id,id FROM tag",
                [],
            )
            .unwrap();
        }
        for (i, tag) in batch.iter_mut().enumerate() {
            tag.translated_name = Some(format!("{prefix}{i}"));
        }
        let start = Instant::now();
        let resolved = collect(&tx, &batch);
        let elapsed = start.elapsed();
        let runs = tx
            .prepare_cached(LOOKUP)
            .unwrap()
            .reset_status(rusqlite::StatementStatus::Run);
        assert_eq!(runs, 3, "{phase}");
        eprintln!("work_tags {phase} runs={runs} {elapsed:?}");
        assert_eq!(resolved.len(), batch.len());
        if !ids.is_empty() {
            assert_eq!(ids, resolved);
        }
        ids = resolved;
    }
}

fn translated(original: &str, translation: &str) -> WorkTag {
    WorkTag {
        name: original.into(),
        translated_name: Some(translation.into()),
    }
}

#[test]
fn refresh_releases_only_the_old_spelling_and_preserves_language() {
    let mut db = database();
    let tx = db.transaction().unwrap();
    let first = collect(&tx, &[translated("one", "甲")]);
    tx.execute("UPDATE tag_source_name SET lang='ja' WHERE name='甲'", [])
        .unwrap();
    let ids = collect(
        &tx,
        &[
            translated(" one ", " 乙 "),
            translated("two", "甲"),
            translated("three", "乙"),
            "甲".into(),
            "乙".into(),
        ],
    );
    assert_eq!(first[0], ids[0]);
    assert_eq!(ids[1], ids[3]);
    assert_eq!(ids[0], ids[4]);
    assert_ne!(ids[2], ids[4]);
    let lang: String = tx
        .query_row(
            "SELECT lang FROM tag_source_name WHERE name='乙'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(lang, "ja");
}

#[test]
fn primary_beats_alias_and_external_translations_stay_aliases() {
    let mut db = database();
    let tx = db.transaction().unwrap();
    tx.execute_batch(
        "INSERT INTO tag(id,namespace,created_at) VALUES('a','general',0),('b','general',0),('c','artist',0);
         INSERT INTO tag_external(name,tag_id) VALUES('ext','a');
         INSERT INTO tag_name(tag_id,name,lang) VALUES('a','one','en'),('c','甲','zh-CN'),
             ('a','shared','ja'),('b','shared','ja');
         INSERT INTO tag_alias(tag_id,name,lang) VALUES('b','one',NULL);"
    ).unwrap();
    let tags = [translated("one", "甲"), "甲".into()];
    assert_eq!(collect(&tx, &tags), ["a", "a"]);
    let index = tags::index(Default::default());
    let ambiguous = [WorkTag::from("shared")];
    assert!(matches!(
        resolve(&tx, &index, ambiguous.iter()).unwrap().next(),
        Some(Err(Error::AmbiguousTag(_)))
    ));
    let aliases: i64 = tx
        .query_row(
            "SELECT count(*) FROM tag_alias WHERE tag_id='a'
         AND (name='one' OR (name='甲' AND lang='zh-CN'))",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(aliases, 2);
}

#[test]
fn even_a_blocked_translation_rejudges_only_pixiv_chinese_originals() {
    let mut db = database();
    let tx = db.transaction().unwrap();
    collect(&tx, &["甲".into(), "乙".into(), "丙".into()]);
    tx.execute_batch(
        "UPDATE tag_source_name SET lang='zh-CN';
         UPDATE tag_source_name SET source='other' WHERE name='乙';",
    )
    .unwrap();
    collect(&tx, &[translated("甲", "丙"), translated("乙", "丙")]);
    let language = |text| {
        tx.query_row(
            "SELECT lang FROM tag_source_name WHERE name=?1",
            [text],
            |r| r.get::<_, String>(0),
        )
        .unwrap()
    };
    assert_ne!(language("甲"), "zh-CN");
    assert_eq!(language("乙"), "zh-CN");
    assert_eq!(language("丙"), "zh-CN");
}
