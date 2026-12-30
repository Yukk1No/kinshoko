//! An explicit, reversible placement of the current group's pins. The workspace of
//! one display is the only input from the desktop. No drawing window is inspected.

use super::{Desk, GroupError};
use crate::desktop::{PIN_EDGE, Placement, SavedPin, ScreenRect};

#[derive(Clone, Debug, PartialEq)]
pub struct LayoutDisplay {
    pub id: String,
    pub bounds: ScreenRect,
    pub work: ScreenRect,
    pub scale: f64,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, serde::Deserialize, ts_rs::TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub enum LayoutAction {
    Left,
    Right,
    Restore,
}

/// Only relative geometry crosses the IPC boundary. The token names a snapshot
/// on the desktop, not a collection of client-controlled coordinates.
#[derive(Clone, Debug, serde::Serialize, ts_rs::TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct DeskLayoutPreview {
    pub token: String,
    pub width: u32,
    pub height: u32,
    pub current: Vec<ScreenRect>,
    pub left: Vec<ScreenRect>,
    pub right: Vec<ScreenRect>,
    pub restore: Option<Vec<ScreenRect>>,
}

#[derive(Debug, PartialEq, Eq, serde::Serialize, ts_rs::TS)]
#[serde(tag = "kind", rename_all = "camelCase")]
#[ts(export)]
pub enum DeskLayoutResult {
    Applied,
    Stale,
    Reverted,
    /// One-based positions in the preview, never paths or member IDs.
    Unconfirmed {
        positions: Vec<u32>,
    },
}

/// Only one original arrangement survives a sequence of left/right changes.
/// It never enters a package or the desk file.
struct Previous {
    display: LayoutDisplay,
    members: Vec<String>,
    arranged: Vec<SavedPin>,
    original: Vec<Placement>,
}

#[derive(Default)]
pub(super) struct LayoutMemory {
    revision: u64,
    previous: Option<Previous>,
}

impl LayoutMemory {
    pub(super) fn invalidate(&mut self) {
        self.revision = self.revision.wrapping_add(1);
        self.previous = None;
    }
}

/// A short-lived offer. Never deserialize window positions supplied by a caller.
#[derive(Clone, Debug, PartialEq)]
pub struct EdgeLayout {
    group: String,
    members: Vec<String>,
    slots: Vec<usize>,
    revision: u64,
    display: LayoutDisplay,
    current: Vec<SavedPin>,
    left: Vec<Placement>,
    right: Vec<Placement>,
    restore: Option<Vec<Placement>>,
}

impl EdgeLayout {
    pub fn group_id(&self) -> &str {
        &self.group
    }

    pub fn current(&self) -> &[SavedPin] {
        &self.current
    }

    pub fn display(&self) -> &LayoutDisplay {
        &self.display
    }

    pub fn preview(&self, token: String) -> DeskLayoutPreview {
        let bounds = self.display.bounds;
        let boxes = |pins: &[SavedPin]| {
            pins.iter()
                .map(|p| {
                    let rect = p.rect();
                    ScreenRect {
                        x: rect.x.saturating_sub(bounds.x),
                        y: rect.y.saturating_sub(bounds.y),
                        ..rect
                    }
                })
                .collect()
        };
        DeskLayoutPreview {
            token,
            width: bounds.width,
            height: bounds.height,
            current: boxes(&self.current),
            left: boxes(&self.targets(LayoutAction::Left).expect("left placement")),
            right: boxes(&self.targets(LayoutAction::Right).expect("right placement")),
            restore: self.targets(LayoutAction::Restore).map(|pins| boxes(&pins)),
        }
    }

    pub fn targets(&self, action: LayoutAction) -> Option<Vec<SavedPin>> {
        let positions = match action {
            LayoutAction::Left => &self.left,
            LayoutAction::Right => &self.right,
            LayoutAction::Restore => self.restore.as_ref()?,
        };
        let mut next = self.current.clone();
        for (pin, placement) in next.iter_mut().zip(positions) {
            pin.placement = *placement;
        }
        Some(next)
    }
}

impl Desk {
    /// Closed members keep their places. If even one pinned member is missing,
    /// locked, on another display or cannot fit, leave the entire desk alone.
    pub fn edge_layout(&self, group_id: &str, display: &LayoutDisplay) -> Option<EdgeLayout> {
        let group = self.group()?;
        if group.id != group_id
            || !(2..=4).contains(&self.pins.len())
            || !display.bounds.contains(&display.work)
            || !display.scale.is_finite()
            || display.scale <= 0.0
        {
            return None;
        }
        // Only active members participate. Stop at the first excess pin even
        // for a large group, and reuse their indices after revalidation.
        let pinned: Vec<_> = group
            .members
            .iter()
            .enumerate()
            .filter(|(_, m)| m.pinned)
            .take(self.pins.len() + 1)
            .collect();
        if pinned.len() != self.pins.len() {
            return None;
        }
        let mut slots = Vec::with_capacity(pinned.len());
        for (i, pin) in self.pins.iter().enumerate() {
            let member = pin.member.as_ref()?;
            if pin.locked
                || pin.width == 0
                || pin.height == 0
                || !pin.placement.scale.is_finite()
                || pin.placement.scale <= 0.0
                || !display.bounds.contains(&pin.rect())
                || member.group_id != group_id
                || self.pins[..i]
                    .iter()
                    .any(|p| p.member == pin.member || p.id == pin.id)
            {
                return None;
            }
            slots.push(pinned.iter().find(|(_, m)| m.id == member.member_id)?.0);
        }
        let (left, right) = column(&self.pins, display)?;
        // A closed member can be removed without touching any live window.
        let members: Vec<_> = group.members.iter().map(|m| m.id.clone()).collect();
        let restore = self
            .layout
            .previous
            .as_ref()
            .filter(|old| {
                old.display == *display && old.members == members && old.arranged == self.pins
            })
            .map(|old| old.original.clone());
        Some(EdgeLayout {
            group: group_id.to_owned(),
            members,
            slots,
            revision: self.layout.revision,
            display: display.clone(),
            current: self.pins.clone(),
            left,
            right,
            restore,
        })
    }

    /// Revalidate after the window operation. A stale offer cannot update the desk,
    /// even if a gesture brought every pin back to its exact previous position.
    pub fn commit_edge_layout(
        &mut self,
        offer: &EdgeLayout,
        action: LayoutAction,
        display: &LayoutDisplay,
    ) -> Result<bool, GroupError> {
        if self.edge_layout(offer.group_id(), display).as_ref() != Some(offer) {
            return Ok(false);
        }
        let Some(next) = offer.targets(action) else {
            return Ok(false);
        };
        if next == self.pins {
            return Ok(false);
        }
        // First persist any pre-existing changes and pending capture copies. Then
        // atomically replace only this group's file, publishing in memory last.
        self.flush()?;
        let Some(held) = self.on_desk.as_mut() else {
            return Ok(false);
        };
        let mut group = held.group.clone();
        for (&slot, pin) in offer.slots.iter().zip(&next) {
            group.members[slot].follow(pin);
        }
        group.updated_at = crate::library::now_ms();
        self.groups.write(&group)?;
        self.layout.invalidate();
        if action != LayoutAction::Restore {
            let original = offer
                .restore
                .clone()
                .unwrap_or_else(|| self.pins.iter().map(|p| p.placement).collect());
            self.layout.previous = Some(Previous {
                display: display.clone(),
                members: offer.members.clone(),
                arranged: next.clone(),
                original,
            });
        }
        held.group = group;
        self.pins = next;
        Ok(true)
    }
}

/// Keep the middle three fifths of the work area free, including hit areas
/// and shadows. Leave one row gap toward the canvas for off-center clients.
/// Only pins too wide for the column need to shrink further to fit.
/// All offsets and extents below are physical pixels, including negative origins.
fn column(pins: &[SavedPin], display: &LayoutDisplay) -> Option<(Vec<Placement>, Vec<Placement>)> {
    let work = display.work;
    let px = |dip: f64| (dip * display.scale).round().max(1.0) as u32;
    let margin = px(18.0).max(PIN_EDGE);
    let gap = px(10.0);
    let count = pins.len() as u32;
    let width = (work.width / 5)
        .checked_sub(margin)?
        .checked_sub(PIN_EDGE)?
        .checked_sub(gap)?;
    let space = work
        .height
        .checked_sub(2u32.checked_mul(margin)?)?
        .checked_sub((count - 1).checked_mul(gap)?)?;
    let height = space / count;
    let mut left = Vec::with_capacity(pins.len());
    let mut right = Vec::with_capacity(pins.len());
    for (i, p) in pins.iter().enumerate() {
        let mut pin = p.clone();
        pin.placement.scale = 1.0;
        let (w, h) = pin.exact_size();
        // Persist a short decimal instead of a repeating ratio: 248/600 used to
        // reopen one float step larger. Never round a fitted size out of its slot.
        let fit = (f64::from(width) / w).min(f64::from(height) / h);
        // Manual zoom can enlarge a tiny crop to MIN_SIDE. Like a fresh pin,
        // automatic layout must stop at the original pixels even in that case.
        pin.placement.scale = pin.clamp_scale((fit * 1e9).floor() / 1e9).min(1.0);
        let (w, h) = pin.window_size();
        if w > width || h > height {
            return None;
        }
        let row = margin + i as u32 * (height + gap) + (height - h) / 2;
        let y = work.y.checked_add_unsigned(row)?;
        left.push(Placement {
            x: work.x.checked_add_unsigned(margin)?,
            y,
            ..pin.placement
        });
        right.push(Placement {
            x: work.x.checked_add_unsigned(work.width - margin - w)?,
            y,
            ..pin.placement
        });
    }
    Some((left, right))
}
