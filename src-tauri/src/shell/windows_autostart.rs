use std::io;

use windows::core::HRESULT;
use windows_registry::{CURRENT_USER, Key, Type};
use windows_sys::Win32::Foundation::{ERROR_FILE_NOT_FOUND, ERROR_PATH_NOT_FOUND};

use super::{AUTOSTART_ARG, apply_autostart_change};
use crate::command_error::CommandError;

const RUN: &str = r"SOFTWARE\Microsoft\Windows\CurrentVersion\Run";
const APPROVED: &str = r"SOFTWARE\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run";
const ENABLED: [u8; 12] = [2, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];

pub(super) enum Registration {
    Missing,
    // Owned by this executable, but would open the main window on login.
    NeedsArgs,
    Enabled,
    // The approval can survive removal of its Run entry.
    Disabled,
}

impl Registration {
    pub(super) fn enabled(&self) -> bool {
        matches!(self, Self::Enabled)
    }

    fn update(
        self,
        on: bool,
        explicit: bool,
        enable: impl FnOnce() -> Result<(), CommandError>,
        disable: impl FnOnce() -> Result<(), CommandError>,
    ) -> Result<(), CommandError> {
        if matches!(self, Self::Disabled) && !explicit {
            return Ok(());
        }
        if matches!(self, Self::NeedsArgs) && !on {
            return disable();
        }
        apply_autostart_change(self.enabled(), on, enable, disable)
    }
}

// Keep all operations on one root. Even auto-launch's CurrentUser disable tries HKLM first.
pub(super) struct Startup<'a> {
    root: &'a Key,
    name: &'a str,
    exe: String,
}

impl<'a> Startup<'a> {
    pub(super) fn current_user(name: &'a str) -> io::Result<Self> {
        let exe = std::env::current_exe()?
            .into_os_string()
            .into_string()
            .map_err(|_| io::Error::new(io::ErrorKind::InvalidData, "invalid executable path"))?;
        Ok(Self {
            root: CURRENT_USER,
            name,
            exe,
        })
    }

    pub(super) fn read(&self) -> io::Result<Registration> {
        let approval = optional(
            self.root
                .open(APPROVED)
                .and_then(|key| key.get_value(self.name)),
        )?;
        if approval.is_some_and(|value| {
            value.ty() == Type::Bytes
                && value.len() == ENABLED.len()
                && match value[..4] {
                    [3 | 7, 0, 0, 0] => true,
                    // Windows can write 01 with a disable timestamp when there was no approval.
                    [1, 0, 0, 0] => value[4..].iter().any(|&byte| byte != 0),
                    _ => false,
                }
        }) {
            return Ok(Registration::Disabled);
        }
        let command = optional(
            self.root
                .open(RUN)
                .and_then(|key| key.get_string(self.name)),
        )?;
        Ok(match command {
            Some(cmd) if cmd.trim() == self.command() => Registration::Enabled,
            Some(cmd) if targets(&cmd, &self.exe) => Registration::NeedsArgs,
            _ => Registration::Missing,
        })
    }

    fn command(&self) -> String {
        format!(r#""{}" {AUTOSTART_ARG}"#, self.exe)
    }

    fn enable(&self, approval: Option<&Key>) -> Result<(), CommandError> {
        let run = self.root.create(RUN).map_err(CommandError::system)?;
        let Some(approval) = approval else {
            return run
                .set_string(self.name, self.command())
                .map_err(CommandError::system);
        };

        // Preserve the original type as well as the bytes, including REG_EXPAND_SZ.
        let before = optional(run.get_value(self.name)).map_err(CommandError::system)?;
        run.set_string(self.name, self.command())
            .map_err(CommandError::system)?;
        if let Err(error) = approval.set_bytes(self.name, Type::Bytes, &ENABLED) {
            let restored = match before {
                Some(old) => run.set_value(self.name, &old),
                None => run.remove_value(self.name),
            };
            if let Err(rollback) = restored {
                crate::run_log::warn("restore Run value", rollback);
            }
            return Err(CommandError::system(error));
        }
        Ok(())
    }

    pub(super) fn update(&self, on: bool, explicit: bool) -> Result<(), CommandError> {
        let registration = self.read().map_err(CommandError::system)?;
        let vetoed = matches!(registration, Registration::Disabled);
        registration.update(
            on,
            explicit,
            || {
                let approval = vetoed
                    .then(|| self.root.options().write().open(APPROVED))
                    .transpose()
                    .map_err(CommandError::system)?;
                self.enable(approval.as_ref())
            },
            || {
                optional(
                    self.root
                        .options()
                        .write()
                        .open(RUN)
                        .and_then(|key| key.remove_value(self.name)),
                )
                .map_err(CommandError::system)?;
                Ok(())
            },
        )
    }
}

fn targets(command: &str, exe: &str) -> bool {
    let command = command.trim_start();
    let path = if let Some(quoted) = command.strip_prefix('"') {
        let Some((path, rest)) = quoted.split_once('"') else {
            return false;
        };
        if !rest.is_empty() && !rest.starts_with([' ', '\t']) {
            return false;
        }
        path
    } else {
        command.split([' ', '\t']).next().unwrap_or_default()
    };
    path.eq_ignore_ascii_case(exe)
}

fn optional<T>(result: windows_registry::Result<T>) -> io::Result<Option<T>> {
    match result {
        Ok(value) => Ok(Some(value)),
        Err(error)
            if error.code() == HRESULT::from_win32(ERROR_FILE_NOT_FOUND)
                || error.code() == HRESULT::from_win32(ERROR_PATH_NOT_FOUND) =>
        {
            Ok(None)
        }
        Err(error) => Err(error.into()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const NAME: &str = "Kinshoko";
    const EXE: &str = r"D:\New Location\Kinshoko.exe";
    const COMMAND: &str = r#""D:\New Location\Kinshoko.exe" --autostart"#;
    const OLD: &str = r#""C:\Test\Kinshoko.exe" --autostart"#;
    const DISABLED: [u8; 12] = [3, 0, 0, 0, 0x23, 0x45, 0x67, 0x89, 0xab, 0xcd, 0xef, 1];

    struct TestHive(String);

    impl TestHive {
        fn new() -> Self {
            Self(format!(
                r"Software\KinshokoStartupTest-{}",
                uuid::Uuid::new_v4()
            ))
        }

        fn key(&self) -> Key {
            CURRENT_USER.create(&self.0).unwrap()
        }
    }

    impl Drop for TestHive {
        fn drop(&mut self) {
            let _ = CURRENT_USER.remove_tree(&self.0);
        }
    }

    /// A failed startup change is a system error (#866).
    #[test]
    fn a_failed_startup_change_stays_a_system_error() {
        let error = Registration::Missing
            .update(
                true,
                true,
                || Err(CommandError::system("registry write failed")),
                || Ok(()),
            )
            .unwrap_err();
        let shape = serde_json::json!({ "code": "system", "detail": "registry write failed" });
        assert_eq!(serde_json::to_value(&error).unwrap(), shape);
        assert_eq!(error.to_string(), "registry write failed");
    }

    #[test]
    fn matches_only_the_executable_at_the_start_of_the_command() {
        assert!(targets(COMMAND, EXE));
        assert!(targets(r#""d:\NEW Location\kinshoko.exe""#, EXE));
        assert!(targets(
            r"C:\Test\Kinshoko.exe --autostart",
            r"C:\Test\Kinshoko.exe"
        ));
        assert!(!targets(OLD, EXE));
        assert!(!targets(r#""D:\New Location\Kinshoko.exe.bak""#, EXE));
        assert!(!targets(&format!("other.exe {COMMAND}"), EXE));
        assert!(!targets(r#""D:\New Location\Kinshoko.exe"#, EXE));
    }

    #[test]
    fn all_changes_stay_under_the_current_user_root() {
        let startup = Startup::current_user(NAME).unwrap();
        assert_eq!(startup.root.as_raw(), CURRENT_USER.as_raw());

        let hive = TestHive::new();
        let root = hive.key();
        let startup = Startup {
            root: &root,
            ..startup
        };
        startup.update(true, false).unwrap();
        assert!(startup.read().unwrap().enabled());
        startup.update(false, true).unwrap();
        assert!(
            optional(root.open(RUN).unwrap().get_string(NAME))
                .unwrap()
                .is_none()
        );
    }

    #[test]
    fn passive_sync_migrates_an_old_path_only_when_on() {
        let hive = TestHive::new();
        let root = hive.key();
        let startup = Startup {
            root: &root,
            name: NAME,
            exe: EXE.into(),
        };
        let run = root.create(RUN).unwrap();
        run.set_string(NAME, OLD).unwrap();
        assert!(!startup.read().unwrap().enabled());
        startup.update(false, false).unwrap();
        assert_eq!(run.get_string(NAME).unwrap(), OLD);
        startup.update(true, false).unwrap();
        assert_eq!(run.get_string(NAME).unwrap(), COMMAND);
        assert!(startup.read().unwrap().enabled());
    }

    #[test]
    fn missing_background_argument_is_repaired_or_removed() {
        let hive = TestHive::new();
        let root = hive.key();
        let startup = Startup {
            root: &root,
            name: NAME,
            exe: EXE.into(),
        };
        let run = root.create(RUN).unwrap();
        for on in [true, false] {
            run.set_string(NAME, format!(r#""{EXE}""#)).unwrap();
            assert!(!startup.read().unwrap().enabled());
            startup.update(on, false).unwrap();
            assert_eq!(
                optional(run.get_string(NAME)).unwrap().as_deref(),
                on.then_some(COMMAND)
            );
        }
    }

    #[test]
    fn failed_approval_restores_the_exact_run_value_or_its_absence() {
        let hive = TestHive::new();
        let root = hive.key();
        let startup = Startup {
            root: &root,
            name: NAME,
            exe: EXE.into(),
        };
        let run = root.create(RUN).unwrap();
        root.create(APPROVED)
            .unwrap()
            .set_bytes(NAME, Type::Bytes, &DISABLED)
            .unwrap();
        let read_only = root.open(APPROVED).unwrap();
        for existing in [false, true] {
            if existing {
                run.set_expand_string(NAME, OLD).unwrap();
            }
            let before = optional(run.get_value(NAME)).unwrap();
            assert!(startup.enable(Some(&read_only)).is_err());
            assert_eq!(optional(run.get_value(NAME)).unwrap(), before);
            assert_eq!(&*read_only.get_value(NAME).unwrap(), &DISABLED);
        }
    }

    #[test]
    fn only_explicit_enable_overrides_a_windows_veto_even_after_a_move_or_removal() {
        for command in [
            Some(COMMAND),
            Some(OLD),
            Some(r#""D:\New Location\Kinshoko.exe""#),
            None,
        ] {
            let hive = TestHive::new();
            let root = hive.key();
            let startup = Startup {
                root: &root,
                name: NAME,
                exe: EXE.into(),
            };
            let run = root.create(RUN).unwrap();
            if let Some(command) = command {
                run.set_string(NAME, command).unwrap();
            }
            let approved = root.create(APPROVED).unwrap();
            for state in [1, 3, 7] {
                let mut disabled = DISABLED;
                disabled[0] = state;
                approved.set_bytes(NAME, Type::Bytes, &disabled).unwrap();
                assert!(!startup.read().unwrap().enabled());
                startup.update(true, false).unwrap();
                startup.update(false, false).unwrap();
                assert_eq!(&*approved.get_value(NAME).unwrap(), &disabled);
                assert_eq!(optional(run.get_string(NAME)).unwrap().as_deref(), command);
            }
            startup.update(true, true).unwrap();
            assert_eq!(run.get_string(NAME).unwrap(), COMMAND);
            assert_eq!(&*approved.get_value(NAME).unwrap(), &ENABLED);
            assert!(startup.read().unwrap().enabled());
        }
    }
}
