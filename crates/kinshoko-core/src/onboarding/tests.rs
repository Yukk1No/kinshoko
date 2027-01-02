use super::*;
use GuideStep::*;

#[test]
fn first_launch_starts_with_pictures() {
    let state = GuideState::default();
    assert_eq!(state.next_step(), Some(Add));
    assert_eq!(state.completed_count(), 0);
}

#[test]
fn completion_wins_and_reopening_resumes() {
    let state = GuideState::default().skip(Add).complete(Add);
    assert_eq!(state.clone().complete(Add), state);
    assert_eq!(state.completed_count(), 1);
    let hidden = state.clone().dismiss();
    assert_eq!(hidden.next_step(), None);
    assert_eq!(hidden.reopen(), state);
    let done = GuideStep::ALL.into_iter().fold(state, GuideState::complete);
    assert_eq!(done.completed_count(), GuideStep::ALL.len());
    assert_eq!(done.next_step(), None);
}

#[test]
fn legacy_and_future_progress_survives_updates() {
    let old: GuideState = serde_json::from_str(r#"{"dismissed":true}"#).unwrap();
    assert_eq!(old, GuideState::default().dismiss());
    let mut json = serde_json::json!({
        "guide_version": 4,
        "steps": {
            "add": "Completed",
            "FutureStep": {"x": 42},
            "pin": "Deferred"
        },
        "extra": [1, 2]
    });
    let state: GuideState = serde_json::from_value(json.clone()).unwrap();
    assert_eq!(state.completed_count(), 1);
    assert_eq!(state.status(Pin), StepStatus::Pending);
    json["dismissed"] = true.into();
    assert_eq!(serde_json::to_value(state.dismiss()).unwrap(), json);
}

#[test]
fn missing_empty_and_corrupt_files_recover() {
    let dir = tempfile::tempdir().unwrap();
    let store = GuideStore::new(dir.path());
    for data in [None, Some(""), Some("{"), Some("null")] {
        if let Some(data) = data {
            std::fs::write(dir.path().join("onboarding.json"), data).unwrap();
        }
        let loaded = store.load();
        assert_eq!(loaded.state, GuideState::default());
        assert!(loaded.failure.is_some());
        let updated = loaded.state.complete(Add);
        store.save(&updated).unwrap();
        let saved = store.load();
        assert!(saved.failure.is_none());
        assert_eq!(saved.state, updated);
    }
}

#[test]
fn concurrent_replacements_publish_only_complete_snapshots() {
    let dir = tempfile::tempdir().unwrap();
    let store = GuideStore::new(dir.path());
    let states = GuideStep::ALL.map(|step| GuideState::default().complete(step));
    store.save(&states[0]).unwrap();
    let barrier = std::sync::Barrier::new(states.len());
    std::thread::scope(|scope| {
        for state in &states {
            scope.spawn(|| {
                barrier.wait();
                for _ in 0..8 {
                    store.save(state).unwrap();
                    let loaded = store.load();
                    assert!(loaded.failure.is_none());
                    assert!(states.contains(&loaded.state));
                }
            });
        }
    });
    assert_eq!(dir.path().read_dir().unwrap().count(), 1);
}

#[test]
fn a_later_step_preserves_future_first_step_status() {
    let json = serde_json::json!({
        "guide_version": 3,
        "steps": {"add": {"deferred": true}}
    });
    let state: GuideState = serde_json::from_value(json.clone()).unwrap();
    let upgraded = state.complete(Shot);
    assert_eq!(
        serde_json::to_value(&upgraded).unwrap()["steps"]["add"],
        json["steps"]["add"]
    );
    assert_eq!(upgraded.complete(Add).completed_count(), 2);
}

#[test]
fn shell_progress_is_explicit_and_replay_safe() {
    let dir = tempfile::tempdir().unwrap();
    let launch = |first_run| GuideStore::for_launch(dir.path(), first_run);
    let mut store = launch(false);
    assert!(!store.read_view().unwrap().should_open);
    assert!(!dir.path().join("onboarding.json").exists());
    let [a, b, ..] = GuideStep::ALL;
    let completed = store.apply(GuideAction::Complete { step: a }).unwrap();
    assert!(!completed.should_open);
    store.apply(GuideAction::Skip { step: a }).unwrap();
    store.apply(GuideAction::Skip { step: b }).unwrap();
    store.apply(GuideAction::Close).unwrap();
    assert!(!launch(false).read_view().unwrap().should_open);
    let reopened = store.apply(GuideAction::Reopen).unwrap();
    assert!(reopened.should_open);
    assert!(store.read_view().unwrap().should_open);
    assert_eq!(reopened.steps[0].status, StepStatus::Completed);
    assert_eq!(reopened.steps[1].status, StepStatus::Skipped);
    assert!(!launch(false).read_view().unwrap().should_open);
    for step in GuideStep::ALL {
        store.apply(GuideAction::Complete { step }).unwrap();
    }
    assert!(!store.read_view().unwrap().should_open);
    assert!(!dir.path().join("settings.json").exists());
}

#[test]
fn corrupt_progress_is_never_automatically_shown_or_overwritten() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("onboarding.json");
    std::fs::write(&path, "{").unwrap();
    let mut store = GuideStore::for_launch(dir.path(), true);
    assert!(store.read_view().is_err());
    assert!(store.apply(GuideAction::Close).is_err());
    assert_eq!(std::fs::read_to_string(path).unwrap(), "{");
}

#[test]
fn new_install_survives_quit_before_the_first_read() {
    let dir = tempfile::tempdir().unwrap();
    drop(GuideStore::for_launch(dir.path(), true));
    assert!(GuideStore::new(dir.path()).read_view().unwrap().should_open);
}

#[test]
fn first_run_offer_survives_partial_progress_until_closed() {
    let dir = tempfile::tempdir().unwrap();
    let mut fresh = GuideStore::for_launch(dir.path(), true);
    assert!(fresh.read_view().unwrap().should_open);
    fresh
        .apply(GuideAction::Complete {
            step: GuideStep::ALL[0],
        })
        .unwrap();
    drop(fresh);
    let mut resumed = GuideStore::new(dir.path());
    let view = resumed.read_view().unwrap();
    assert!(view.should_open);
    assert_eq!(view.steps[0].status, StepStatus::Completed);
    resumed.apply(GuideAction::Close).unwrap();
    drop(resumed);
    let mut closed = GuideStore::new(dir.path());
    assert!(!closed.read_view().unwrap().should_open);
    assert!(closed.apply(GuideAction::Reopen).unwrap().should_open);
    assert!(!GuideStore::new(dir.path()).read_view().unwrap().should_open);
}

#[test]
fn finishing_the_guide_ends_the_offer() {
    let dir = tempfile::tempdir().unwrap();
    let mut fresh = GuideStore::for_launch(dir.path(), true);
    for step in GuideStep::ALL {
        fresh.apply(GuideAction::Complete { step }).unwrap();
    }
    assert!(!GuideStore::new(dir.path()).read_view().unwrap().should_open);
}

#[test]
fn background_progress_never_enrolls_an_upgrade() {
    let dir = tempfile::tempdir().unwrap();
    let mut upgraded = GuideStore::new(dir.path());
    assert!(!upgraded.read_view().unwrap().should_open);
    upgraded
        .apply(GuideAction::Complete {
            step: GuideStep::ALL[0],
        })
        .unwrap();
    let mut restarted = GuideStore::new(dir.path());
    assert!(!restarted.read_view().unwrap().should_open);
    assert!(restarted.apply(GuideAction::Reopen).unwrap().should_open);
    assert!(!GuideStore::new(dir.path()).read_view().unwrap().should_open);
}

#[test]
fn failed_offer_initialization_does_not_prevent_launch() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("data");
    std::fs::write(&path, b"blocked").unwrap();
    let mut store = GuideStore::for_launch(&path, true);
    assert_eq!(std::fs::read(&path).unwrap(), b"blocked");
    std::fs::remove_file(&path).unwrap();
    std::fs::create_dir(&path).unwrap();
    assert!(store.read_view().unwrap().should_open);
    assert!(!GuideStore::new(&path).read_view().unwrap().should_open);
    store
        .apply(GuideAction::Complete {
            step: GuideStep::ALL[0],
        })
        .unwrap();
    assert!(GuideStore::new(&path).read_view().unwrap().should_open);
}

#[test]
fn five_actions_in_prototype_order_do_not_inherit_old_goals() {
    let state: GuideState = serde_json::from_value(serde_json::json!({
        "steps": {"AddFirstLibrary":"Completed", "PinReferenceImage":"Completed"}
    }))
    .unwrap();
    let steps = state.view(false).steps;
    assert_eq!(
        serde_json::to_value(steps.iter().map(|item| item.step).collect::<Vec<_>>()).unwrap(),
        serde_json::json!(["add", "find", "pin", "shot", "stay"])
    );
    assert!(steps.iter().all(|item| item.status == StepStatus::Pending));
    let action: GuideAction =
        serde_json::from_value(serde_json::json!({"kind":"complete","step":"shot"})).unwrap();
    let GuideAction::Complete { step } = action else {
        panic!()
    };
    let saved = serde_json::to_value(state.complete(step)).unwrap();
    assert_eq!(
        saved["steps"],
        serde_json::json!({
            "AddFirstLibrary":"Completed", "PinReferenceImage":"Completed", "shot":"Completed"
        })
    );
}
