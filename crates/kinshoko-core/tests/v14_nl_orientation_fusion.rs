use super::*;
use crate::{
    approx::BuiltinApproxTable,
    library::{SafeMode, SafeModeScope, TagEdit, TagNamespace, TagRef, TagTranslations},
    search::CatalogSearch,
};
use std::{cell::Cell, sync::atomic::AtomicBool};

const KEY: &str = "private-sentinel-937514";
struct Mock<'a> {
    hidden: &'a str,
    calls: Cell<usize>,
}

impl Transport for Mock<'_> {
    fn post(&self, wire: &Wire, call: &Call) -> Result<Response, Error> {
        let body = wire.payload();
        for secret in [KEY, self.hidden, "private-tag", "private-library", ".png"] {
            assert!(!body.contains(secret));
        }
        call.write(|| {
            self.calls.set(self.calls.get() + 1);
            Ok(body.len())
        })?;
        let data: Value = serde_json::from_str(body).unwrap();
        let reply = match self.calls.get() {
            1 => {
                let text = json!({
                    "version":1, "groups":[], "colors":null, "frame":null,
                    "orientation":"landscape", "unresolved":[]
                })
                .to_string();
                json!({"status":"completed","output":[{"role":"assistant","type":"message",
                    "content":[{"type":"output_text","text":text}]}]})
            }
            2 => {
                let input: Value = serde_json::from_str(data["input"].as_str().unwrap()).unwrap();
                let items = input["items"].as_array().unwrap();
                assert_eq!(items.len(), 2);
                let mut answers = Vec::new();
                for (i, item) in items.iter().enumerate() {
                    assert_eq!(item["frame"], "landscape");
                    answers.push(json!({"name":item["ref"],"type":"predicate","probability":i}));
                }
                json!({"answers":answers})
            }
            3 => return Err(Error::Timeout),
            4 | 5 => {
                return Ok(Response {
                    status: if self.calls.get() == 4 { 503 } else { 429 },
                    body: KEY.into(),
                    retry_after: None,
                });
            }
            _ => panic!("unexpected request"),
        };
        Ok(Response {
            status: 200,
            body: reply.to_string().into_bytes(),
            retry_after: None,
        })
    }
}

#[test]
fn orientation_fusion() {
    // Isolate the process-wide active request budget from other tests.
    if std::env::var_os("KINSHOKO_FUSION_CHILD").is_none() {
        let status = std::process::Command::new(std::env::current_exe().unwrap())
            .env("KINSHOKO_FUSION_CHILD", "1")
            .args(["--exact", std::thread::current().name().unwrap()])
            .status()
            .unwrap();
        assert!(status.success());
        return;
    }
    let dir = tempfile::tempdir().unwrap();
    let app = dir.path().join("app");
    let search = CatalogSearch::new(
        app.clone(),
        TagTranslations::default(),
        BuiltinApproxTable::bundled(),
    );
    let session = WorkspaceSession::new(app, SafeMode::new(true, SafeModeScope::Explicit), search);
    let lib = session
        .with_libraries(|d| d.create(&dir.path().join("lib"), "private-library"))
        .unwrap();
    session.configure_library(&lib);
    let ids = [(0, 4, 3), (1, 6, 3), (2, 4, 3), (3, 3, 4), (4, 100, 98)].map(|(seed, w, h)| {
        let path = dir.path().join(format!("{seed}.png"));
        image::RgbaImage::from_pixel(w, h, image::Rgba([seed, 1, 2, 255]))
            .save(&path)
            .unwrap();
        lib.import(crate::library::ImportSource { paths: vec![path] })
            .wait()
            .items[0]
            .outcome
            .image_id()
            .unwrap()
            .to_owned()
    });
    let add = |name: &str| TagEdit::Add {
        tag: TagRef::Named {
            namespace: TagNamespace::General,
            name: name.into(),
            lang: "en".into(),
        },
    };
    lib.edit_tags(&ids[..3], &[add("clouds")]).unwrap();
    lib.edit_tags(&ids[2..3], &[add("private-tag")]).unwrap();
    for (i, id) in ids.iter().enumerate() {
        lib.replace_source_rating(
            &crate::library::FactSource::model("test"),
            id,
            Some(crate::library::RatingFact {
                rating: if i == 2 {
                    ContentRating::Explicit
                } else {
                    ContentRating::General
                },
                score: Some(0.9),
            }),
        )
        .unwrap();
    }
    let cards = session
        .with_workspace_resources(|w, d, c| {
            w.select_all(
                d,
                c,
                &WorkspaceQuery {
                    limit: 20,
                    ..Default::default()
                },
                false,
            )
        })
        .unwrap();
    let hidden = &cards
        .iter()
        .find(|card| card.image_id == ids[2])
        .unwrap()
        .id;
    let mock = Mock {
        hidden,
        calls: Cell::new(0),
    };
    let vault = vault::offline(dir.path());
    let mut view = vault.view().unwrap();
    let cancel = AtomicBool::new(false);
    let search = SearchSession::new(&session, &vault, view.revision, &mock, &cancel);
    let expected = |indices: &[usize]| {
        cards
            .iter()
            .filter(|card| indices.iter().any(|&i| ids[i] == card.image_id))
            .map(|card| card.id.clone())
            .collect::<Vec<_>>()
    };
    for (query, indices) in [
        ("\u{6a2a}\u{56fe}", &[0, 1][..]),
        ("\u{7ad6}\u{56fe}", &[3]),
        ("\u{65b9}\u{56fe}", &[4]),
        ("clouds and landscape", &[0, 1]),
    ] {
        let draft = search.draft(query).unwrap();
        assert_eq!(draft.failure, Some(Failure::project(Error::NotConfigured)));
        assert_eq!(
            search.execute(&draft, false).unwrap().ids,
            expected(indices)
        );
    }
    let mut edited = search.draft("landscape").unwrap();
    edited.search.intent.orientation = Some(Frame::Portrait);
    assert_eq!(search.execute(&edited, false).unwrap().ids, expected(&[3]));
    for query in ["landscape portrait", "five stars landscape"] {
        let draft = search.draft(query).unwrap();
        assert_eq!(draft.search.intent.unresolved, [query]);
        assert!(draft.search.input.is_none());
    }
    assert_eq!(mock.calls.get(), 0);
    view = vault
        .change(
            view.revision,
            Change::Add(
                Provider::OpenAi,
                Some("test-model".into()),
                Some("test-model".into()),
                Secret::new(KEY.into()).unwrap(),
            ),
        )
        .unwrap();
    for channel in [Channel::Understand, Channel::Decide] {
        view = vault
            .change(
                view.revision,
                Change::Route(channel, Some(view.profiles[0].id.clone())),
            )
            .unwrap();
    }
    let search = SearchSession::new(&session, &vault, view.revision, &mock, &cancel);
    let draft = search.draft("wide").unwrap();
    assert_eq!(draft.failure, None);
    let ranked = search.execute(&draft, true).unwrap();
    assert_eq!(ranked.status, Some(RankStatus::Ranked));
    assert_eq!(
        ranked.ids,
        expected(&[0, 1]).into_iter().rev().collect::<Vec<_>>()
    );
    for error in [Error::Timeout, Error::Server, Error::Limited(30)] {
        let draft = search.draft("landscape").unwrap();
        assert_eq!(draft.failure, Some(Failure::project(error)));
        let result = search.execute(&draft, false).unwrap();
        assert_eq!(result.ids, expected(&[0, 1]));
        let receipt = json!([draft.failure, draft.search.intent, result.ids]);
        assert!(!receipt.to_string().contains(KEY));
    }
    view = vault
        .change(view.revision, Change::Route(Channel::Understand, None))
        .unwrap();
    let disabled = SearchSession::new(&session, &vault, view.revision, &mock, &cancel);
    let draft = disabled.draft("square").unwrap();
    assert_eq!(draft.failure, Some(Failure::project(Error::NotConfigured)));
    assert_eq!(disabled.execute(&draft, false).unwrap().ids, expected(&[4]));
    assert_eq!(mock.calls.get(), 5);
}

#[test]
fn local_orientation_preserves_multi_word_tags() {
    for (query, tag) in [
        ("long hair and landscape", "long hair"),
        ("landscape and long hair", "long hair"),
        ("long hair landscape", "long hair"),
        ("landscape and land art", "land art"),
    ] {
        let intent = local(query).unwrap();
        assert!(matches!(intent.orientation, Some(Frame::Landscape)));
        assert_eq!(intent.groups.len(), 1);
        let group = &intent.groups[0];
        assert!(matches!(group.op, Operation::Must));
        assert_eq!(group.quote, tag);
        assert_eq!(group.any.len(), 1);
        assert_eq!(group.any[0].name, tag);
    }
}

#[test]
fn local_tag_skips_words_consumed_by_orientation() {
    let intent = local("wallpaper ratio and wallpaper art").unwrap();
    assert!(matches!(intent.orientation, Some(Frame::Landscape)));
    assert_eq!(intent.groups.len(), 1);
    let group = &intent.groups[0];
    assert_eq!(group.quote, "wallpaper art");
    assert_eq!(group.any.len(), 1);
    assert_eq!(group.any[0].name, "wallpaper art");
}

#[test]
fn conjunctions_keep_literal_tag_spelling_with_or_without_orientation() {
    for suffix in ["", " landscape"] {
        let query = format!("café noir\u{3000}AnD\u{a0}C++ art{suffix}");
        let intent = local(&query).unwrap();
        assert_eq!(
            intent
                .groups
                .iter()
                .map(|g| g.quote.as_str())
                .collect::<Vec<_>>(),
            ["café noir", "C++ art"]
        );
        intent.validate(&query).unwrap();
    }
}

#[test]
fn incomplete_conjunctions_remain_editable() {
    for query in ["landscape and", "AND portrait", "art and AND square"] {
        let intent = local(query).unwrap();
        assert_eq!(intent.unresolved, [query]);
        assert!(intent.draft(query, &[]).unwrap().input.is_none());
    }
}

#[test]
fn repeated_multilingual_fragments_preserve_literal_offsets() {
    for (query, tag) in [
        (
            "\u{6a2a}\u{56fe}\u{6bd4}\u{4f8b}\u{6bd4}\u{4f8b} art",
            "\u{6bd4}\u{4f8b} art",
        ),
        (
            "\u{6a2a}\u{56fe}\u{6bd4}\u{4f8b}\u{6bd4}\u{4f8b}\u{6bd4}\u{4f8b} art",
            "\u{6bd4}\u{4f8b}\u{6bd4}\u{4f8b} art",
        ),
        ("wallpaper\u{3000}ratio, ratio + neon", "ratio + neon"),
        ("land_art\u{ff0c}landscape", "land_art"),
        ("landscape and café 🦊", "café 🦊"),
        ("landscape and candy land", "candy land"),
    ] {
        let intent = local(query).unwrap();
        assert!(matches!(intent.orientation, Some(Frame::Landscape)));
        assert_eq!(intent.groups.len(), 1, "{query}");
        assert_eq!(intent.groups[0].quote, tag);
        assert_eq!(intent.groups[0].any[0].name, tag);
        intent.validate(query).unwrap();
    }
}
