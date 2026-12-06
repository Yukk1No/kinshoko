//! 全应用后端基准（#147 S6）：两个资料库共 10 万张图的密集夹具上，逐项测量应用里常走的后端路径，
//! 打印一份 JSON。夹具与计时都在临时目录里，不碰本设备登记的资料库。
//!
//! 用法（务必 release）：
//!   cargo run --release --locked -p kinshoko-core --example full_app_perf -- [--quick] [--rounds N] [--out <文件>]
//!
//! - 默认：a 库 55,000 张、b 库 50,000 张，其中 5,000 张两库字节相同（合计 100,000 张不同的图），2,000 个标签。
//! - `--quick`：同样的形状缩到十分之一，400 个标签，给 CI 或开发机快速看趋势。
//! - `--dense-facts`：每张图 16 个模型标签、10 个分级来源。完整夹具的两类事实各超过百万条。
//! - 每个操作先跑一轮预热（`warmupMs`，不计入统计），再跑 N 轮（默认 3），
//!   给出中位数、P95、每轮耗时，以及最后一轮的输出字节数与条数。
//!
//! 夹具：参考图行与 `wall_large_library` 相同（合成元数据，原图只有一张 `sample.png`），另加每张图 8 条模型
//! 标签事实（前 20 个标签是热门标签）、人工添加/否决、四档分级事实、少量人工分级、`tagging_state`（约千分之一
//! failed）、pixiv 来源（含网址与少量来源备注）、人工备注，以及从一张真实导入图复制来的占位图。
//! 夹具的实际计数在输出的 `fixture` 里，由 SQL 数出来，不是按公式推的。
//!
//! 能测到多细取决于公开接口：
//! - `Library::provider_snapshot` 与 `TagCatalog::synchronize` 只在 crate 内可见。provider_snapshot 用新工作区的
//!   第一次 `Workspace::status` 量（含两库清单读取与安全索引）；目录同步用 `TagCatalog::search_vocabulary`
//!   量，它在同步之外还读一次资料库词表，可减去 `build_vocabulary` 的 `libraryVocabulary` 阶段估算。
//! - 筛选与文字查找拆成 `resolve`（条件求解）、`matchSortWindow`（SQL 匹配、排序与切页，工作区不再往下暴露
//!   接缝）、`placeholders`、`confirm` 与 `serialize`。每轮用新工作区，量的是快照已建好、这个查询第一次执行；
//!   `repeatSameQuery` 是同一工作区再查一次（命中结果缓存），不计入总耗时。
//! - 批量导入的阶段来自 `ImportTask::wait_with_stages`。

#[path = "full_app_perf/fixture.rs"]
mod fixture;
#[path = "full_app_perf/implementation.rs"]
mod implementation;
#[path = "full_app_perf/library_ops.rs"]
mod library_ops;
#[path = "full_app_perf/search.rs"]
mod search;
#[path = "full_app_perf/slices.rs"]
mod slices;
#[path = "full_app_perf/stats.rs"]
mod stats;

use std::error::Error;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Instant;

use kinshoko_core::approx::BuiltinApproxTable;
use kinshoko_core::tag_catalog::TagCatalog;
use kinshoko_core::{DeviceLibraries, Library};
use serde_json::json;

use crate::fixture::{FULL, QUICK, build_fixture, describe_fixture};
use crate::stats::{Op, ms};

type Res<T> = Result<T, Box<dyn Error>>;

/// What every scenario reads: the fixture, the device registry and the measured round count.
struct Ctx<'a> {
    app: &'a Path,
    root: &'a Path,
    device: &'a DeviceLibraries,
    builtin: &'a BuiltinApproxTable,
    libraries: &'a [Arc<Library>],
    rounds: usize,
}

fn main() -> Res<()> {
    let mut shape = &FULL;
    let mut rounds: Option<usize> = None;
    let mut dense = false;
    let mut out: Option<PathBuf> = None;
    let mut args = std::env::args().skip(1);
    while let Some(arg) = args.next() {
        match arg.as_str() {
            "--quick" => shape = &QUICK,
            "--dense-facts" => dense = true,
            "--rounds" => rounds = Some(args.next().ok_or("--rounds needs a number")?.parse()?),
            "--out" => out = Some(PathBuf::from(args.next().ok_or("--out needs a path")?)),
            // stdout is always JSON; accepted so callers can be explicit.
            "--json" => {}
            other => return Err(format!("unknown argument: {other}").into()),
        }
    }
    let rounds: usize = rounds.unwrap_or(shape.rounds).max(1);

    let fixture_dir = tempfile::Builder::new()
        .prefix("kinshoko-full-app-perf-")
        .tempdir()?;
    let root = fixture_dir.path().canonicalize()?;
    let setup = Instant::now();
    let (device, libraries) = build_fixture(&root, shape, dense)?;
    let fixture = describe_fixture(&libraries, shape)?;
    let setup_ms = ms(setup);
    let app = root.join("app");
    let builtin = BuiltinApproxTable::bundled();
    let ctx = Ctx {
        app: &app,
        root: &root,
        device: &device,
        builtin: &builtin,
        libraries: &libraries,
        rounds,
    };

    let mut ops: Vec<Op> = Vec::new();
    ops.extend(library_ops::database(&ctx)?);
    ops.extend(library_ops::catalog_sync(&ctx)?);
    // Shared catalog for every workspace below.
    let mut catalog = TagCatalog::open(&app)?;
    ops.extend(library_ops::provider_snapshot(&ctx, &mut catalog)?);
    ops.extend(library_ops::vocabulary(&ctx)?);
    let (candidates, tag_ids) = search::candidates(&ctx, &mut catalog)?;
    ops.push(candidates);
    ops.extend(search::filtered_pages(&ctx, &mut catalog, &tag_ids)?);
    ops.extend(search::text_search(&ctx, &mut catalog)?);
    ops.extend(library_ops::thumbnails(&ctx)?);
    ops.extend(slices::run(
        &ctx,
        &mut catalog,
        fixture["uniqueImages"].as_u64().unwrap(),
    )?);
    // Last: imports change library a's revisions.
    ops.extend(library_ops::batch_import(&ctx)?);

    let output = json!({
        "schema": "kinshoko.full-app-perf/v1",
        "mode": shape.mode,
        "denseFacts": dense,
        "roundsMeasured": rounds,
        "warmupRoundsDiscarded": 1,
        "pageLimit": search::PAGE,
        "fixtureSetupMs": setup_ms,
        "fixture": fixture,
        "operations": ops.iter().map(Op::to_json).collect::<Vec<_>>(),
    });
    let rendered = serde_json::to_string_pretty(&output)?;
    if let Some(path) = out {
        std::fs::write(path, &rendered)?;
    }
    println!("{rendered}");
    Ok(())
}
