//! Desktop placement is opt-in. Do not hold application locks while waiting for
//! the UI thread or renderer. Never accept a rectangle from a webview.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, Weak};
use std::time::{Duration, Instant};

use kinshoko_core::desktop::{SavedPin, ScreenRect};
use kinshoko_core::reference_groups::{
    DeskLayoutPreview, DeskLayoutResult, EdgeLayout, LayoutAction, LayoutDisplay,
};
use kinshoko_core::session::Grant;
use tauri::AppHandle;

use super::super::{desk_commands::with_desk_only, groups::changed};
use super::{lock, native, state};
use crate::blocking;
use crate::command_error::CommandError;
use crate::library::workspace_session;

#[derive(Default)]
pub(in crate::desktop) struct LayoutState {
    offer: Mutex<Option<Offer>>,
    placing: Mutex<()>,
}

struct Offer {
    token: String,
    layout: EdgeLayout,
    grant: Grant,
    owners: Vec<Weak<AtomicBool>>,
}

impl Offer {
    fn same_owners(&self, owners: &[Weak<AtomicBool>]) -> bool {
        self.owners.len() == owners.len()
            && self.owners.iter().zip(owners).all(|(a, b)| a.ptr_eq(b))
    }
}

const READY_TIMEOUT: Duration = Duration::from_secs(2);

fn displays(app: &AppHandle) -> Vec<LayoutDisplay> {
    app.available_monitors()
        .unwrap_or_default()
        .into_iter()
        .filter_map(|m| {
            let work = m.work_area();
            Some(LayoutDisplay {
                id: m.name()?.clone(),
                scale: m.scale_factor(),
                bounds: ScreenRect {
                    x: m.position().x,
                    y: m.position().y,
                    width: m.size().width,
                    height: m.size().height,
                },
                work: ScreenRect {
                    x: work.position.x,
                    y: work.position.y,
                    width: work.size.width,
                    height: work.size.height,
                },
            })
        })
        .collect()
}

/// Read only the active native slots, never windows of a drawing application.
fn presented(pin: &SavedPin) -> bool {
    native::seen(&pin.id).is_some_and(|seen| {
        seen.layout_ready && seen.content == pin.rect() && native::confirmed_window(seen)
    })
}

fn unconfirmed(pins: &[SavedPin]) -> Vec<u32> {
    let deadline = Instant::now() + READY_TIMEOUT;
    loop {
        let missing: Vec<_> = pins
            .iter()
            .enumerate()
            .filter(|(_, p)| !presented(p))
            .map(|(index, _)| index as u32 + 1)
            .collect();
        if missing.is_empty() || Instant::now() >= deadline {
            return missing;
        }
        std::thread::sleep(Duration::from_millis(24));
    }
}

fn visible(app: &AppHandle, pins: &[SavedPin]) -> bool {
    // Recheck the existing pins under the visibility permit. New pins and
    // clipboard writes still require their own source authorization.
    pins.iter()
        .all(|pin| super::appearance(app, pin).displayable())
}

fn owners(app: &AppHandle, pins: &[SavedPin]) -> Option<Vec<Weak<AtomicBool>>> {
    if lock(&state(app).edge).any_hidden() {
        return None;
    }
    let records = lock(&state(app).pins);
    pins.iter()
        .map(|pin| {
            let r = records.get(&pin.id)?;
            (r.shown
                && !r.closing
                && !r.click_through
                && r.content == pin.rect()
                && !r.cancel_open.load(Ordering::Acquire))
            .then(|| Arc::downgrade(&r.cancel_open))
        })
        .collect()
}

fn read_offer(app: &AppHandle, group_id: &str) -> Option<Offer> {
    let grant = workspace_session(app).grant();
    let screens = displays(app);
    let layout = with_desk_only(app, |desk| {
        // The first drag frame can straddle a display boundary. Observe it
        // before asking whether the current rectangles fit on one display.
        if !desk
            .pins()
            .iter()
            .all(|pin| native::preview_frame(&pin.id).is_some())
        {
            return None;
        }
        screens.iter().find_map(|d| desk.edge_layout(group_id, d))
    })?;
    if !layout.current().iter().all(presented) {
        return None;
    }
    let owners = owners(app, layout.current())?;
    Some(Offer {
        layout,
        grant,
        owners,
        token: uuid::Uuid::new_v4().to_string(),
    })
}

#[tauri::command]
pub async fn preview_desk_layout(
    app: AppHandle,
    group_id: String,
) -> Result<Option<DeskLayoutPreview>, CommandError> {
    blocking::command(move || {
        let service = &state(&app).layout;
        // The event and the command receipt can both trigger reads. Serialize
        // these worker duties and reuse the token for an unchanged preview.
        let _one = lock(&service.placing);
        let Some(mut offer) = read_offer(&app, &group_id) else {
            *lock(&service.offer) = None;
            return Ok(None);
        };
        let preview = workspace_session(&app).with_visibility(|permit| {
            if permit.confirm(&offer.grant).is_err() || !visible(&app, offer.layout.current()) {
                return None;
            }
            let mut held = lock(&service.offer);
            if let Some(old) = held.as_ref()
                && old.layout == offer.layout
                && old.grant == offer.grant
                && old.same_owners(&offer.owners)
            {
                offer.token.clone_from(&old.token);
            }
            let preview = offer.layout.preview(offer.token.clone());
            *held = Some(offer);
            Some(preview)
        });
        Ok(preview)
    })
    .await
}

/// A drag invalidates one visible preview once. Motion itself does not subscribe the
/// sidebar to a stream of positions.
pub(super) fn edited(app: &AppHandle) {
    let stale = lock(&state(app).layout.offer).take().is_some();
    if stale {
        changed(app);
    }
}

#[tauri::command]
pub async fn place_desk_layout(
    app: AppHandle,
    group_id: String,
    token: String,
    action: LayoutAction,
) -> Result<DeskLayoutResult, CommandError> {
    blocking::command(move || {
        let service = &state(&app).layout;
        let one = lock(&service.placing);
        let offer = lock(&service.offer)
            .take_if(|it| it.token == token && it.layout.group_id() == group_id);
        let Some(offer) = offer else {
            return Ok(DeskLayoutResult::Stale);
        };
        let result = place(&app, &offer, action);
        drop(one);
        changed(&app);
        result
    })
    .await
}

fn still_owned(app: &AppHandle, offer: &Offer) -> bool {
    let layout = &offer.layout;
    owners(app, layout.current()).is_some_and(|current| offer.same_owners(&current))
}

fn place(
    app: &AppHandle,
    offer: &Offer,
    action: LayoutAction,
) -> Result<DeskLayoutResult, CommandError> {
    let layout = &offer.layout;
    let Some(next) = layout.targets(action) else {
        return Ok(DeskLayoutResult::Stale);
    };
    let before = layout.current();
    if next == before || !displays(app).contains(layout.display()) || !before.iter().all(presented)
    {
        return Ok(DeskLayoutResult::Stale);
    }
    let session = workspace_session(app);
    let queued = session.with_visibility(|permit| {
        if permit.confirm(&offer.grant).is_err()
            || !visible(app, before)
            || !still_owned(app, offer)
            || !with_desk_only(app, |desk| {
                desk.edge_layout(layout.group_id(), layout.display())
                    .as_ref()
                    == Some(layout)
            })
        {
            return None;
        }
        Some(native::queue_layout(
            app,
            before.to_vec(),
            next.clone(),
            offer.owners.clone(),
            Some(offer.grant),
        ))
    });
    let Some(receipt) = queued else {
        return Ok(DeskLayoutResult::Stale);
    };
    let accepted = receipt.recv_timeout(READY_TIMEOUT);
    if accepted == Ok(false) {
        return Ok(DeskLayoutResult::Stale);
    }
    let result = if accepted == Ok(true)
        && unconfirmed(&next).is_empty()
        && displays(app).contains(layout.display())
    {
        session.with_visibility(|permit| {
            if permit.confirm(&offer.grant).is_err()
                || !visible(app, before)
                || !still_owned(app, offer)
            {
                return Ok(false);
            }
            with_desk_only(app, |desk| {
                if !desk.commit_edge_layout(layout, action, layout.display())? {
                    return Ok(false);
                }
                let mut records = lock(&state(app).pins);
                for (pin, owner) in next.iter().zip(&offer.owners) {
                    if let Some(r) = records.get_mut(&pin.id)
                        && owner.ptr_eq(&Arc::downgrade(&r.cancel_open))
                        && !r.closing
                    {
                        r.content = pin.rect();
                    }
                }
                Ok(true)
            })
        })
    } else {
        Ok(false)
    };
    if matches!(result, Ok(true)) {
        return Ok(DeskLayoutResult::Applied);
    }
    // An error or a stale write never leaves an unconditional array of old
    // positions to apply later. A changed live pin is skipped independently.
    let recovery = native::queue_layout(app, next, before.to_vec(), offer.owners.clone(), None);
    let _ = recovery.recv_timeout(READY_TIMEOUT);
    let positions = unconfirmed(before);
    if !positions.is_empty() {
        return Ok(DeskLayoutResult::Unconfirmed { positions });
    }
    result.map(|_| DeskLayoutResult::Reverted)
}
