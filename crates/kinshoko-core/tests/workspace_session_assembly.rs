//! 工作区会话装配资料库句柄（#932）：分级发布门与安全模式开关都按会话设上，调用方不再自己
//! 读设置、设开关。只经 `WorkspaceSession` 的对外接口，用临时目录里的真库，不启动应用。

use std::sync::Arc;

use kinshoko_core::approx::BuiltinApproxTable;
use kinshoko_core::library::{SafeMode, SafeModeScope, TagTranslations};
use kinshoko_core::search::CatalogSearch;
use kinshoko_core::{Library, WorkspaceSession};

fn session(dir: &tempfile::TempDir, on: bool) -> WorkspaceSession {
    let app = dir.path().join("app");
    let search = CatalogSearch::new(
        app.clone(),
        TagTranslations::default(),
        BuiltinApproxTable::bundled(),
    );
    WorkspaceSession::new(app, SafeMode::new(on, SafeModeScope::Explicit), search)
}

fn assembled(session: &WorkspaceSession, dir: &tempfile::TempDir, name: &str) -> Arc<Library> {
    let root = dir.path().join(name);
    let library = session
        .with_libraries(|device| device.create(&root, name))
        .unwrap();
    session.configure_library(&library);
    library
}

/// 新打开的句柄先是封存的，所以用“设置关着”核对装配真的放开了它；设置开着时把放开的句柄
/// 重新封上；提交过的设置之后，再装配的句柄跟着新值。
#[test]
fn configuring_a_library_applies_the_saved_safe_mode_switch() {
    let dir = tempfile::tempdir().unwrap();
    let off = session(&dir, false);
    let library = assembled(&off, &dir, "off");
    assert!(!library.safe_mode());
    library.set_safe_mode(true);
    off.configure_library(&library);
    assert!(!library.safe_mode());

    let dir = tempfile::tempdir().unwrap();
    let on = session(&dir, true);
    let library = assembled(&on, &dir, "on");
    assert!(library.safe_mode());
    library.set_safe_mode(false);
    on.configure_library(&library);
    assert!(library.safe_mode());

    on.visibility()
        .try_commit_safe_mode(|mode| mode.on = false, |_| Ok::<_, ()>(()))
        .unwrap();
    library.set_safe_mode(true);
    on.configure_library(&library);
    assert!(!library.safe_mode());
}
