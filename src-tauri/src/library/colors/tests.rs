use super::*;
use crate::app_notice::AppNotices;
use kinshoko_core::session::PaletteFillState;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::time::{Duration, Instant};
use tauri::async_runtime::block_on;
use tauri::test::{MockRuntime, mock_builder, mock_context, noop_assets};

const RED: [u8; 3] = [214, 48, 49];

#[derive(Default)]
struct Changes(AtomicUsize);

fn record(app: &AppHandle<MockRuntime>, notice: &AppNotice) {
    if matches!(notice, AppNotice::PaletteFillChanged) {
        app.state::<Changes>().0.fetch_add(1, Ordering::SeqCst);
    }
}

/// 一个登记了 `count` 张红图的资料库。
fn app(dir: &Path, count: u32) -> tauri::App<MockRuntime> {
    let app = mock_builder()
        .manage(LibraryState::new(
            dir.join("device"),
            SafeMode::new(true, SafeModeScope::default()),
        ))
        .manage(Changes::default())
        .manage(AppNotices::<MockRuntime>::new(vec![record]))
        .build(mock_context(noop_assets()))
        .unwrap();
    let state = app.state::<LibraryState>();
    let library = state
        .session
        .with_libraries(|device| device.create(&dir.join("library"), "Library"))
        .unwrap();
    let paths = (1..=count)
        .map(|side| {
            let path = dir.join(format!("{side}.png"));
            image::RgbImage::from_pixel(side, 3, image::Rgb(RED))
                .save(&path)
                .unwrap();
            path
        })
        .collect();
    library.import(ImportSource { paths }).wait();
    app
}

fn red() -> ColorFilter {
    ColorFilter {
        all: vec![RED],
        ..Default::default()
    }
}

fn status(app: &AppHandle<MockRuntime>) -> PaletteFillStatus {
    block_on(palette_fill_status(app.clone(), true)).unwrap()
}

fn settle(app: &AppHandle<MockRuntime>) -> PaletteFillStatus {
    let deadline = Instant::now() + Duration::from_secs(30);
    loop {
        let now = status(app);
        if now.state != PaletteFillState::Running {
            return now;
        }
        assert!(Instant::now() < deadline, "{now:?}");
        std::thread::sleep(Duration::from_millis(5));
    }
}

#[test]
fn a_fill_started_from_the_interface_runs_in_the_background_and_feeds_every_command() {
    let dir = tempfile::tempdir().unwrap();
    let app = app(dir.path(), 5);
    let app = app.handle();
    let place = WorkspaceQuery::default;
    let counts = |filters| block_on(color_counts(app.clone(), place(), filters, true)).unwrap();
    let before = counts(vec![red()]);
    assert_eq!((before.counts, before.palettes.pending), (vec![0], 5));

    let started = block_on(palette_fill_start(app.clone(), place(), true)).unwrap();
    assert_ne!(started.state, PaletteFillState::Idle);
    let done = settle(app);
    assert_eq!((done.state, done.filled), (PaletteFillState::Completed, 5));
    assert!(done.version > before.palettes.version);
    assert!(app.state::<Changes>().0.load(Ordering::SeqCst) > 0);

    let after = counts(vec![red(), ColorFilter::default()]);
    assert_eq!((after.counts, after.palettes.pending), (vec![5, 5], 0));
    let spread = block_on(color_spread(app.clone(), place(), true)).unwrap();
    assert_eq!(spread.hues.iter().max(), Some(&5));
    let preview = block_on(color_preview(
        app.clone(),
        place(),
        RED,
        ColorTolerance::Tight,
        2,
        true,
    ))
    .unwrap();
    assert_eq!((preview.count, preview.cards.len()), (5, 2));
}

#[test]
fn a_stale_safe_mode_switch_gets_nothing_from_any_colour_command() {
    let dir = tempfile::tempdir().unwrap();
    let app = app(dir.path(), 1);
    let app = app.handle();
    let place = WorkspaceQuery::default;
    let errors = block_on(async {
        [
            color_counts(app.clone(), place(), vec![red()], false)
                .await
                .unwrap_err(),
            color_spread(app.clone(), place(), false).await.unwrap_err(),
            color_preview(app.clone(), place(), RED, ColorTolerance::Tight, 5, false)
                .await
                .unwrap_err(),
            palette_fill_start(app.clone(), place(), false)
                .await
                .unwrap_err(),
            palette_fill_status(app.clone(), false).await.unwrap_err(),
        ]
    });
    for error in errors {
        assert_eq!(
            serde_json::to_value(error).unwrap(),
            serde_json::json!({ "code": "lensChanged" })
        );
    }
    assert_eq!(status(app).state, PaletteFillState::Idle);
}

#[test]
fn leaving_the_application_stops_the_fill_without_waiting_for_it() {
    let dir = tempfile::tempdir().unwrap();
    let app = app(dir.path(), 3);
    let app = app.handle();
    let place = WorkspaceQuery::default();
    let session = &app.state::<LibraryState>().session;
    let job = session.start_palette_fill(true, &place).unwrap().unwrap();
    assert_eq!(status(app).state, PaletteFillState::Running);
    stop_palettes(app);
    assert_eq!(status(app).state, PaletteFillState::Cancelled);
    session.run_palette_fill(job, || {});
    let counts = session.count_colors(true, &place, &[]).unwrap();
    assert_eq!((counts.palettes.ready, counts.palettes.pending), (0, 3));
}
