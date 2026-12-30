use kinshoko_core::library::{BrowseScope, Library};
use serde_json::json;

#[test]
fn legacy_smart_query_round_trips_without_orientation() {
    let old = json!({"exact": true, "conditions": [
        {"any": [{"kind":"collected","withinDays":7}], "negate":false}
    ]});
    let input = Library::decode_filter_input(&old.to_string()).unwrap();
    assert!(input.orientation.is_none());
    assert_eq!(serde_json::to_value(input).unwrap(), old);
}

#[test]
fn orientation_sql_agrees_with_memory() {
    let dir = tempfile::tempdir().unwrap();
    let lib = Library::create(&dir.path().join("lib"), "A").unwrap();
    let db = rusqlite::Connection::open(lib.info().root.join("library.sqlite")).unwrap();
    let cases = [
        (100, 100, "square"),
        (100, 98, "square"),
        (98, 100, "square"),
        (100, 97, "landscape"),
        (97, 100, "portrait"),
        (0, 100, ""),
        (100, 0, ""),
        (0, 0, ""),
    ];
    for (i, (w, h, _)) in cases.iter().enumerate() {
        db.execute(
            "INSERT INTO image(id,sha256,size,format,rel_path,width,height,orientation,original_name,imported_at)
             VALUES (?1,?1,1,'png',?1,?2,?3,1,?1,1)",
            rusqlite::params![i.to_string(), w, h],
        )
        .unwrap();
    }
    for name in ["landscape", "portrait", "square"] {
        let value = json!({"conditions":[], "orientation":name});
        let input = Library::decode_filter_input(&value.to_string()).unwrap();
        let orientation = input.orientation.unwrap();
        let ids = lib
            .filter_image_ids(&BrowseScope::All, &Default::default(), Some(orientation))
            .unwrap();
        for (i, (w, h, expected)) in cases.iter().enumerate() {
            assert_eq!(orientation.matches(*w, *h), name == *expected);
            assert_eq!(ids.contains(&i.to_string()), name == *expected);
        }
    }
}

#[test]
fn multilingual_drafts_keep_unrecognized_words_and_condition_order() {
    for text in [
        "横图四星以上未归类最近七天 海辺",
        "横長 星4以上 未分類 過去7日間 海辺",
        "LANDSCAPE 4 stars or more unassigned last 7 days 海辺",
    ] {
        let draft = Library::parse_filter_draft(text);
        assert_eq!(
            serde_json::to_value(draft).unwrap(),
            json!({
                "conditions": [
                    {"orientation":"landscape"}, {"minStars":4},
                    "unassigned", "lastSevenDays"
                ],
                "keywords":["海辺"]
            })
        );
    }
}

#[test]
fn ambiguous_and_unknown_terms_stay_editable() {
    let draft = Library::parse_filter_draft("本月五星竖图, 方图 壁纸比例 Sky portraits 15 stars");
    assert_eq!(
        serde_json::to_value(draft).unwrap(),
        json!({
            "conditions":["thisMonth", {"stars":5}, {"orientation":"portrait"},
                          {"orientation":"square"}, {"orientation":"landscape"}],
            "keywords":["Sky","portraits","15","stars"]
        })
    );
    for input in [
        "今月 星5 縦長 正方形",
        "this month five stars portrait square",
    ] {
        let draft = Library::parse_filter_draft(input);
        assert_eq!(
            serde_json::to_value(draft.conditions).unwrap(),
            json!(["thisMonth", {"stars":5}, {"orientation":"portrait"}, {"orientation":"square"}])
        );
        assert!(draft.keywords.is_empty());
    }
}
