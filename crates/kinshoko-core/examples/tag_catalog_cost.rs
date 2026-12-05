//! 标签目录命令的后端开销：同一个工作区快照上反复读取可见统一标签目录，打印中位数。
//! 第一次读取用于建快照与同步目录，不计入；之后每次命中工作区快照，量到的是目录投影本身。
//!
//! 用法（务必 release，fixture 目录会在首次运行时生成并可复用）：
//!   cargo run --release -p kinshoko-core --example tag_catalog_cost -- <fixture目录> [轮数=9]
//!
//! 数据目录与资料库都在传入的 fixture 目录里；不碰本设备登记的资料库。

use std::path::Path;
use std::time::{Duration, Instant};

use image::{Rgba, RgbaImage};
use kinshoko_core::library::{FactSource, ImportSource, SourceTag, TagNamespace, TagRef};
use kinshoko_core::tag_catalog::TagCatalog;
use kinshoko_core::workspace::Workspace;
use kinshoko_core::{DeviceLibraries, library::ImportOutcome};

fn ms(elapsed: Duration) -> f64 {
    elapsed.as_secs_f64() * 1000.0
}

fn build_fixture(root: &Path, tags: usize) {
    let marker = root.join(format!("built-{tags}"));
    if marker.exists() {
        return;
    }
    std::fs::create_dir_all(root).expect("fixture 目录");
    let app = root.join("app");
    let mut device = DeviceLibraries::open(&app).expect("数据目录");
    let library = device
        .create(&root.join("library"), "标签目录测量")
        .expect("新建资料库");
    let png = root.join("one.png");
    RgbaImage::from_pixel(3, 3, Rgba([18, 28, 38, 255]))
        .save(&png)
        .expect("写样本图");
    let report = library.import(ImportSource { paths: vec![png] }).wait();
    let ImportOutcome::Imported { image_id } = &report.items[0].outcome else {
        panic!("image not imported")
    };
    let source_tags = (0..tags)
        .map(|i| SourceTag {
            tag: TagRef::External {
                namespace: TagNamespace::General,
                name: format!("bench_tag_{i:05}"),
            },
            score: Some(0.5),
        })
        .collect::<Vec<_>>();
    library
        .replace_source_tags(&FactSource::model("bench"), image_id, &source_tags)
        .expect("写标签");
    std::fs::write(marker, b"ok").expect("写 fixture 标记");
}

fn measure(root: &Path, tags: usize, rounds: usize) -> serde_json::Value {
    build_fixture(root, tags);
    let app = root.join("app");
    let device = DeviceLibraries::open(&app).expect("数据目录");
    let mut catalog = TagCatalog::open(&app).expect("标签目录");
    let mut workspace = Workspace::open(&app).expect("工作区");

    let warm = workspace
        .inspect_catalog(&device, &mut catalog, false)
        .expect("目录预热");
    assert_eq!(warm.catalog.tags.len(), tags);
    assert_eq!(warm.catalog.mappings.len(), tags);

    let mut samples = Vec::with_capacity(rounds);
    for _ in 0..rounds {
        let started = Instant::now();
        let inspected = workspace
            .inspect_catalog(&device, &mut catalog, false)
            .expect("读取目录");
        let elapsed = started.elapsed();
        std::hint::black_box(&inspected);
        samples.push(ms(elapsed));
    }
    let mut sorted = samples.clone();
    sorted.sort_by(f64::total_cmp);
    serde_json::json!({
        "tags": tags,
        "mappings": warm.catalog.mappings.len(),
        "rounds": rounds,
        "medianMs": sorted[sorted.len() / 2],
        "samplesMs": samples,
    })
}

fn main() {
    let mut args = std::env::args_os().skip(1);
    let fixtures = std::path::PathBuf::from(args.next().expect("fixture 目录"));
    let rounds = args
        .next()
        .map(|a| a.to_string_lossy().parse().expect("轮数"))
        .unwrap_or(9);
    let results = [1_000usize, 10_000usize]
        .into_iter()
        .map(|tags| measure(&fixtures.join(tags.to_string()), tags, rounds))
        .collect::<Vec<_>>();
    println!("{}", serde_json::to_string_pretty(&results).expect("JSON"));
}

// ci path validation: rust-only
