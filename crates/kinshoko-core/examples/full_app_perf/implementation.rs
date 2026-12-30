//! APIs introduced after 16f1ad2b. The CI baseline overlays its small adapter here.
use std::time::Instant;

use kinshoko_core::WorkspaceSession;
use kinshoko_core::desktop::Screenshot;
use kinshoko_core::session::ImageAccess;
use kinshoko_core::workspace::selection::RangeEdit;
use kinshoko_core::workspace::{Workspace, WorkspaceQuery};

use crate::stats::{Op, Sample, ms};
use crate::{Ctx, Res};

pub(crate) fn patches(workspace: &Workspace) -> Option<usize> {
    Some(workspace.snapshot_patches())
}

pub(crate) fn thumbnail(access: &ImageAccess, _: &str) -> Res<Vec<u8>> {
    Ok(access.thumbnail_bytes(192)?.1)
}

pub(crate) const CAPTURE_NOTE: &str = "Screenshot::to_bmp, 2560x1440 RGBA";

pub(crate) fn freeze_screen(shot: &Screenshot) -> Res<Vec<u8>> {
    Ok(shot.to_bmp()?)
}

pub(crate) fn selection(ctx: &Ctx, session: &WorkspaceSession, expected: u64) -> Res<Vec<Op>> {
    let query = WorkspaceQuery {
        scope: Default::default(),
        conditions: Default::default(),
        cursor: None,
        limit: 500,
        known_placeholders: Vec::new(),
        stack_sets: false,
        ..Default::default()
    };
    let grant = session.grant();
    let id = format!("{:064x}", 1);
    let mut op = Op::new(
        "frozen_selection",
        "freeze all rows, project summary, toggle one ID off/on, exclude rows 490..510 across a 500-row page boundary",
    );
    for _ in 0..=ctx.rounds {
        let t = Instant::now();
        let handle = session.freeze_selection(grant, &query)?;
        let freeze = ms(t);
        let t = Instant::now();
        let summary = session.with_frozen_selection(grant, handle, |v| Ok(v.summary()))?;
        let project = ms(t);
        assert_eq!(summary.count as u64, expected);
        let t = Instant::now();
        session.with_frozen_selection(grant, handle, |v| {
            v.apply_delta(&[&id], &[]);
            Ok(())
        })?;
        let remove = ms(t);
        let removed = session.with_frozen_selection(grant, handle, |v| Ok(v.summary().count))?;
        assert_eq!(removed + 1, summary.count);
        let t = Instant::now();
        session.with_frozen_selection(grant, handle, |v| {
            v.apply_delta(&[], &[&id]);
            Ok(())
        })?;
        let add = ms(t);
        let t = Instant::now();
        session.with_frozen_selection(grant, handle, |v| {
            v.range(v.revision(), 490, 510, RangeEdit::Exclude)
        })?;
        let range = ms(t);
        let remaining = session.with_frozen_selection(grant, handle, |v| Ok(v.summary().count))?;
        assert_eq!(remaining + 21, summary.count);
        op.record(Sample {
            total_ms: freeze + project + range + remove + add,
            phases: vec![
                ("freeze", freeze),
                ("summary", project),
                ("range", range),
                ("remove", remove),
                ("add", add),
            ],
            count: expected,
            ..Sample::default()
        });
        session.reproject_on_safe_mode(grant, handle, false)?;
    }
    Ok(vec![op])
}
