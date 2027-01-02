use kinshoko_core::{AppSettings, SettingsError};

use std::sync::{
    Arc,
    atomic::{AtomicBool, Ordering},
};

/// The cue currently shown by the strip. A pending lesson is not an explanation.
#[derive(Clone, Default)]
pub(crate) struct CloseLesson(Arc<AtomicBool>);

#[derive(Clone, Copy, PartialEq, Eq)]
pub(crate) enum TrayHint {
    Windows,
    Guide,
}

impl CloseLesson {
    #[cfg(any(windows, test))]
    pub(super) fn receive(&self, payload: &str) {
        #[derive(serde::Deserialize)]
        struct Cue {
            scene: String,
        }
        #[derive(serde::Deserialize)]
        #[serde(tag = "kind", rename_all = "camelCase")]
        enum Message {
            Cue {
                cue: Cue,
            },
            Hello,
            Gone,
            #[serde(other)]
            Other,
        }

        match serde_json::from_str(payload) {
            Ok(Message::Cue { cue }) => self.0.store(
                matches!(cue.scene.as_str(), "stayAsk" | "stayClose"),
                Ordering::Relaxed,
            ),
            Ok(Message::Hello | Message::Gone) => self.dismiss(),
            _ => {}
        }
    }

    #[cfg(any(windows, test))]
    pub(super) fn dismiss(&self) {
        self.0.store(false, Ordering::Relaxed);
    }

    pub(crate) fn at_close(&self) -> TrayHint {
        if self.0.load(Ordering::Relaxed) {
            TrayHint::Guide
        } else {
            TrayHint::Windows
        }
    }
}

impl TrayHint {
    pub(super) fn explain(
        self,
        settings: &mut AppSettings,
        notify: impl FnOnce() -> bool,
    ) -> Result<(), SettingsError> {
        settings.show_tray_hint_once(|| self == Self::Guide || notify())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const CLOSE: &str =
        r#"{"kind":"cue","cue":{"scene":"stayClose","ring":"close","tag":"closeKeepsPins"}}"#;

    #[test]
    fn a_guided_close_explains_the_tray_once_even_if_the_strip_moves_on_before_the_worker() {
        let dir = tempfile::tempdir().unwrap();
        let mut settings = AppSettings::open(dir.path()).unwrap();
        let lesson = CloseLesson::default();
        lesson.receive(CLOSE);
        let hint = lesson.at_close();
        lesson.receive(r#"{"kind":"gone","early":false}"#);
        hint.explain(&mut settings, || panic!("do not notify over the guide"))
            .unwrap();

        let mut restarted = AppSettings::open(dir.path()).unwrap();
        lesson
            .at_close()
            .explain(&mut restarted, || {
                panic!("the guided close already explained the tray")
            })
            .unwrap();
    }

    #[test]
    fn only_the_live_close_lesson_explains_a_resident_close() {
        let lesson = CloseLesson::default();
        let explained = || lesson.at_close() == TrayHint::Guide;
        assert!(!explained());
        lesson.receive(r#"{"kind":"cue","cue":{"scene":"stayAsk"}}"#);
        assert!(explained());
        lesson.receive(r#"{"kind":"setting","change":{"kind":"autostart","on":false}}"#);
        assert!(explained());
        lesson.receive(r#"{"kind":"cue","cue":{"scene":"pinPick"}}"#);
        assert!(!explained());
        lesson.receive(CLOSE);
        lesson.receive(r#"{"kind":"gone","early":true}"#);
        assert!(!explained());
    }

    #[test]
    fn a_reload_or_native_destruction_cannot_explain_a_later_close() {
        let lesson = CloseLesson::default();
        lesson.receive(CLOSE);
        lesson.receive(r#"{"kind":"hello"}"#);
        assert!(lesson.at_close() == TrayHint::Windows);
        lesson.receive(CLOSE);
        lesson.dismiss();
        assert!(lesson.at_close() == TrayHint::Windows);
    }
}
