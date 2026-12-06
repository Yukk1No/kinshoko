//! The two revisions use identical inputs, sample boundaries and output units.
use std::time::Instant;

use kinshoko_core::WorkspaceSession;
use kinshoko_core::desktop::Screenshot;
use kinshoko_core::fidelity::{DEFAULT_DOWNSCALE, render_sdr};
use kinshoko_core::library::{ContentRating, ImageEdit, SafeMode, TagTranslations};
use kinshoko_core::search::CatalogSearch;
use kinshoko_core::tag_catalog::TagCatalog;
use kinshoko_core::workspace::Workspace;

use crate::stats::{Op, Sample, ms};
use crate::{Ctx, Res, implementation};

pub(crate) fn run(ctx: &Ctx, catalog: &mut TagCatalog, unique_images: u64) -> Res<Vec<Op>> {
    let mut ops = snapshots(ctx, catalog)?;
    let session = WorkspaceSession::new(
        ctx.app.to_owned(),
        SafeMode::new(false, ctx.device.safe_mode_scope()),
        CatalogSearch::new(
            ctx.app.to_owned(),
            TagTranslations::default(),
            ctx.builtin.clone(),
        ),
    );
    ops.extend(implementation::selection(ctx, &session, unique_images)?);
    ops.extend(media(ctx, &session)?);
    ops.extend(capture(ctx)?);
    Ok(ops)
}

fn snapshots(ctx: &Ctx, catalog: &mut TagCatalog) -> Res<Vec<Op>> {
    let mut changed = Op::new(
        "delta_snapshot",
        "warm workspace reload after changing one image in each library",
    );
    let mut full = Op::new(
        "delta_snapshot_full",
        "fresh workspace status on the identical changed inventories",
    );
    let mut warm = Workspace::open(ctx.app)?;
    warm.status(ctx.device, catalog, false)?;
    // Both paths start each edit with the previous persisted facts. Sharing the
    // same workspace DB would let the second reader skip the first one's writes.
    let full_index = ctx.root.join("full-reload-workspace");
    Workspace::open(&full_index)?.status(ctx.device, catalog, false)?;
    let mut edits = Vec::new();
    for library in ctx.libraries {
        let db = rusqlite::Connection::open(library.info().root.join("library.sqlite"))?;
        let id: String = db.query_row("SELECT id FROM image ORDER BY seq LIMIT 1", [], |row| {
            row.get(0)
        })?;
        edits.push((library, [id]));
    }
    for round in 0..=ctx.rounds {
        for (library, ids) in &edits {
            let rating = if round % 2 == 0 {
                ContentRating::Explicit
            } else {
                ContentRating::General
            };
            library.edit(ids, &[ImageEdit::SetRating { rating }])?;
        }
        let patches = implementation::patches(&warm);
        let t = Instant::now();
        let status = warm.status(ctx.device, catalog, false)?;
        let elapsed = ms(t);
        if let Some(previous) = patches {
            assert_eq!(implementation::patches(&warm), Some(previous + 2));
        }
        changed.record(Sample {
            total_ms: elapsed,
            count: 2,
            ..Sample::default()
        });
        let mut fresh = Workspace::open(&full_index)?;
        let t = Instant::now();
        let rebuilt = fresh.status(ctx.device, catalog, false)?;
        let elapsed = ms(t);
        assert_eq!(
            serde_json::to_value(rebuilt)?,
            serde_json::to_value(status)?
        );
        full.record(Sample {
            total_ms: elapsed,
            count: 2,
            ..Sample::default()
        });
    }
    Ok(vec![changed, full])
}

fn media(ctx: &Ctx, session: &WorkspaceSession) -> Res<Vec<Op>> {
    let library = &ctx.libraries[0];
    let png = std::fs::read(library.info().root.join("sample.png"))?;
    let mut derive = Op::new(
        "media_thumbnail_derive",
        "RGB8 PNG 640x393 to 192px, decode through lossless encode",
    );
    let mut reads = Op::new(
        "media_cache_pack",
        "64 warm byte reads in permuted order, pre-authorized handles",
    );
    let mut accesses = Vec::new();
    for i in 1..=64 {
        let id = format!("{i:032x}");
        let access = session.authorize_image(&library.info().id, &id)?;
        implementation::thumbnail(&access, &id)?;
        accesses.push((access, id));
    }
    for round in 0..=ctx.rounds {
        let t = Instant::now();
        let result = render_sdr(&png, 192, DEFAULT_DOWNSCALE)?;
        derive.record(Sample {
            total_ms: ms(t),
            bytes: result.bytes.len(),
            count: 1,
            ..Sample::default()
        });
        let t = Instant::now();
        let mut bytes = 0;
        for i in 0..64 {
            let (access, id) = &accesses[(round + i * 37) % 64];
            bytes += implementation::thumbnail(access, id)?.len();
        }
        reads.record(Sample {
            total_ms: ms(t),
            bytes,
            count: 64,
            ..Sample::default()
        });
    }
    Ok(vec![reads, derive])
}

fn capture(ctx: &Ctx) -> Res<Vec<Op>> {
    let shot = Screenshot {
        image: image::RgbaImage::from_fn(2560, 1440, |x, y| {
            image::Rgba([x as u8, y as u8, (x ^ y) as u8, 255])
        }),
        icc: None,
    };
    let mut frozen = Op::new("capture_bmp", implementation::CAPTURE_NOTE);
    let mut png = Op::new(
        "capture_png",
        "Screenshot::write_png(fast=true), 2560x1440 RGBA",
    );
    for _ in 0..=ctx.rounds {
        let t = Instant::now();
        let bytes = implementation::freeze_screen(&shot)?;
        frozen.record(Sample {
            total_ms: ms(t),
            bytes: bytes.len(),
            count: 1,
            ..Sample::default()
        });
        let t = Instant::now();
        let mut bytes = Vec::new();
        shot.write_png(&mut bytes, true)?;
        png.record(Sample {
            total_ms: ms(t),
            bytes: bytes.len(),
            count: 1,
            ..Sample::default()
        });
    }
    Ok(vec![frozen, png])
}
