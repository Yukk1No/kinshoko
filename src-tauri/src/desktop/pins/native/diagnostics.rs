//! 钉图快捷键诊断在跑腿线程汇总，不依赖宿主窗口或输入泵。

use std::time::{Duration, Instant};

use pin_shell::windows::{ForegroundProcess, Integrity};
use pin_shell::{HookEvent, HookFailure, Key, KeyHandoff, Reinstall};

#[derive(Default)]
pub(super) struct HookDiagnostics {
    own_integrity: Option<Integrity>,
    last_foreground_warning: Option<Instant>,
}

// 不上界面：Windows 钩子和交接异常只进运行日志。
impl HookDiagnostics {
    pub fn report(&mut self, event: HookEvent) {
        match event {
            HookEvent::Reinstalled(Reinstall::Late(ms)) => {
                crate::run_log::warn("钉图键盘钩子送达太晚，已重装", format_args!("晚了 {ms} ms"));
            }
            HookEvent::Reinstalled(Reinstall::Missing(error)) => {
                let detail = match error {
                    Some(code) => format!("旧钩子无法卸载，错误码 {code:#x}"),
                    None => "之前没有安装成功的钩子".to_owned(),
                };
                crate::run_log::warn("定时刷新时已恢复钉图键盘钩子", detail);
            }
            HookEvent::Failed { stage, code } => {
                let site = match stage {
                    HookFailure::StartThread => "无法启动钉图键盘钩子线程",
                    HookFailure::Install => "钉图键盘钩子装不上，钉图快捷键不可用",
                    HookFailure::RefreshTimer => "无法启动钉图键盘钩子的定时刷新",
                    HookFailure::ForegroundWatch => "无法监听前台程序切换",
                    HookFailure::MessageLoop => "钉图键盘钩子线程异常退出",
                    HookFailure::AltPost => "钉图键盘钩子未能投递 Alt 状态",
                };
                crate::run_log::warn(site, format_args!("错误码 {code:#x}"));
            }
            HookEvent::Key {
                key,
                handoff,
                context,
                foreground_pid,
            } => {
                let (site, detail) = match handoff {
                    KeyHandoff::Passed => ("钉图键盘钩子收到快捷键并放行", String::new()),
                    KeyHandoff::SuppressedRepeat => {
                        ("钉图键盘钩子拦下重复键，未交给钉图", String::new())
                    }
                    KeyHandoff::PostFailed(code) => (
                        "钉图键盘钩子投递失败，已放行",
                        format!("投递错误码 {code:#x}，"),
                    ),
                    KeyHandoff::CursorUnavailable(code) => (
                        "钉图键盘钩子取不到光标位置，已放行",
                        format!("光标查询错误码 {code:#x}，"),
                    ),
                };
                let foreground = ForegroundProcess::inspect(foreground_pid);
                let own = self.own_integrity();
                crate::run_log::warn(
                    site,
                    format_args!(
                        "{}，{}光标命中可接收输入的钉图 {}，Esc 可拦 {}，该键可拦 {}，菜单打开 {}，注入 {}，此前有键按住 {}，按着 Shift {} Ctrl {} Alt {} Win {}，{}",
                        shortcut_name(key),
                        detail,
                        context.over_pin,
                        context.esc_enabled,
                        context.key_enabled,
                        context.menu_open,
                        context.injected,
                        context.held,
                        context.shift,
                        context.ctrl,
                        context.alt,
                        context.win,
                        foreground_detail(foreground_pid, &foreground, own),
                    ),
                );
            }
            HookEvent::Foreground { pid } => {
                if self
                    .last_foreground_warning
                    .is_some_and(|at| at.elapsed() < Duration::from_secs(2))
                {
                    return;
                }
                let foreground = ForegroundProcess::inspect(pid);
                let own = self.own_integrity();
                if let Some(site) = foreground_warning(foreground.integrity, own) {
                    self.last_foreground_warning = Some(Instant::now());
                    crate::run_log::warn(site, foreground_detail(pid, &foreground, own));
                }
            }
        }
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

// 不上界面：前台可能影响钉图快捷键时才写日志。
fn foreground_warning(foreground: Integrity, own: Integrity) -> Option<&'static str> {
    match (foreground, own) {
        (Integrity::Level(front), Integrity::Level(own)) if front > own => {
            Some("前台程序的完整性级别比 Kinshoko 高，系统可能不交付钉图快捷键")
        }
        (Integrity::ProcessUnavailable(_) | Integrity::TokenUnavailable(_), _)
        | (_, Integrity::ProcessUnavailable(_) | Integrity::TokenUnavailable(_)) => {
            Some("无法确认前台程序与 Kinshoko 的完整性级别关系")
        }
        _ => None,
    }
}

// 不上界面：运行日志只记录进程名、PID 和完整性级别。
fn foreground_detail(pid: u32, front: &ForegroundProcess, own: Integrity) -> String {
    format!(
        "前台 PID {pid}，前台完整性 {}，Kinshoko 完整性 {}，前台程序 {}",
        integrity_label(front.integrity),
        integrity_label(own),
        if front.name.is_empty() {
            "未知"
        } else {
            &front.name
        },
    )
}

// 不上界面：运行日志中的 Windows 完整性级别。
fn integrity_label(integrity: Integrity) -> String {
    match integrity {
        Integrity::Level(rid) => {
            let label = match rid {
                ..0x1000 => "不受信任",
                0x1000..0x2000 => "低",
                0x2000..0x3000 => "中",
                0x3000..0x4000 => "高",
                0x4000..0x5000 => "系统",
                _ => "受保护或更高",
            };
            format!("{label}（{rid:#x}）")
        }
        Integrity::ProcessUnavailable(code) => format!("进程无法查询（{code:#x}）"),
        Integrity::TokenUnavailable(code) => format!("令牌无法查询（{code:#x}）"),
        Integrity::NoForeground => "无前台窗口".to_owned(),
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
    fn foreground_process_name_and_pid_survive_log_scrubbing() {
        let detail = foreground_detail(
            1234,
            &ForegroundProcess {
                name: "Taskmgr".into(),
                integrity: Integrity::Level(0x3000),
            },
            Integrity::Level(0x2000),
        );
        let saved =
            serde_json::to_string(&kinshoko_core::diagnostics::Detail::new(detail)).unwrap();
        assert!(saved.contains("Taskmgr"), "{saved}");
        assert!(saved.contains("PID 1234"), "{saved}");
    }
}
