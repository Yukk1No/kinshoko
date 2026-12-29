//! Search scenarios: candidates, filtered first pages and literal text, split at the workspace's
//! public seams.

use std::sync::Arc;
use std::time::Instant;

use kinshoko_core::library::ContentRating;
use kinshoko_core::search::{ConditionInput, SearchInput, TermInput};
use kinshoko_core::tag_catalog::TagCatalog;
use kinshoko_core::workspace::{ImageGate, Workspace, WorkspaceQuery};

use crate::stats::{Op, Sample, ms};
use crate::{Ctx, Res};

const LANG: &str = "zh-CN";
pub(crate) const PAGE: u32 = 500;

/// A new workspace whose snapshot and resolve index are already built (untimed).
fn fresh_workspace(ctx: &Ctx, catalog: &mut TagCatalog) -> Res<(Workspace, Arc<ImageGate>)> {
    let gate = Arc::new(ImageGate::default());
    let mut workspace = Workspace::open_with_gate(ctx.app, gate.clone())?;
    workspace.status(ctx.device, catalog, false)?;
    workspace.resolve(
        ctx.device,
        catalog,
        &SearchInput::default(),
        LANG,
        false,
        ctx.builtin,
    )?;
    Ok((workspace, gate))
}

/// The first page of a search, split at the public seams of the workspace.
fn search_page(
    ctx: &Ctx,
    workspace: &mut Workspace,
    gate: &ImageGate,
    catalog: &mut TagCatalog,
    input: &SearchInput,
) -> Res<Sample> {
    let started = Instant::now();
    let t = Instant::now();
    let conditions = workspace.resolve(ctx.device, catalog, input, LANG, false, ctx.builtin)?;
    let resolve_ms = ms(t);
    let query = WorkspaceQuery {
        scope: Default::default(),
        conditions,
        cursor: None,
        limit: PAGE,
        known_placeholders: Vec::new(),
        stack_sets: true,
        ..Default::default()
    };
    let t = Instant::now();
    let mut pending = workspace.browse_rows(ctx.device, catalog, &query, false)?;
    let rows_ms = ms(t);
    let t = Instant::now();
    pending.fill_placeholders(gate);
    let placeholders_ms = ms(t);
    let t = Instant::now();
    let page = workspace.confirm(ctx.device, catalog, pending)?;
    let confirm_ms = ms(t);
    let t = Instant::now();
    let bytes = serde_json::to_vec(&page)?;
    let serialize_ms = ms(t);
    Ok(Sample {
        total_ms: ms(started),
        phases: vec![
            ("resolve", resolve_ms),
            ("matchSortWindow", rows_ms),
            ("placeholders", placeholders_ms),
            ("confirm", confirm_ms),
            ("serialize", serialize_ms),
        ],
        bytes: bytes.len(),
        count: u64::from(page.images.unwrap_or(page.total)),
    })
}

/// First execution on a fresh snapshot, then the same query again on the same workspace.
fn filtered(
    ctx: &Ctx,
    catalog: &mut TagCatalog,
    op: &mut Op,
    rounds: usize,
    input: impl Fn(usize) -> SearchInput,
) -> Res<()> {
    for round in 0..=rounds {
        let (mut workspace, gate) = fresh_workspace(ctx, catalog)?;
        let query = input(round);
        let mut sample = search_page(ctx, &mut workspace, &gate, catalog, &query)?;
        let repeat = search_page(ctx, &mut workspace, &gate, catalog, &query)?;
        sample.phases.push(("repeatSameQuery", repeat.total_ms));
        op.record(sample);
    }
    Ok(())
}

fn single(term: TermInput, negate: bool) -> SearchInput {
    SearchInput {
        conditions: vec![ConditionInput {
            any: vec![term],
            negate,
        }],
        exact: false,
    }
}

fn text(text: String) -> SearchInput {
    single(
        TermInput::Text {
            text,
            dismissed: Vec::new(),
        },
        false,
    )
}

/// Candidate lookups on one warm workspace, and the tag ids the filtered pages pick from.
pub(crate) fn candidates(ctx: &Ctx, catalog: &mut TagCatalog) -> Res<(Op, Vec<String>)> {
    let rounds = ctx.rounds;
    // Candidates on one warm workspace; the warm-up round builds its search index.
    let (mut workspace, _gate) = fresh_workspace(ctx, catalog)?;
    let mut op = Op::new(
        "search_candidates",
        "Workspace::candidates (limit 20) on a warm workspace, cycling exact, prefix, substring and missing text",
    );
    let probes = ["bench tag 00001", "bench tag 01", "tag 0", "no such tag"];
    for round in 0..=rounds {
        let probe = probes[round % probes.len()];
        let t = Instant::now();
        let found =
            workspace.candidates(ctx.device, catalog, probe, LANG, 20, false, ctx.builtin)?;
        let total_ms = ms(t);
        op.record(Sample {
            total_ms,
            bytes: serde_json::to_vec(&found)?.len(),
            count: found.len() as u64,
            ..Sample::default()
        });
    }
    let tag_ids: Vec<String> = workspace
        .candidates(
            ctx.device,
            catalog,
            "bench",
            LANG,
            100_000,
            false,
            ctx.builtin,
        )?
        .into_iter()
        .map(|candidate| candidate.tag.id)
        .collect();
    if tag_ids.is_empty() {
        return Err("no bench tag is visible in the workspace".into());
    }
    Ok((op, tag_ids))
}

/// First pages filtered by a tag, a content rating, and excluded failed tagging.
pub(crate) fn filtered_pages(
    ctx: &Ctx,
    catalog: &mut TagCatalog,
    tag_ids: &[String],
) -> Res<Vec<Op>> {
    let rounds = ctx.rounds;
    let mut ops = Vec::new();
    let mut op = Op::new(
        "filtered_page_tags",
        "one picked tag per round (popular and ordinary tags alternate); first 500 cards",
    );
    filtered(ctx, catalog, &mut op, rounds, |round| {
        single(
            TermInput::Tag {
                id: tag_ids[(round * 7) % tag_ids.len()].clone(),
                dismissed: Vec::new(),
            },
            false,
        )
    })?;
    ops.push(op);

    let mut op = Op::new(
        "filtered_page_rating",
        "one content-rating set per round (single grades and pairs rotate); first 500 cards",
    );
    let rating_sets: [&[ContentRating]; 5] = [
        &[ContentRating::General],
        &[ContentRating::Sensitive],
        &[ContentRating::Questionable, ContentRating::Explicit],
        &[ContentRating::General, ContentRating::Sensitive],
        &[ContentRating::Explicit],
    ];
    filtered(ctx, catalog, &mut op, rounds, |round| {
        single(
            TermInput::Rating {
                ratings: rating_sets[round % rating_sets.len()].to_vec(),
            },
            false,
        )
    })?;
    ops.push(op);

    let mut op = Op::new(
        "filtered_page_not_tagging_unfinished",
        "excluding images whose automatic tagging failed (nearly every image matches); first 500 cards",
    );
    filtered(ctx, catalog, &mut op, rounds, |_| {
        single(TermInput::TaggingUnfinished, true)
    })?;
    ops.push(op);
    Ok(ops)
}

/// A first literal search, its refinement, and a text nothing contains.
pub(crate) fn text_search(ctx: &Ctx, catalog: &mut TagCatalog) -> Res<Vec<Op>> {
    let rounds = ctx.rounds;
    let mut ops = Vec::new();
    // Literal text: first search, a refinement of it, then a text nothing contains.
    let mut hit = Op::new(
        "text_search_hit",
        "first literal search on a fresh snapshot (original file names), first 500 cards",
    );
    let mut refine = Op::new(
        "text_search_refine",
        "the previous text with one more character, on the same workspace",
    );
    let mut empty = Op::new(
        "text_search_empty",
        "a literal text no image, tag or rating contains, on the same workspace",
    );
    for round in 0..=rounds {
        let (mut workspace, gate) = fresh_workspace(ctx, catalog)?;
        let base = 100 + (round % 8);
        for (op, input) in [
            (&mut hit, text(format!("sample-{base}"))),
            (&mut refine, text(format!("sample-{base}1"))),
            (&mut empty, text(format!("no-match-{round}"))),
        ] {
            op.record(search_page(ctx, &mut workspace, &gate, catalog, &input)?);
        }
    }
    ops.push(hit);
    ops.push(refine);
    ops.push(empty);
    Ok(ops)
}
