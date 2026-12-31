use super::*;

#[test]
fn binary_and_legacy_chunks_preserve_the_offline_projection() {
    let legacy = br#"[{"id":"a","sha256":"s","seq":2,"width":1,"height":2,"adult":true,"deleted":false},{"id":"b","sha256":"ss","seq":1,"width":0,"height":0,"deleted":true,"set":{"key":"pixiv:42","page":0}}]"#;
    let mut images = decode(legacy).unwrap();
    images[0].id = "絵\0one".into();
    images[1].id = "絵\0two".into();
    images[0].imported_at = i64::MIN;
    images[1].width = u32::MAX;
    images[0].folders = vec!["live folder".into()];
    let encoded = encode(&images).unwrap();
    assert!(encoded.starts_with(b"KFC1"));
    let restored = decode(&encoded).unwrap();
    for (before, after) in images.iter().zip(&restored) {
        assert_eq!(before.effective_rating(), after.effective_rating());
        assert_eq!(before.id, after.id);
        assert_eq!(before.sha256, after.sha256);
        assert_eq!(before.seq, after.seq);
        assert_eq!(before.imported_at, after.imported_at);
        assert_eq!(before.width, after.width);
        assert_eq!(before.height, after.height);
        assert_eq!(before.deleted, after.deleted);
        assert_eq!(before.set, after.set);
        assert!(after.folders.is_empty());
    }
    assert_eq!(restored.len(), images.len());
    for end in 0..encoded.len() {
        assert!(decode(&encoded[..end]).is_err());
    }
    let mut trailing = encoded;
    trailing.push(0);
    assert!(decode(&trailing).is_err());
}

#[test]
fn offline_reads_each_bucket_using_its_own_format_and_digest() {
    use super::super::{Root, digest, offline, open};
    let db = rusqlite::Connection::open_in_memory().unwrap();
    db.execute_batch("CREATE TABLE provider_facts(library_id TEXT PRIMARY KEY, images TEXT)")
        .unwrap();
    open(&db).unwrap();
    let legacy = br#" [{"id":"old","sha256":"s","seq":1,"width":0,"height":0,"adult":true,"deleted":false}]"#;
    let mut rows = decode(legacy).unwrap();
    rows[0].seq = 1024;
    rows[0].id = "new".into();
    let binary = encode(&rows).unwrap();
    let mut root = Root { chunks: Vec::new() };
    for (bucket, bytes) in [(1, binary.as_slice()), (0, legacy.as_slice())] {
        let sum = digest(bytes);
        db.execute(
            "INSERT INTO provider_fact_chunk VALUES ('lib',?1,?2,?3)",
            rusqlite::params![bucket, sum, bytes],
        )
        .unwrap();
        root.chunks.push((bucket, sum));
    }
    let facts = serde_json::to_string(&root).unwrap();
    db.execute("INSERT INTO provider_facts VALUES ('lib',?1)", [&facts])
        .unwrap();
    let (rows, proof) = offline(&db, "lib").unwrap();
    assert_eq!(proof, digest(facts.as_bytes()));
    assert_eq!([rows[0].id.as_str(), rows[1].id.as_str()], ["new", "old"]);
    assert!(
        rows.iter()
            .all(|i| i.effective_rating() == Some(ContentRating::Explicit))
    );

    // A rewritten root invalidates the stored proof. Individual digests alone
    // cannot establish the newest-first ordering required by the inventory.
    root.chunks.reverse();
    db.execute(
        "UPDATE provider_facts SET images=?1",
        [serde_json::to_string(&root).unwrap()],
    )
    .unwrap();
    assert!(offline(&db, "lib").is_err());
}
