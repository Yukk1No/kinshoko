//! 从准备菜单到销毁窗口只允许一次右键请求。退出与登记窗口共用一把锁，
//! 防止退出时漏掉刚建好的窗口，或把取消消息发给已被复用的句柄。
use std::sync::{Arc, Mutex};
use std::thread::{Builder, JoinHandle};

use crate::sync::lock;

#[derive(Default)]
pub(in crate::desktop) struct Popup {
    worker: Mutex<Option<JoinHandle<()>>>,
    session: Arc<Session>,
}

#[derive(Default)]
pub(in crate::desktop) struct Session(Mutex<Phase>);

#[derive(Default)]
enum Phase {
    #[default]
    Idle,
    Preparing,
    Closing(Box<dyn FnOnce() + Send>),
    Tracking(isize),
    Stopped,
}

impl Popup {
    #[cfg(all(test, windows))]
    pub(in crate::desktop) fn owner(&self) -> Option<isize> {
        match *lock(&self.session.0) {
            Phase::Tracking(owner) => Some(owner),
            _ => None,
        }
    }

    pub(in crate::desktop) fn stopped(&self) -> bool {
        self.session.stopped()
    }

    pub(in crate::desktop) fn open(
        &self,
        show: impl FnOnce(&Session) + Send + 'static,
    ) -> std::io::Result<bool> {
        let mut worker = lock(&self.worker);
        if self.session.stopped() || worker.as_ref().is_some_and(|w| !w.is_finished()) {
            return Ok(false);
        }
        let session = self.session.clone();
        *lock(&session.0) = Phase::Preparing;
        let thread = Builder::new()
            .name("tray-popup".into())
            .spawn(move || {
                show(&session);
                session.finish();
            })
            .inspect_err(|_| self.session.finish())?;
        *worker = Some(thread);
        Ok(true)
    }

    /// 截图不能拍到菜单或阴影。主线程只发关闭消息，等菜单线程销毁窗口后再投递截图。
    pub(in crate::desktop) fn after_close(
        &self,
        cancel: impl FnOnce(isize),
        capture: impl FnOnce() + Send + 'static,
    ) {
        let mut phase = lock(&self.session.0);
        match *phase {
            Phase::Idle => {
                drop(phase);
                capture();
                return;
            }
            Phase::Tracking(owner) => cancel(owner),
            Phase::Preparing => {}
            Phase::Closing(_) | Phase::Stopped => return,
        }
        *phase = Phase::Closing(Box::new(capture));
    }

    pub(in crate::desktop) fn shutdown(&self, cancel: impl FnOnce(isize)) {
        let mut worker = lock(&self.worker);
        self.session.stop(cancel);
        if let Some(thread) = worker.take() {
            let _ = thread.join();
        }
    }
}

impl Session {
    pub(in crate::desktop) fn stopped(&self) -> bool {
        matches!(*lock(&self.0), Phase::Stopped)
    }

    fn finish(&self) {
        let mut phase = lock(&self.0);
        if matches!(*phase, Phase::Stopped) {
            return;
        }
        let previous = std::mem::take(&mut *phase);
        drop(phase);
        if let Phase::Closing(capture) = previous {
            capture();
        }
    }

    fn stop(&self, cancel: impl FnOnce(isize)) {
        let mut phase = lock(&self.0);
        if let Phase::Tracking(owner) = *phase {
            cancel(owner);
        }
        *phase = Phase::Stopped;
    }

    pub(in crate::desktop) fn register(&self, owner: isize) -> bool {
        let mut phase = lock(&self.0);
        if !matches!(*phase, Phase::Preparing) {
            return false;
        }
        *phase = Phase::Tracking(owner);
        true
    }

    pub(in crate::desktop) fn unregister(&self) {
        let mut phase = lock(&self.0);
        if matches!(*phase, Phase::Tracking(_)) {
            *phase = Phase::Preparing;
        }
    }
}

#[test]
fn repeated_requests_and_shutdown_share_one_owner() {
    use std::sync::mpsc::channel;
    let popup = Popup::default();
    let (start, begin) = channel();
    let (ready, waiting) = channel();
    let (release, cancelled) = channel();
    let (done, finished) = channel();
    assert!(
        popup
            .open(move |session| {
                begin.recv().unwrap();
                assert!(session.register(42));
                ready.send(()).unwrap();
                cancelled.recv().unwrap();
                session.unregister();
                done.send(()).unwrap();
            })
            .unwrap()
    );
    assert!(!popup.open(|_| panic!()).unwrap());
    start.send(()).unwrap();
    waiting.recv().unwrap();
    assert!(!popup.open(|_| panic!()).unwrap());
    popup.shutdown(|owner| {
        assert_eq!(owner, 42);
        release.send(()).unwrap();
    });
    finished.try_recv().unwrap();
    assert!(!popup.open(|_| panic!()).unwrap());
}

#[test]
fn shutdown_before_tracking_prevents_a_late_popup() {
    let session = Session::default();
    session.stop(|_| panic!());
    assert!(!session.register(42));
}

#[test]
fn shortcut_capture_waits_for_the_popup_to_finish_even_during_teardown() {
    use std::sync::mpsc::channel;
    let popup = Popup::default();
    let (ready, shown) = channel();
    let (release, wait) = channel();
    let (shot, captured) = channel();
    popup
        .open(move |session| {
            assert!(session.register(42));
            ready.send(()).unwrap();
            wait.recv().unwrap();
            session.unregister();
            assert!(!session.register(43));
        })
        .unwrap();
    shown.recv().unwrap();
    popup.after_close(
        |owner| assert_eq!(owner, 42),
        move || shot.send(()).unwrap(),
    );
    assert!(captured.try_recv().is_err());
    release.send(()).unwrap();
    captured
        .recv_timeout(std::time::Duration::from_secs(2))
        .unwrap();
    popup.shutdown(|_| panic!());
    popup.after_close(|_| panic!(), || panic!());
}
