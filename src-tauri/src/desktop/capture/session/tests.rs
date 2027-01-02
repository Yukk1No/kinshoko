use std::sync::Arc;

use kinshoko_core::WorkspaceSession;
use kinshoko_core::approx::BuiltinApproxTable;
use kinshoko_core::desktop::Screenshot;
use kinshoko_core::library::{SafeMode, TagTranslations};
use kinshoko_core::search::CatalogSearch;

use super::*;

struct Fixture {
    _dir: tempfile::TempDir,
    workspace: WorkspaceSession,
}

impl Fixture {
    fn new() -> Self {
        let dir = tempfile::tempdir().unwrap();
        let app = dir.path().join("app");
        let search = CatalogSearch::new(
            app.clone(),
            TagTranslations::default(),
            BuiltinApproxTable::bundled(),
        );
        let workspace = WorkspaceSession::new(app, SafeMode::from(false), search);
        Self {
            _dir: dir,
            workspace,
        }
    }

    fn pending(&self, token: &str) -> Pending {
        Pending {
            frame: Arc::new(Frame::new(
                Screenshot {
                    image: image::RgbaImage::new(1, 1),
                    icc: None,
                },
                (0, 0),
                Vec::new(),
            )),
            frozen: Mutex::new(Some(vec![7; 4])),
            token: token.to_owned(),
            grant: self.workspace.grant(),
            display: Default::default(),
        }
    }

    fn selecting(&self, token: &str) -> Session {
        Session::Selecting(self.pending(token))
    }
}

fn preparing(token: &str) -> Session {
    Session::Preparing {
        token: token.to_owned(),
    }
}

fn finishing(token: &str) -> Session {
    Session::Finishing {
        token: token.to_owned(),
    }
}

fn is_preparing(session: &Session, token: &str) -> bool {
    matches!(session, Session::Preparing { token: t } if t == token)
}

fn is_selecting(session: &Session, token: &str) -> bool {
    matches!(session, Session::Selecting(p) if p.token == token)
}

fn is_finishing(session: &Session, token: &str) -> bool {
    matches!(session, Session::Finishing { token: t } if t == token)
}

// ---- F1（原 `claim` 的三个用例） ----

/// F1 while selecting only brings the overlay forward, and does so with the state lock released (#925).
#[test]
fn f1_while_selecting_focuses_the_overlay_outside_the_lock() {
    let fx = Fixture::new();
    let capture = Mutex::new(fx.selecting("current"));
    let effect = transition_in(&capture, |s| s.start("next"));
    assert_eq!(
        effect,
        StartEffect::Focus("current".to_owned()),
        "an open selection must not start a second grab"
    );
    assert!(
        capture.try_lock().is_ok(),
        "window APIs must not run while the capture lock is held"
    );
    assert!(read_in(&capture, |s| is_selecting(s, "current")));
}

#[test]
fn f1_when_idle_claims_the_session_without_touching_windows() {
    let capture = Mutex::new(Session::Idle);
    let effect = transition_in(&capture, |s| s.start("next"));
    assert_eq!(effect, StartEffect::Grab);
    assert!(capture.try_lock().is_ok());
    assert!(read_in(&capture, |s| is_preparing(s, "next")));
}

#[test]
fn f1_while_preparing_or_finishing_does_nothing() {
    for (session, check) in [
        (
            preparing("current"),
            is_preparing as fn(&Session, &str) -> bool,
        ),
        (finishing("current"), is_finishing),
    ] {
        let capture = Mutex::new(session);
        let effect = transition_in(&capture, |s| s.start("next"));
        assert_eq!(effect, StartEffect::Nothing);
        assert!(read_in(&capture, |s| check(s, "current")));
    }
}

// ---- 抓屏完成 ----

#[test]
fn frozen_moves_the_current_preparation_to_selecting() {
    let fx = Fixture::new();
    let mut session = Session::Idle;
    assert_eq!(session.start("a"), StartEffect::Grab);
    session.frozen(fx.pending("a"), true).unwrap();
    assert!(is_selecting(&session, "a"));
}

#[test]
fn frozen_with_a_stale_grant_expires_and_end_clears_the_session() {
    let fx = Fixture::new();
    let mut session = preparing("a");
    assert!(session.frozen(fx.pending("a"), false).is_err());
    assert!(
        is_preparing(&session, "a"),
        "frozen leaves the state alone; the caller ends the session"
    );
    assert!(session.end("a"));
    assert!(matches!(session, Session::Idle));
}

#[test]
fn frozen_expires_outside_its_own_preparation() {
    let fx = Fixture::new();
    for (mut session, check) in [
        (
            Session::Idle,
            (|s: &Session, _: &str| matches!(s, Session::Idle)) as fn(&Session, &str) -> bool,
        ),
        (preparing("new"), is_preparing),
        (fx.selecting("new"), is_selecting),
        (finishing("new"), is_finishing),
    ] {
        assert!(session.frozen(fx.pending("old"), true).is_err());
        assert!(check(&session, "new"));
    }
    // Even with the right token, a second frozen result cannot replace an open selection.
    let mut session = fx.selecting("a");
    assert!(session.frozen(fx.pending("a"), true).is_err());
    assert!(is_selecting(&session, "a"));
}

// ---- 迟到的旧令牌 ----

/// A session cancelled (or reset) and then restarted ignores every late call from the old one.
#[test]
fn late_calls_from_an_old_session_leave_the_new_one_alone() {
    let fx = Fixture::new();
    for retire in [
        (|s: &mut Session| assert!(s.cancel("old"))) as fn(&mut Session),
        Session::reset,
    ] {
        let mut session = Session::Idle;
        assert_eq!(session.start("old"), StartEffect::Grab);
        retire(&mut session);
        assert!(matches!(session, Session::Idle));
        assert_eq!(session.start("new"), StartEffect::Grab);

        assert!(session.frozen(fx.pending("old"), true).is_err());
        assert!(is_preparing(&session, "new"));
        session.frozen(fx.pending("new"), true).unwrap();

        assert!(!session.page_ready("old"));
        assert!(session.confirm("old").is_none());
        assert!(!session.cancel("old"));
        assert!(!session.end("old"));
        assert!(is_selecting(&session, "new"));

        assert!(session.confirm("new").is_some());
        assert!(!session.end("old"));
        assert!(is_finishing(&session, "new"));
    }
}

#[test]
fn page_ready_only_for_the_current_selection() {
    let fx = Fixture::new();
    assert!(fx.selecting("a").page_ready("a"));
    assert!(!fx.selecting("a").page_ready("b"));
    assert!(!preparing("a").page_ready("a"));
    assert!(!finishing("a").page_ready("a"));
    assert!(!Session::Idle.page_ready("a"));
}

#[test]
fn selecting_hands_out_the_frozen_screen_only_while_selecting() {
    let fx = Fixture::new();
    let capture = Mutex::new(fx.selecting("a"));
    assert!(read_in(&capture, |s| s.selecting(None).is_some()));
    assert!(read_in(&capture, |s| s.selecting(Some("a")).is_some()));
    assert!(read_in(&capture, |s| s.selecting(Some("b")).is_none()));
    for session in [Session::Idle, preparing("a"), finishing("a")] {
        assert!(session.selecting(None).is_none());
        assert!(session.selecting(Some("a")).is_none());
    }
}

#[test]
fn readouts_share_the_frozen_sources_with_finish_outside_the_lock() {
    use kinshoko_core::desktop::{OriginalPixels, Placement, SavedPin};
    use kinshoko_core::library::ReferenceImage;

    let fx = Fixture::new();
    let mut pending = fx.pending("a");
    let shown = ScreenRect {
        x: -100,
        y: 0,
        width: 100,
        height: 80,
    };
    let pin = SavedPin::reference(
        "pin",
        "library",
        &ReferenceImage {
            id: "image".into(),
            width: 200,
            height: 160,
            sealed: false,
        },
        None,
        Placement::default(),
    )
    .unwrap();
    let surface = CaptureSurface {
        pin,
        shown,
        visible: shown,
        covered: vec![],
    };
    pending.frame = Arc::new(Frame::new(
        Screenshot {
            image: image::RgbaImage::new(100, 80),
            icc: None,
        },
        (-100, 0),
        vec![ReferenceSurface::native(12, 7, surface)],
    ));
    let capture = Mutex::new(Session::Selecting(pending));
    let read = |token| read_in(&capture, |s| s.frame(token));
    assert!(read("old").is_none());
    let frame = read("a").unwrap();
    assert!(Arc::ptr_eq(&frame, &read("a").unwrap()));
    assert!(capture.try_lock().is_ok());
    let region = Region {
        x: 10,
        y: 5,
        width: 40,
        height: 30,
    };
    let selection = frame.selection(region);
    assert_eq!(
        selection.original_pixels(),
        Some(OriginalPixels {
            width: 80,
            height: 60,
        })
    );
    let confirmed = transition_in(&capture, |s| s.confirm("a")).unwrap();
    assert!(read("a").is_none());
    assert!(Arc::ptr_eq(&frame, &confirmed.frame));
    let (_, window, hwnd) = frame.source(selection.screen_rect().unwrap()).unwrap();
    assert_eq!((window, hwnd), ("native-pin-7", Some(12)));
}

// ---- 冻结屏幕的缓存 ----

#[test]
fn take_frozen_hands_out_the_prepared_bytes_once_then_reencodes() {
    let fx = Fixture::new();
    let session = fx.selecting("a");
    match session.take_frozen("a") {
        Some(FrozenImage::Prepared(bytes)) => assert_eq!(bytes, vec![7; 4]),
        _ => panic!("the first request gets the prepared bytes"),
    }
    let Some(FrozenImage::Encode(screen)) = session.take_frozen("a") else {
        panic!("a reload re-encodes from the screenshot instead of keeping a copy");
    };
    let Session::Selecting(pending) = &session else {
        unreachable!()
    };
    assert!(Arc::ptr_eq(&screen, &pending.frame));
    assert!(lock(&pending.frozen).is_none(), "the cache is not refilled");
}

#[test]
fn take_frozen_only_for_the_current_selection() {
    let fx = Fixture::new();
    let session = fx.selecting("a");
    assert!(session.take_frozen("b").is_none());
    let Session::Selecting(pending) = &session else {
        unreachable!()
    };
    assert!(
        lock(&pending.frozen).is_some(),
        "an old token must not drain the current cache"
    );
    for session in [Session::Idle, preparing("a"), finishing("a")] {
        assert!(session.take_frozen("a").is_none());
    }
}

#[test]
fn confirm_does_not_carry_the_frozen_bytes_into_finishing() {
    let fx = Fixture::new();
    let mut session = fx.selecting("a");
    let pending = session.confirm("a").unwrap();
    assert!(lock(&pending.frozen).is_none());
}

/// Cancel, end and reset drop the whole `Pending`: the screenshot and its prepared bytes go with it.
#[test]
fn leaving_the_selection_releases_the_frozen_screen() {
    let fx = Fixture::new();
    for leave in [
        (|s: &mut Session| assert!(s.cancel("a"))) as fn(&mut Session),
        |s: &mut Session| assert!(s.end("a")),
        Session::reset,
    ] {
        let pending = fx.pending("a");
        let screen = Arc::downgrade(&pending.frame);
        let mut session = Session::Idle;
        assert_eq!(session.start("a"), StartEffect::Grab);
        session.frozen(pending, true).unwrap();
        leave(&mut session);
        assert!(matches!(session, Session::Idle));
        assert!(
            screen.upgrade().is_none(),
            "nothing keeps the frozen screen"
        );
    }
}

// ---- 确认与收尾 ----

#[test]
fn confirm_hands_over_the_pending_once_and_enters_finishing() {
    let fx = Fixture::new();
    let mut session = fx.selecting("a");
    let pending = session.confirm("a").expect("current selection confirms");
    assert_eq!(pending.token, "a");
    assert!(is_finishing(&session, "a"));
    assert!(
        session.confirm("a").is_none(),
        "a second confirm must not run the side effects again"
    );
    assert!(is_finishing(&session, "a"));
}

#[test]
fn confirm_with_another_token_or_phase_changes_nothing() {
    let fx = Fixture::new();
    let mut session = fx.selecting("a");
    assert!(session.confirm("b").is_none());
    assert!(is_selecting(&session, "a"));

    let mut session = preparing("a");
    assert!(session.confirm("a").is_none());
    assert!(is_preparing(&session, "a"));

    let mut session = Session::Idle;
    assert!(session.confirm("a").is_none());
    assert!(matches!(session, Session::Idle));
}

#[test]
fn finishing_cannot_be_cancelled_and_only_its_own_end_clears_it() {
    let mut session = finishing("a");
    assert!(!session.cancel("a"), "finishing cannot be cancelled");
    assert!(is_finishing(&session, "a"));
    assert!(!session.end("b"));
    assert!(is_finishing(&session, "a"));
    assert!(session.end("a"));
    assert!(matches!(session, Session::Idle));
    assert!(!session.end("a"), "ending twice does nothing");
}

// ---- 取消 ----

#[test]
fn cancel_ends_only_its_own_preparation_or_selection() {
    let fx = Fixture::new();
    for mut session in [preparing("a"), fx.selecting("a")] {
        assert!(!session.cancel("b"));
        assert!(session.token() == Some("a"));
        assert!(session.cancel("a"));
        assert!(matches!(session, Session::Idle));
    }
    assert!(!Session::Idle.cancel("a"));
}

// ---- 结束与重置 ----

#[test]
fn end_clears_any_phase_with_the_same_token() {
    let fx = Fixture::new();
    for mut session in [preparing("a"), fx.selecting("a"), finishing("a")] {
        assert!(!session.end("b"));
        assert!(session.token() == Some("a"));
        assert!(session.end("a"));
        assert!(matches!(session, Session::Idle));
    }
    assert!(!Session::Idle.end("a"));
}

#[test]
fn reset_clears_every_phase() {
    let fx = Fixture::new();
    for session in [
        Session::Idle,
        preparing("a"),
        fx.selecting("a"),
        finishing("a"),
    ] {
        let capture = Mutex::new(session);
        transition_in(&capture, Session::reset);
        assert!(read_in(&capture, |s| matches!(s, Session::Idle)));
    }
}

#[test]
fn losing_the_window_releases_selection_but_preserves_a_grab_or_commit_in_flight() {
    let fx = Fixture::new();
    let mut selecting = fx.selecting("lost");
    selecting.window_destroyed();
    assert_eq!(selecting.start("new"), StartEffect::Grab);
    for mut active in [preparing("new"), finishing("new")] {
        active.window_destroyed();
        assert_eq!(active.start("another"), StartEffect::Nothing);
    }
}

#[test]
fn a_revoked_grab_waiting_to_place_cannot_move_the_new_selection() {
    use super::super::Overlay;
    let fx = Fixture::new();
    let window = Overlay::default();
    let capture = Mutex::new(preparing("old"));
    transition_in(&capture, |s| {
        s.reset();
        s.start("new")
    });
    let new_slot = window
        .claim_for(|| read_in(&capture, |s| s.preparing("new")))
        .unwrap();
    let (arrived, wait) = std::sync::mpsc::channel();
    std::thread::scope(|scope| {
        let stale = scope.spawn(|| {
            arrived.send(()).unwrap();
            window
                .claim_for(|| read_in(&capture, |s| s.preparing("old")))
                .is_ok()
        });
        wait.recv().unwrap();
        transition_in(&capture, |s| s.frozen(fx.pending("new"), true)).unwrap();
        drop(new_slot);
        assert!(
            !stale.join().unwrap(),
            "the expired worker must never obtain a placement slot"
        );
    });
    assert!(read_in(&capture, |s| s.page_ready("new")));
}

#[test]
fn guide_remains_hidden_across_the_entire_queued_capture() {
    let mut s = Session::Idle;
    assert!(s.guide_allowed());
    s.start("a");
    assert!(!s.guide_allowed());
    let hide = s
        .begin_hide(Some(uuid::Uuid::new_v4()), |s| s.cancel("a"))
        .unwrap();
    assert!(!s.guide_allowed());
    s.start("b");
    s.hidden(&hide);
    assert!(!s.guide_allowed());
    s.end("b");
    assert!(s.guide_allowed());
}
