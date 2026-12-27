//! 钉图快捷键诊断在跑腿线程汇总，不依赖宿主窗口或输入泵。

use std::time::{Duration, Instant};

use kinshoko_core::diagnostics::LogEvent;
use pin_shell::windows::{ForegroundProcess, Integrity};
use pin_shell::{HookEvent, Key, KeyHandoff, Reinstall};

#[derive(Default)]
pub(super) struct HookDiagnostics {
    own_integrity: Option<Integrity>,
    last_foreground_warning: Option<Instant>,
}

// 不上界面：Windows 钩子和交接异常只进运行日志。
impl HookDiagnostics {
    pub fn report(&mut self, event: HookEvent) {
        let event = match event {
            HookEvent::Reinstalled(Reinstall::Late(ms)) => LogEvent::PinHook {
                ms: Some(ms),
                error: None,
            },
            HookEvent::Reinstalled(Reinstall::Missing(error)) => {
                LogEvent::PinHook { ms: None, error }
            }
            HookEvent::Failed { code, .. } => LogEvent::PinHook {
                ms: None,
                error: Some(code),
            },
            HookEvent::Key {
                handoff, context, ..
            } => LogEvent::PinKey {
                over_pin: context.over_pin,
                enabled: context.key_enabled,
                injected: context.injected,
                passed: matches!(handoff, KeyHandoff::Passed),
                error: match handoff {
                    KeyHandoff::PostFailed(code) | KeyHandoff::CursorUnavailable(code) => {
                        Some(code)
                    }
                    _ => None,
                },
            },
            HookEvent::Foreground { pid } => {
                if self
                    .last_foreground_warning
                    .is_some_and(|at| at.elapsed() < Duration::from_secs(2))
                {
                    return;
                }
                let foreground = ForegroundProcess::inspect(pid);
                let own = self.own_integrity();
                let Some(event) = foreground_warning(foreground.integrity, own) else {
                    return;
                };
                self.last_foreground_warning = Some(Instant::now());
                event
            }
        };
        crate::run_log::record(event);
    }

    fn own_integrity(&mut self) -> Integrity {
        *self
            .own_integrity
            .get_or_insert_with(ForegroundProcess::own_integrity)
    }
}

// 不上界面：运行日志只记钉图支持的快捷键。
pub(super) fn shortcut_name(key: Key) -> &'static str {
    match key {
        Key::Escape => "Esc",
        Key::Letter('R') => "R",
        Key::Letter('H') => "H",
        Key::Letter('V') => "V",
        _ => "其他键",
    }
}

fn foreground_warning(foreground: Integrity, own: Integrity) -> Option<LogEvent> {
    match (foreground, own) {
        (Integrity::Level(front), Integrity::Level(own)) if front > own => {
            Some(LogEvent::PinForeground {
                elevated: true,
                verified: true,
            })
        }
        (Integrity::ProcessUnavailable(_) | Integrity::TokenUnavailable(_), _)
        | (_, Integrity::ProcessUnavailable(_) | Integrity::TokenUnavailable(_)) => {
            Some(LogEvent::PinForeground {
                elevated: false,
                verified: false,
            })
        }
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn unknown_foreground_integrity_is_not_reported_as_elevation() {
        let own = Integrity::Level(0x2000);
        let elevated = foreground_warning(Integrity::Level(0x3000), own);
        assert!(elevated.is_some());
        let denied = foreground_warning(Integrity::ProcessUnavailable(5), own);
        assert!(denied.is_some());
        assert_ne!(denied, elevated);
        assert_eq!(foreground_warning(Integrity::Level(0x1000), own), None);
    }

    #[test]
    fn foreground_warning_keeps_only_integrity_flags() {
        let front = ForegroundProcess {
            name: "画师小林-项目A".into(),
            integrity: Integrity::Level(0x3000),
        };
        let event = foreground_warning(front.integrity, Integrity::Level(0x2000)).unwrap();
        assert_eq!(
            serde_json::to_value(event).unwrap(),
            serde_json::json!({"event":"pinForeground","elevated":true,"verified":true})
        );
    }
}
