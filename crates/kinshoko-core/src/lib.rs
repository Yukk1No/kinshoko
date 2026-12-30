//! Kinshoko 的领域核心。
//!
//! 领域逻辑都放在这里，不依赖 Tauri；`src-tauri` 的命令层只做转发、类型转换和事件推送。
//! 跨越前后端边界的类型带 `#[ts(export)]`，由 ts-rs 在 `cargo test` 时生成到 `src/bindings/`。

pub mod ai;
mod app_shell;
pub mod application_settings_backup;
pub mod approx;
mod atomic_file;
pub mod backup;
pub mod capture_move;
pub mod data_dirs;
pub mod desktop;
mod device;
mod device_libraries;
pub mod diagnostics;
pub mod error_projection;
pub mod fidelity;
pub mod interface_lang;
pub mod library;
pub mod library_batch;
pub mod onboarding;
pub mod package;
pub mod palette_cache;
mod palette_table;
pub mod portable_tags;
pub mod reference_groups;
pub mod safe_mode;
pub mod search;
pub mod session;
mod settings;
mod shortcuts;
mod single_flight;
mod sqlite;
pub mod subscription;
pub mod tag_catalog;
pub mod tagging;
mod ui_scale;
pub mod visual_search;
pub mod workspace;
mod written_names;

pub use app_shell::{
    AppInfo, UpdateChannel, UpdatePolicy, UpdateProgress, UpdateStatus, UpdateUnavailable,
    app_info, offers_update,
};
pub use device::{DeviceRegistry, RegisteredLibrary, SaveMemory};
pub use device_libraries::{
    CaptureDestinationBasis, DefinitionPublicationError, DeviceLibraries, DeviceLibraryError,
    FixedCaptureDestination, ImportFinishWait, ImportTaskSnapshot, InspectedLibraries, LibraryMove,
    LibraryMoveError, LibraryRegistration, OrganizeWaiting, PublicationWarning, RestoredLocation,
    StagedMove, WriterAccess, WriterWaitError, wait_for_writer,
};
pub use library::Library;
pub use session::{PublicationGate, VisibilityPermit, WorkspaceSession};
pub use settings::{
    AppSettings, SettingChange, SettingsError, SettingsSnapshot, ShortcutAction, TagDisplay,
    TagStyle, ViewerBackground,
};
pub use shortcuts::{
    FrontWindow, GlobalShortcuts, HotkeyFailure, HotkeyRegistrar, ShellSettingsView,
    ShortcutBinding, ShortcutError, ShortcutProblem, game_in_front,
};
pub use ui_scale::{UI_SCALE_LEVELS, UiScale, UiScaleError};
