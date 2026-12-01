//! Thin adapter for application-wide approximate judgments.
//! 命令拒绝在应用壳投影（#871）：会话失败直接投影，不再经 core 包装。

use super::*;
use crate::blocking;
use crate::command_error::CommandError;
use kinshoko_core::tag_catalog::{CatalogApproxEdit, CatalogApproxView};
#[tauri::command]
pub(super) async fn shared_personal_approx<R: Runtime>(
    app: AppHandle<R>,
    lang: String,
    safe_mode: bool,
) -> Result<CatalogApproxView, CommandError> {
    verbs::lens(app, safe_mode, Hold::Stable, move |w, d, c| {
        w.personal_approx(d, c, &lang, safe_mode)
    })
    .await
}
#[tauri::command]
pub(super) async fn edit_shared_approx<R: Runtime>(
    app: AppHandle<R>,
    edit: CatalogApproxEdit,
    safe_mode: bool,
) -> Result<(), CommandError> {
    blocking::command(move || {
        let mut committed = false;
        let outcome = app.state::<LibraryState>().session.with_lens_at(
            safe_mode,
            Hold::Confirmed,
            Location::caller(),
            |w, d, c| {
                w.edit_approx(d, c, &edit, safe_mode)?;
                committed = true;
                Ok(())
            },
        );
        if committed {
            publish(&app, AppNotice::PersonalApproxChanged);
        }
        outcome?;
        Ok(())
    })
    .await
}
