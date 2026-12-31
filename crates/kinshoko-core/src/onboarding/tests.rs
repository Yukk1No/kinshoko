use super::*;
use GuideStep::*;

#[test]
fn first_launch_and_upgrade() {
    let state = GuideState::default();
    assert_eq!(state.next_step(), Some(AddFirstLibrary));
    assert_eq!(state.completed_count(), 0);
    let upgraded = state.with_existing_library();
    assert_eq!(upgraded.status(AddFirstLibrary), StepStatus::Skipped);
    assert_eq!(upgraded.next_step(), Some(BrowseOrFilterImages));
    assert_eq!(upgraded.completed_count(), 0);
}

#[test]
fn completion_wins_and_reopening_resumes() {
    let state = GuideState::default()
        .skip(AddFirstLibrary)
        .complete(AddFirstLibrary);
    assert_eq!(state.clone().complete(AddFirstLibrary), state);
    assert_eq!(state.clone().with_existing_library(), state);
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
            "AddFirstLibrary": "Completed",
            "FutureStep": {"x": 42},
            "PinReferenceImage": "Deferred"
        },
        "extra": [1, 2]
    });
    let state: GuideState = serde_json::from_value(json.clone()).unwrap();
    assert_eq!(state.completed_count(), 1);
    assert_eq!(state.status(PinReferenceImage), StepStatus::Pending);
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
        let updated = loaded.state.complete(AddFirstLibrary);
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
fn automatic_upgrade_preserves_future_first_step_status() {
    let json = serde_json::json!({
        "guide_version": 3,
        "steps": {"AddFirstLibrary": {"deferred": true}}
    });
    let state: GuideState = serde_json::from_value(json.clone()).unwrap();
    let upgraded = state.with_existing_library();
    assert_eq!(
        serde_json::to_value(&upgraded).unwrap()["steps"],
        json["steps"]
    );
    assert_eq!(upgraded.complete(AddFirstLibrary).completed_count(), 1);
}
