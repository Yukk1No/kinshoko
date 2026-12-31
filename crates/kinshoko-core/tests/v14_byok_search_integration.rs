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
    mode: &'a str,
    calls: Cell<usize>,
    session: &'a WorkspaceSession,
    cancel: &'a AtomicBool,
}
impl Transport for Mock<'_> {
    fn post(&self, w: &Wire, call: &Call) -> Result<Response, Error> {
        let body = w.payload();
        for secret in [KEY, self.hidden, "private-tag", "private-library", ".png"] {
            assert!(!body.contains(secret));
        }
        let data: Value = serde_json::from_str(body).unwrap();
        let decide = data.get("questions").is_some();
        if decide && self.mode == "before" {
            self.session.visibility().revoke();
        }
        call.write(|| {
            self.calls.set(self.calls.get() + 1);
            Ok(body.len())
        })?;
        if !decide && self.mode == "cancel-offline" {
            self.cancel.store(true, Ordering::Release);
            return Err(Error::Offline);
        }
        if !decide && self.mode == "draft-switch" {
            self.session
                .visibility()
                .try_commit_safe_mode(|s| s.on = true, |_| Ok::<_, ()>(()))
                .unwrap();
        }
        if !decide && self.mode == "bad-intent" {
            return Ok(Response {
                status: 200,
                body: KEY.into(),
                retry_after: None,
            });
        }
        let mut status = 200;
        let reply = if !decide {
            let text=json!({"version":1,"groups":[{"op":"must","quote":"clouds","any":[{"ns":"general","name":"clouds"}]}],"frame":null,"colors":null,"unresolved":[]}).to_string();
            if w.target().ends_with("generateContent") {
                json!({"candidates":[{"finishReason":"STOP","content":{"parts":[{"text":text}]}}]})
            } else {
                assert!(w.target().ends_with("/responses"));
                json!({"status":"completed","output":[{"role":"assistant","type":"message","content":[{"type":"output_text","text":text}]}]})
            }
        } else {
            let input: Value = serde_json::from_str(
                data.get("state")
                    .unwrap_or(&data["input"])
                    .as_str()
                    .unwrap(),
            )
            .unwrap();
            let items = input["items"].as_array().unwrap();
            assert!(body.len() <= 8192);
            assert_eq!(items.len(), if self.mode == "window" { 24 } else { 2 });
            assert_eq!(w.target().ends_with("/systemone"), self.mode == "jev");
            for item in items {
                assert_eq!(item.as_object().unwrap().len(), 2);
                assert!(item["ref"].as_str().unwrap().starts_with('q'));
                assert_eq!(item["frame"], "landscape");
            }
            match self.mode {
                "cancel" => self.cancel.store(true, Ordering::Release),
                "switch" => {
                    self.session
                        .visibility()
                        .try_commit_safe_mode(|s| s.on = true, |_| Ok::<_, ()>(()))
                        .unwrap();
                }
                "workspace-change" => {
                    let root = self.session.device_dir().parent().unwrap().join("another");
                    self.session
                        .with_libraries(|device| device.create(&root, "another"))
                        .unwrap();
                }
                "timeout" => return Err(Error::Timeout),
                "429" => status = 429,
                "500" => status = 503,
                "bad" => {
                    return Ok(Response {
                        status,
                        body: format!("{{{KEY}").into_bytes(),
                        retry_after: None,
                    });
                }
                _ => (),
            }
            let mut answers = if data["questions"].is_array() {
                json!([])
            } else {
                json!({})
            };
            for (i, item) in items.iter().enumerate() {
                let id = item["ref"].as_str().unwrap();
                if let Some(a) = answers.as_array_mut() {
                    a.push(json!({"name":id,"type":"predicate","probability":u8::from(i==1)}));
                } else {
                    answers[id] = json!({"type":"noul","noul":u8::from(i==1)});
                }
            }
            if self.mode == "phantom" {
                answers[self.hidden] = json!({"type":"noul","noul":1});
            }
            json!({"answers":answers})
        };
        Ok(Response {
            status,
            body: if status == 200 {
                reply.to_string()
            } else {
                KEY.into()
            }
            .into_bytes(),
            retry_after: None,
        })
    }
}

#[test]
fn offline_search_matrix() {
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
    let ids = [0, 1, 2, 3].map(|seed| {
        let path = dir.path().join(format!("{seed}.png"));
        image::RgbaImage::from_pixel(4, 3, image::Rgba([seed, 1, 2, 255]))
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
    for mode in [
        "missing",
        "open",
        "gemini",
        "jev",
        "phantom",
        "cancel",
        "cancel-offline",
        "before",
        "timeout",
        "429",
        "500",
        "bad",
        "bad-intent",
        "draft-switch",
        "switch",
        "workspace-change",
        "window",
    ] {
        let tmp = tempfile::tempdir().unwrap();
        let vault = vault::offline(tmp.path());
        let mut view = vault.view().unwrap();
        if mode != "missing" {
            for ch in [Channel::Understand, Channel::Decide] {
                let p = match (mode, ch) {
                    ("open", _) | ("jev", Channel::Understand) => Provider::OpenAi,
                    ("jev", _) => Provider::Jev,
                    _ => Provider::Gemini,
                };
                let model = Some("test-model".into());
                let (u, d) = match ch {
                    Channel::Understand => (model, None),
                    Channel::Decide => (None, model),
                };
                view = vault
                    .change(
                        view.revision,
                        Change::Add(p, u, d, Secret::new(KEY.into()).unwrap()),
                    )
                    .unwrap();
                view = vault
                    .change(
                        view.revision,
                        Change::Route(ch, Some(view.profiles.last().unwrap().id.clone())),
                    )
                    .unwrap();
            }
        }
        if matches!(mode, "switch" | "draft-switch") {
            session
                .visibility()
                .try_commit_safe_mode(|s| s.on = false, |_| Ok::<_, ()>(()))
                .unwrap();
        }
        if mode == "window" {
            for seed in 4..29 {
                let path = dir.path().join(format!("{seed}.png"));
                image::RgbaImage::from_pixel(4, 3, image::Rgba([seed, 1, 2, 255]))
                    .save(&path)
                    .unwrap();
                let id = lib
                    .import(crate::library::ImportSource { paths: vec![path] })
                    .wait()
                    .items[0]
                    .outcome
                    .image_id()
                    .unwrap()
                    .to_owned();
                lib.edit_tags(std::slice::from_ref(&id), &[add("clouds")])
                    .unwrap();
                lib.replace_source_rating(
                    &crate::library::FactSource::model("test"),
                    &id,
                    Some(crate::library::RatingFact {
                        rating: ContentRating::General,
                        score: Some(0.9),
                    }),
                )
                .unwrap();
            }
        }
        let cancel = AtomicBool::new(false);
        let mock = Mock {
            hidden,
            mode,
            calls: Cell::new(0),
            session: &session,
            cancel: &cancel,
        };
        let search = SearchSession::new(&session, &vault, view.revision, &mock, &cancel);
        if mode == "open" {
            let blocked = search.draft("private-tag").unwrap();
            assert_eq!(blocked.failure, Some(Failure::project(Error::Privacy)));
            assert!(blocked.search.input.is_none());
            assert_eq!(mock.calls.get(), 0);
        }
        if mode == "cancel-offline" {
            let draft = search.draft("clouds").unwrap();
            assert_eq!(draft.failure, Some(Failure::project(Error::Cancelled)));
            assert!(draft.search.input.is_some());
            assert_eq!(mock.calls.get(), 1);
            continue;
        }
        if mode == "draft-switch" {
            assert!(matches!(search.draft("clouds"), Err(Error::Expired)));
            assert_eq!(mock.calls.get(), 1);
            continue;
        }
        let draft = search.draft("clouds").unwrap();
        assert_eq!(
            draft.failure.is_some(),
            matches!(mode, "missing" | "bad-intent")
        );
        if let Some(f) = &draft.failure {
            assert!(!format!("{f} {f:?} {}", serde_json::to_string(f).unwrap()).contains(KEY));
        }
        assert!(draft.search.input.is_some());
        let local = search.execute(&draft, false).unwrap();
        let result = search.execute(&draft, true);
        assert_eq!(
            mock.calls.get(),
            match mode {
                "missing" => 0,
                "before" => 1,
                _ => 2,
            }
        );
        match mode {
            "before" | "switch" => {
                assert!(matches!(result, Err(Error::Expired)));
                continue;
            }
            "workspace-change" => {
                assert!(matches!(result, Err(Error::Conflict)));
                continue;
            }
            _ => (),
        }
        let result = result.unwrap();
        if mode == "window" {
            assert_eq!(result.ids.len(), 27);
            assert_eq!(result.status, Some(RankStatus::Ranked));
            let mut expected = local.ids;
            expected.swap(0, 1);
            assert_eq!(result.ids, expected);
            continue;
        }
        assert_eq!(result.ids.len(), 2);
        assert!(!result.ids.contains(hidden));
        if matches!(mode, "open" | "gemini" | "jev" | "bad-intent") {
            assert_eq!(result.status, Some(RankStatus::Ranked));
            assert_eq!(result.ids, local.ids.into_iter().rev().collect::<Vec<_>>());
        } else {
            let Some(RankStatus::Local(f)) = result.status else {
                panic!("{mode}")
            };
            let expected = match mode {
                "missing" => Error::NotConfigured,
                "timeout" => Error::Timeout,
                "cancel" => Error::Cancelled,
                "429" => Error::Limited(30),
                "500" => Error::Server,
                _ => Error::InvalidReply,
            };
            assert_eq!(f, Failure::project(expected), "{mode}");
            assert!(!format!("{f} {f:?} {}", serde_json::to_string(&f).unwrap()).contains(KEY));
            assert_eq!(result.ids, local.ids);
        }
    }
}
