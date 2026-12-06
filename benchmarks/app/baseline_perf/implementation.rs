//! Adapter for 16f1ad2b's file-based thumbnails and fast PNG frozen screen.
use kinshoko_core::WorkspaceSession;
use kinshoko_core::desktop::Screenshot;
use kinshoko_core::session::ImageAccess;
use kinshoko_core::workspace::Workspace;

use crate::stats::Op;
use crate::{Ctx, Res};

pub(crate) fn patches(_: &Workspace) -> Option<usize> {
    None
}

pub(crate) fn thumbnail(access: &ImageAccess, id: &str) -> Res<Vec<u8>> {
    Ok(std::fs::read(access.library().thumbnail(id, 192)?)?)
}

pub(crate) const CAPTURE_NOTE: &str =
    "legacy frozen screen: Screenshot::write_png(fast=true), 2560x1440 RGBA";

pub(crate) fn freeze_screen(shot: &Screenshot) -> Res<Vec<u8>> {
    let mut bytes = Vec::new();
    shot.write_png(&mut bytes, true)?;
    Ok(bytes)
}

pub(crate) fn selection(_: &Ctx, _: &WorkspaceSession, _: u64) -> Res<Vec<Op>> {
    // This revision has no FrozenSelection session API.
    Ok(Vec::new())
}
