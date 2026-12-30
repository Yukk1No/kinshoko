use super::*;
#[test]
fn ai_guard() {
    for q in [
        "C:\\secret",
        "/home/me",
        "file:secret",
        "sk-test",
        "My Library",
    ] {
        assert!(Request::understand(q, &["my library"]).is_err());
    }
}
use std::{cell::Cell, fs, io};
const KEY: &str = "sentinel-only-header-704982";
const DRAFT: &str = r#"{"version":1,"groups":[{"op":"exclude","quote":"no text","any":[{"ns":"general","name":"text"}]}],"colors":null,"frame":null,"unresolved":[]}"#;
fn key() -> Secret {
    Secret::new(KEY.as_bytes().to_vec()).unwrap()
}
fn candidate() -> Candidate {
    Candidate {
        visible: true,
        complete: true,
        sources: vec![Source::OnlineGeneral],
        matched_public_tags: vec![PublicTag::Backlighting; 10],
        ready_colors: vec![[55, 95, 128]; 4],
        frame: Some(Frame::Portrait),
    }
}
#[test]
fn ai_intent() {
    assert!(IntentV1::parse("no text", DRAFT).is_ok());
    for raw in [
        DRAFT.replace("exclude", "sql"),
        DRAFT.replace("general", "private"),
        DRAFT.replace("no text", "fabricated"),
        DRAFT.replace("1,", r#"1,"version":1,"#),
        DRAFT.replace("1,", r#"1,"tool":1,"#),
        DRAFT.replace("null", r#"{"value":"square","quote":"no text"}"#),
        DRAFT.replace("text\"}", "text\\u0000\"}"),
        DRAFT.replace("1,", "2,"),
        format!("{DRAFT}[]"),
    ] {
        assert!(IntentV1::parse("no text", &raw).is_err(), "{raw}");
    }
    assert!(unique(br#"{"items":[{"k":1,"k":2}]}"#).is_err());
    assert!(matches!(unique(&vec![0; 131073]), Err(Error::TooLarge)));
}
#[test]
fn ai_understanding_envelopes() {
    let r = Request::understand("no text", &[]).unwrap();
    for (p, path, auth, v) in [
        (
            Provider::OpenAi,
            "/responses",
            "Authorization",
            json!({"status":"completed","output":[{"type":"message","role":"assistant","content":[{"type":"output_text","text":DRAFT}]}]}),
        ),
        (
            Provider::Anthropic,
            "/messages",
            "x-api-key",
            json!({"stop_reason":"end_turn","content":[{"type":"text","text":DRAFT}]}),
        ),
        (
            Provider::Gemini,
            ":generateContent",
            "x-goog-api-key",
            json!({"candidates":[{"finishReason":"STOP","content":{"parts":[{"text":DRAFT}]}}]}),
        ),
        (
            Provider::Compatible {
                base: "https://example.org/proxy/v1".into(),
                format: Format::Strict,
            },
            "/chat/completions",
            "Authorization",
            json!({"choices":[{"finish_reason":"stop","message":{"content":DRAFT}}]}),
        ),
    ] {
        let k = key();
        let w = providers::encode(&p, "model", &r, &k).unwrap();
        assert!(w.target().ends_with(path));
        assert_eq!(w.authentication(), auth);
        assert!(!w.payload().contains(KEY));
        assert!(matches!(
            providers::decode(&p, "model", &r, &v),
            Ok(Reply::Draft(_))
        ));
        for bad in [
            json!({}),
            json!({"tool_calls":[]}),
            json!({"model":"wrong"}),
        ] {
            assert!(providers::decode(&p, "model", &r, &bad).is_err())
        }
    }
}
#[test]
fn ai_projection() {
    for source in [
        Source::Sensitive,
        Source::Questionable,
        Source::Explicit,
        Source::Offline,
        Source::Deleted,
        Source::Unknown,
    ] {
        let mut denied = candidate();
        denied.sources.push(source);
        assert!(Request::decide("q", &[], Task::Predicate, &[candidate(), denied]).is_err());
    }
    let mut hidden = candidate();
    hidden.visible = false;
    let mut incomplete = candidate();
    incomplete.complete = false;
    let r = Request::decide(
        "q",
        &[],
        Task::Predicate,
        &[candidate(), hidden, incomplete, candidate()],
    )
    .unwrap();
    let preview = r.preview();
    let items = preview["items"].as_array().unwrap();
    assert_eq!(items.len(), 2);
    for i in items {
        assert_eq!(i.as_object().unwrap().len(), 4);
        assert_eq!(i["tags"], json!(vec!["backlighting"; 8]));
        assert_eq!(i["palette"], json!(vec!["#335588"; 3]));
        assert_eq!(i["frame"], "portrait");
        assert!(i["ref"].is_string());
    }
}
#[test]
fn ai_decisions() {
    for p in [Provider::OpenAi, Provider::Gemini, Provider::Jev] {
        for task in [Task::Predicate, Task::Choice, Task::Rubric] {
            let mut hidden = candidate();
            hidden.visible = false;
            let r = Request::decide(
                "q",
                &[],
                task,
                &[candidate(), hidden, candidate(), candidate()],
            )
            .unwrap();
            let k = key();
            let w = providers::encode(&p, "model", &r, &k).unwrap();
            let body = unique(w.payload().as_bytes()).unwrap();
            let open = p == Provider::OpenAi;
            assert_eq!(
                w.authentication(),
                if p == Provider::Gemini {
                    "x-goog-api-key"
                } else {
                    "Authorization"
                }
            );
            assert!(w.target().ends_with(if p == Provider::Jev {
                "/systemone"
            } else {
                "/decisions"
            }));
            assert_eq!(
                unique(
                    body[if p == Provider::Jev { "state" } else { "input" }]
                        .as_str()
                        .unwrap()
                        .as_bytes()
                )
                .unwrap(),
                r.preview()
            );
            let mut results = if open { json!([]) } else { json!({}) };
            for (i, item) in r.preview()["items"]
                .as_array()
                .unwrap()
                .iter()
                .enumerate()
                .rev()
            {
                let id = item["ref"].as_str().unwrap();
                let prob: f64 = if i == 0 { 0.2 } else { 0.9 };
                let mut a = match (task, open) {
                    (Task::Predicate, true) => json!({"type":"predicate","probability":prob}),
                    (Task::Predicate, false) => {
                        json!({"type":"noul","noul":prob,"confidence":prob.max(1.0-prob)})
                    }
                    (Task::Choice, true) => {
                        json!({"type":"choice","choice":"color","confidence":0.7,"probabilities":[{"value":"color","probability":0.7},{"value":"abstain","probability":0.1},{"value":"composition","probability":0.2}]})
                    }
                    (Task::Choice, false) => {
                        json!({"type":"choice","choice":"color","confidence":0.7,"probabilities":{"composition":0.2,"color":0.7,"abstain":0.1}})
                    }
                    (Task::Rubric, true) => {
                        json!({"type":"score","score":1.5,"confidence":0.6,"probabilities":[{"value":2,"label":"strong match","probability":0.6},{"value":1,"label":"partial match","probability":0.3},{"value":0,"label":"no match","probability":0.1}]})
                    }
                    (Task::Rubric, false) => {
                        json!({"type":"score","score":1.5,"confidence":0.6,"probabilities":{"0":0.1,"1":0.3,"2":0.6}})
                    }
                };
                if i == 1 {
                    a = json!({"type":"refusal"})
                }
                if open {
                    a["name"] = json!(id);
                    results.as_array_mut().unwrap().push(a)
                } else {
                    results[id] = a
                }
            }
            let mut v = json!({"answers":results});
            let Reply::Decisions(a) = providers::decode(&p, "model", &r, &v).unwrap() else {
                panic!()
            };
            assert_eq!(a.decisions()[&2].outcome, Outcome::Refused);
            match task {
                Task::Predicate => assert_eq!(a.moves(), [(0, 3), (3, 0)]),
                Task::Choice => assert!(matches!(
                    a.decisions()[&0].outcome,
                    Outcome::Chosen("color", _)
                )),
                Task::Rubric => assert!(matches!(
                    a.decisions()[&0].outcome,
                    Outcome::Scored(0.75, _)
                )),
            }
            let id = r.preview()["items"][0]["ref"].as_str().unwrap().to_owned();
            let bad = if open {
                &mut v["answers"][2]
            } else {
                &mut v["answers"][id]
            };
            bad["confidence"] = json!(1.1);
            assert!(providers::decode(&p, "model", &r, &v).is_err());
            assert!(providers::decode(&p, "model", &r, &json!({"answers":[]})).is_err());
        }
    }
}

struct Gate(Cell<bool>);
impl Permit for Gate {
    fn check(&self) -> Result<(), Error> {
        if self.0.get() {
            Ok(())
        } else {
            Err(Error::Cancelled)
        }
    }
    fn commit(
        &self,
        write: &mut dyn FnMut() -> io::Result<usize>,
    ) -> Result<io::Result<usize>, Error> {
        self.check()?;
        Ok(write())
    }
}
struct Mock<'a>(&'a Gate, Cell<usize>);
impl Transport for Mock<'_> {
    fn post(&self, w: &Wire, c: &Call) -> Result<Response, Error> {
        assert_eq!(w.target(), "https://api.openai.com/v1/responses");
        assert!(!w.payload().contains(KEY));
        c.write(|| {
            self.1.set(self.1.get() + 1);
            Ok(1)
        })?;
        self.0.0.set(false);
        c.write(|| panic!("must not write after cancellation"))?;
        unreachable!()
    }
}
#[test]
fn ai_vault_and_transport() {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path();
    let v = vault::offline(root);
    let gate = Gate(Cell::new(true));
    let mock = Mock(&gate, Cell::new(0));
    let send = |revision| {
        v.submit(
            revision,
            Request::understand("no text", &[]).unwrap(),
            &mock,
            &gate,
        )
    };
    assert!(matches!(send(0), Err(Error::NotConfigured)));
    let add = || Change::Add(Provider::OpenAi, Some("model".into()), None, key());
    let view = v.change(0, add()).unwrap();
    struct Probe;
    impl Transport for Probe {
        fn post(&self, w: &Wire, c: &Call) -> Result<Response, Error> {
            c.check()?;
            assert_eq!(
                unique(w.payload().as_bytes())?["input"],
                "portrait with clouds"
            );
            let draft = DRAFT
                .replace("no text", "clouds")
                .replace("exclude", "must");
            let reply = json!({"status":"completed","output":[{"type":"message","role":"assistant","content":[{"type":"output_text","text":draft}]}]});
            Ok(Response {
                status: 200,
                retry_after: None,
                body: reply.to_string().into_bytes(),
            })
        }
    }
    let probe = Request::probe(view.profiles[0].id.clone(), Channel::Understand).unwrap();
    assert!(matches!(
        v.submit(1, probe, &Probe, &gate),
        Ok(Reply::Draft(_))
    ));
    assert!(matches!(send(1), Err(Error::NotConfigured)));
    let id = view.profiles[0].id.clone();
    assert_eq!(v.change(0, add()).unwrap_err(), Error::Conflict);
    v.change(1, Change::Route(Channel::Understand, Some(id.clone())))
        .unwrap();
    let view = v
        .change(
            2,
            Change::Add(Provider::Jev, None, Some("decision".into()), key()),
        )
        .unwrap();
    v.change(
        3,
        Change::Route(Channel::Decide, Some(view.profiles[1].id.clone())),
    )
    .unwrap();
    check_ranking(&v);
    let path = root.join("byok/profiles.v1.dpapi");
    let tmp = path.with_extension("dpapi.tmp");
    fs::write(&tmp, b"residue").unwrap();
    let reopened = vault::offline(root);
    let view = reopened.view().unwrap();
    assert!(!tmp.exists());
    assert_eq!(view.profiles.len(), 2);
    assert!(!format!("{view:?}{}", serde_json::to_string(&view).unwrap()).contains(KEY));
    let bytes = fs::read(&path).unwrap();
    assert!(!bytes.windows(KEY.len()).any(|s| s == KEY.as_bytes()));
    assert!(matches!(send(2), Err(Error::Conflict)));
    assert_eq!(mock.1.get(), 0);
    assert!(matches!(send(4), Err(Error::Cancelled)));
    assert_eq!(mock.1.get(), 1);
    assert!(matches!(send(4), Err(Error::Cancelled)));
    assert_eq!(mock.1.get(), 1);
    v.change(
        4,
        Change::Rotate(
            id.clone(),
            Secret::new(b"replacement-123".to_vec()).unwrap(),
        ),
    )
    .unwrap();
    assert!(
        v.change(5, Change::Remove(id))
            .unwrap()
            .understand
            .is_none()
    );
    fs::write(&path, b"KSBYOK\x01wrong-device").unwrap();
    assert_eq!(v.change(0, add()).unwrap_err(), Error::Locked);
    assert_eq!(fs::read(&path).unwrap(), b"KSBYOK\x01wrong-device");
    assert!(v.change(0, Change::Reset).unwrap().profiles.is_empty());
    fs::write(root.join("library.sqlite"), []).unwrap();
    assert_eq!(v.change(1, add()).unwrap_err(), Error::Storage);
    #[cfg(not(windows))]
    assert!(matches!(
        Vault::new(&crate::data_dirs::DataDirs::resolve(root, None)),
        Err(Error::Unsupported)
    ));
}
#[test]
fn ai_status() {
    for (status, expected) in [
        (401, Error::Auth),
        (403, Error::Denied),
        (429, Error::Limited(30)),
        (503, Error::Server),
        (302, Error::Endpoint),
        (400, Error::InvalidReply),
    ] {
        let e = Response {
            status,
            retry_after: None,
            body: KEY.into(),
        }
        .check()
        .unwrap_err();
        assert_eq!(e, expected);
        assert!(!format!("{e:?}").contains(KEY));
    }
    let gate = Gate(Cell::new(true));
    let call = Call {
        gate: &gate,
        generation: 0,
        deadline: Instant::now(),
    };
    assert_eq!(call.write(|| panic!()), Err(Error::Timeout));
}

#[cfg(windows)]
#[test]
fn ai_windows_dpapi() {
    let tmp = tempfile::tempdir().unwrap();
    let dirs = crate::data_dirs::DataDirs::resolve(tmp.path(), Some(tmp.path().into()));
    let v = Vault::new(&dirs).unwrap();
    v.change(
        0,
        Change::Add(Provider::Jev, None, Some("model".into()), key()),
    )
    .unwrap();
    assert_eq!(v.view().unwrap().profiles.len(), 1);
    let path = tmp.path().join("byok/profiles.v1.dpapi");
    let mut raw = fs::read(&path).unwrap();
    *raw.last_mut().unwrap() ^= 1;
    fs::write(path, raw).unwrap();
    assert_eq!(v.view().unwrap_err(), Error::Locked);
}
#[test]
fn ai_budget() {
    let id = "synthetic-profile".to_string();
    let lease = budget::Lease::acquire(id.clone()).unwrap();
    assert!(matches!(
        budget::Lease::acquire(id.clone()),
        Err(Error::Limited(1))
    ));
    assert!(matches!(
        lease.finish(Ok(Response {
            status: 429,
            retry_after: Some(61),
            body: vec![]
        })),
        Err(Error::Limited(61))
    ));
    drop(lease);
    assert!(matches!(budget::Lease::acquire(id), Err(Error::Limited(_))));
}
#[cfg(unix)]
#[test]
fn ai_vault_rejects_link() {
    let tmp = tempfile::tempdir().unwrap();
    let outside = tempfile::tempdir().unwrap();
    std::os::unix::fs::symlink(outside.path(), tmp.path().join("byok")).unwrap();
    assert_eq!(
        vault::offline(tmp.path()).view().unwrap_err(),
        Error::Storage
    );
    assert_eq!(outside.path().read_dir().unwrap().count(), 0);
}

#[test]
fn ai_distribution_integrity_and_local_fallback() {
    let p = Provider::Jev;
    let r = Request::decide("q", &[], Task::Rubric, &[candidate(), candidate()]).unwrap();
    let data = r.preview();
    let ids = data["items"]
        .as_array()
        .unwrap()
        .iter()
        .map(|i| i["ref"].as_str().unwrap())
        .collect::<Vec<_>>();
    let mut v = json!({"answers":{}});
    v["answers"][ids[0]] = json!({"type":"refusal"});
    v["answers"][ids[1]] = json!({"type":"score","confidence":0.6,"score":1.5,"probabilities":{"0":0.1,"1":0.3,"2":0.6}});
    let Reply::Decisions(a) = providers::decode(&p, "model", &r, &v).unwrap() else {
        panic!()
    };
    assert!(a.moves().is_empty());
    for (name, value) in [
        ("score", json!(1.3)),
        ("probabilities", json!({"0":0.2,"1":0.3,"2":0.6})),
        ("probabilities", json!({"0":0.1,"1":0.3,"3":0.6})),
        ("probabilities", json!({"0":-0.1,"1":0.5,"2":0.6})),
        ("type", json!("noul")),
    ] {
        let mut invalid = v.clone();
        invalid["answers"][ids[1]][name] = value;
        assert!(matches!(
            providers::decode(&p, "model", &r, &invalid),
            Err(Error::InvalidReply)
        ))
    }
    assert!(matches!(
        providers::decode(
            &Provider::Gemini,
            "model",
            &r,
            &json!({"promptFeedback":{"blockReason":"SAFETY"}})
        ),
        Err(Error::Refused)
    ));
}
#[test]
fn ai_colors_and_quotes() {
    let mut draft = unique(DRAFT.as_bytes()).unwrap();
    draft["colors"] = json!({"all":[[56,94,152]],"any":[],"quote":"blue","tolerance":"medium"});
    draft["frame"] = json!({"value":"portrait","quote":"portrait"});
    let parse = |v: &Value| IntentV1::parse("no text blue portrait", &v.to_string());
    assert!(parse(&draft).is_ok());
    for invalid in [
        json!([[0, 1, 256]]),
        json!([[1, 2]]),
        json!(vec![[0, 1, 2]; 7]),
    ] {
        draft["colors"]["all"] = invalid;
        assert!(parse(&draft).is_err())
    }
}

#[test]
fn ai_jev_preserves_resolved_model_for_alias() {
    let request = Request::decide("q", &[], Task::Predicate, &[candidate(), candidate()]).unwrap();
    let mut reply = json!({"model":"jev-1.13.0","answers":{}});
    for item in request.preview()["items"].as_array().unwrap() {
        reply["answers"][item["ref"].as_str().unwrap()] = json!({"type":"noul","noul":0.7});
    }
    let Reply::Decisions(answers) =
        providers::decode(&Provider::Jev, "jev-latest", &request, &reply).unwrap()
    else {
        panic!()
    };
    assert_eq!(answers.requested_model, "jev-latest");
    assert_eq!(answers.actual_model.as_deref(), Some("jev-1.13.0"));
    assert!(providers::decode(&Provider::Gemini, "jev-latest", &request, &reply).is_err());
    reply["model"] = json!(42);
    assert!(providers::decode(&Provider::Jev, "jev-latest", &request, &reply).is_err());
}

#[test]
fn ai_openai_reasoning_and_one_assistant_message() {
    let request = Request::understand("no text", &[]).unwrap();
    let message = json!({"type":"message","role":"assistant","status":"completed","content":[{"type":"output_text","text":DRAFT}]});
    let reasoning = json!({"type":"reasoning","id":"rs_1","summary":[]});
    let decode = |output: Value| {
        providers::decode(
            &Provider::OpenAi,
            "model",
            &request,
            &json!({"status":"completed","output":output}),
        )
    };
    assert!(matches!(
        decode(json!([reasoning, message])),
        Ok(Reply::Draft(_))
    ));
    for output in [
        json!([reasoning]),
        json!([message, message]),
        json!([{"type":"function_call"},message]),
        json!([message,{"type":"web_search_call"}]),
    ] {
        assert!(matches!(decode(output), Err(Error::InvalidReply)));
    }
    let mut wrong_role = message.clone();
    wrong_role["role"] = json!("user");
    assert!(decode(json!([reasoning, wrong_role])).is_err());
    let mut refused = message;
    refused["content"] = json!([{"type":"refusal"}]);
    assert!(matches!(
        decode(json!([reasoning, refused])),
        Err(Error::Refused)
    ));
}

#[test]
fn ai_exact_exclusion() {
    let query = "要蓝发不要紫发";
    let raw = json!({"version":1,"groups":[
        {"op":"must","quote":"蓝发","any":[{"ns":"general","name":"蓝发"}]},
        {"op":"exclude","quote":"不要紫发","any":[{"ns":"general","name":"紫发"}]}
    ],"colors":null,"frame":null,"unresolved":[]});
    let draft = |tags: &[ScopedTag]| {
        IntentV1::parse(query, &raw.to_string())
            .unwrap()
            .draft(query, tags)
            .unwrap()
    };
    let tag = |id, name| ScopedTag {
        id,
        names: vec![name],
        namespace: crate::library::TagNamespace::General,
        visible: true,
        rating: Some(crate::library::ContentRating::General),
    };
    let mut tags = vec![tag("a", "蓝发"), tag("b", "紫发"), tag("c", "浅紫发")];
    let input = draft(&tags).input.unwrap();
    assert!(input.exact);
    assert!(!input.conditions[0].negate);
    assert!(input.conditions[1].negate);
    assert!(
        matches!(&input.conditions[1].any[..],[crate::search::TermInput::Tag{id,..}] if id=="b")
    );
    tags[1].visible = false;
    assert!(draft(&tags).input.is_none());
    tags[1].visible = true;
    tags[1].rating = None;
    assert!(draft(&tags).input.is_none());
}

#[test]
fn ai_rerank_privacy_fallback() {
    let mut denied = candidate();
    denied.sources.push(Source::Unknown);
    let result = Rerank::prepare(1, "q", &[], Task::Predicate, &[candidate(), denied])
        .err()
        .unwrap();
    assert_eq!(result.order, vec![0, 1]);
    assert_local_failure(result.status, "AI privacy check failed");
}

fn assert_local_failure(status: RankStatus, expected: &str) {
    let RankStatus::Local(failure) = status else {
        panic!("expected local fallback");
    };
    let failure: crate::error_projection::Failure = failure;
    assert_eq!(failure.to_string(), expected);
    assert_eq!(
        serde_json::to_value(&failure).unwrap(),
        json!({"code":"system","detail":expected})
    );
    let debug = format!("{failure:?}");
    for secret in [KEY, "Authorization", "Bearer", "private-response"] {
        assert!(!debug.contains(secret));
    }
}

// Reuse the vault test's active route so configuration changes cannot
// invalidate a concurrent test's in-flight generation.
fn check_ranking(vault: &Vault) {
    struct Script(Result<Value, Error>);
    impl Transport for Script {
        fn post(&self, w: &Wire, c: &Call) -> Result<Response, Error> {
            c.check()?;
            assert!(w.target().ends_with("/systemone"));
            if self.0 == Err(Error::Limited(47)) {
                return Ok(Response {
                    status: 429,
                    retry_after: Some(47),
                    body: vec![],
                });
            }
            Ok(Response {
                status: 200,
                retry_after: None,
                body: self.0.clone()?.to_string().into_bytes(),
            })
        }
    }
    let mut rows: Vec<_> = (0..30).map(|_| candidate()).collect();
    rows[1].visible = false;
    for row in &mut rows[5..24] {
        row.complete = false
    }
    let plan = || {
        Rerank::prepare(4, "q", &[], Task::Predicate, &rows)
            .ok()
            .unwrap()
    };
    let gate = Gate(Cell::new(true));
    let batch = plan();
    let preview = batch.preview();
    let items = preview["items"].as_array().unwrap();
    assert_eq!(items.len(), 4);
    let mut answers = json!({});
    for (item, answer) in items.iter().zip([
        json!({"type":"noul","noul":0.1,"confidence":0.9}),
        json!({"type":"refusal"}),
        json!({"type":"noul","noul":0.7,"confidence":0.7}),
        json!({"type":"noul","noul":0.7,"confidence":0.8}),
    ]) {
        answers[item["ref"].as_str().unwrap()] = answer;
    }
    let result = batch.submit(vault, &Script(Ok(json!({"answers":answers}))), &gate);
    assert_eq!(result.status, RankStatus::Partial);
    let mut expected: Vec<_> = (0..30).collect();
    expected[..5].copy_from_slice(&[3, 1, 2, 4, 0]);
    assert_eq!(result.order, expected);
    let evidence = result.answers.unwrap();
    assert_eq!(evidence.decisions()[&2].reason, Reason::Refusal);
    assert_eq!(evidence.decisions()[&0].confidence, Some(0.9));
    for (error, expected) in [
        (Error::InvalidReply, "Invalid AI response"),
        (Error::Auth, "AI authentication failed"),
        (Error::Timeout, "AI request timed out"),
        (Error::Limited(47), "AI rate limit reached (47s)"),
        (Error::Cancelled, "AI request cancelled"),
    ] {
        gate.0.set(error != Error::Cancelled);
        let script = if error == Error::InvalidReply {
            Ok(json!({"answers":{}, "private-response":format!("Authorization: Bearer {KEY}")}))
        } else {
            Err(error)
        };
        let result = plan().submit(vault, &Script(script), &gate);
        assert_local_failure(result.status, expected);
        assert_eq!(result.order, (0..30).collect::<Vec<_>>());
    }
}

#[test]
fn ai_namespace_aliases_or_and_filters() {
    use crate::library::{ContentRating, TagNamespace, Vocabulary, VocabularyTag};
    let query = "sky or cloud, prefer sun, tall and blue";
    let raw = json!({"version":1,"groups":[
        {"op":"exclude","quote":"sky or cloud","any":[{"name":"sky","ns":"work"},{"name":"cloud","ns":"general"}]},
        {"op":"prefer","quote":"sun","any":[{"name":"sun","ns":"general"}]}
    ],"frame":{"value":"portrait","quote":"tall"},"colors":{"all":[[0,0,255]],"any":[],"tolerance":"tight","quote":"blue"},"unresolved":[]});
    let make = |id, namespace, names| ScopedTag {
        id,
        namespace,
        names,
        visible: true,
        rating: Some(ContentRating::General),
    };
    let mut tags = vec![
        make("1", TagNamespace::General, vec!["sky"]),
        make("2", TagNamespace::Work, vec!["sky series", "ＳＫＹ"]),
        make("3", TagNamespace::General, vec!["cloud"]),
        make("4", TagNamespace::General, vec!["sun"]),
    ];
    let parse = || IntentV1::parse(query, &raw.to_string()).unwrap();
    let draft = parse().draft(query, &tags).unwrap();
    let mut vocabulary = Vocabulary {
        revision: 1,
        safe_mode: true,
        safe_mode_scope: Default::default(),
        personal_approx: vec![],
        tags: tags
            .iter()
            .map(|t| VocabularyTag {
                id: t.id.into(),
                namespace: t.namespace,
                names: vec![],
                aliases: vec![],
                external: vec![t.names[0].into()],
                count: 1,
                source_names: vec![],
            })
            .collect(),
    };
    let resolve = |v: &Vocabulary| {
        draft.resolve(|i| {
            crate::search::Search::new(v, &crate::approx::BuiltinApproxTable::bundled())
                .resolve(i, "en")
        })
    };
    let tree = resolve(&vocabulary).unwrap();
    assert_eq!(tree.conditions.len(), 1);
    assert!(tree.conditions[0].negate);
    assert_eq!(tree.conditions[0].any.len(), 2);
    assert!(matches!(&tree.conditions[0].any[0],crate::search::Term::Tag{tag,..} if tag.id=="2"));
    assert_eq!(draft.prefer.len(), 1);
    assert!(matches!(
        draft.intent.frame.as_ref().unwrap().value,
        Frame::Portrait
    ));
    let filter = draft.intent.colors.as_ref().unwrap().filter();
    assert_eq!(filter.all, [[0, 0, 255]]);
    assert_eq!(filter.tolerance, crate::library::ColorTolerance::Tight);
    assert!(Frame::Portrait.matches(100, 200));
    assert!(!Frame::Square.matches(0, 0));
    assert!(!Frame::Landscape.matches(100, 200));
    vocabulary.tags.remove(2);
    assert_eq!(resolve(&vocabulary), Err(Error::Conflict));
    tags.push(make("5", TagNamespace::Work, vec!["sky"]));
    let ambiguous = parse().draft(query, &tags).unwrap();
    assert!(ambiguous.input.is_none());
    assert_eq!(ambiguous.issues[0].alternatives, ["2", "5"]);
    let mut intent = parse();
    intent.unresolved.push("cloud".into());
    assert!(intent.draft(query, &tags[..4]).unwrap().input.is_none());
}
