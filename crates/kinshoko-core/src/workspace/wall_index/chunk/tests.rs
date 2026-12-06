use super::*;

#[test]
fn binary_and_legacy_chunks_preserve_the_offline_projection() {
    let legacy = br#"[{"id":"a","sha256":"s","seq":2,"width":1,"height":2,"adult":true,"deleted":false},{"id":"b","sha256":"ss","seq":1,"width":0,"height":0,"deleted":true,"set":{"key":"pixiv:42","page":0}}]"#;
    let mut images = decode(legacy).unwrap();
    images[0].id = "絵\0one".into();
    images[1].id = "絵\0two".into();
    images[0].imported_at = i64::MIN;
    images[1].width = u32::MAX;
    images[0].tags = ["live tag".to_owned()].into_iter().collect();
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
        assert!(after.tags.iter().next().is_none() && after.folders.is_empty());
    }
    assert_eq!(restored.len(), images.len());
    for end in 0..encoded.len() {
        assert!(decode(&encoded[..end]).is_err());
    }
    let mut trailing = encoded;
    trailing.push(0);
    assert!(decode(&trailing).is_err());
}
