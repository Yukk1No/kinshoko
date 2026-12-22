//! 自动标签（#52）：模型下载与校验、打标调度、按模型来源写入建议与分级、子进程崩溃后恢复。
//! 资料库用临时目录里的真库；打标子进程用内存假实现，模型从本地测试服务下载。

#[path = "../support/mod.rs"]
mod support;

mod download;
mod failures;
mod hardware;
mod libraries;
mod scheduling;
mod wire;

use std::path::PathBuf;
use std::sync::Arc;
use std::time::{Duration, Instant};

use image::RgbaImage;
use kinshoko_core::Library;
use kinshoko_core::library::{
    ContentRating, ImageTags, ImportOutcome, ImportSource, TagEdit, TagNamespace, TagOrigin, TagRef,
};
use kinshoko_core::tagging::{
    Device, HardwareOption, InMemoryTagger, ModelChoice, ModelStore, RawTag, Tagging,
    TaggingConfig, TaggingStatus,
};
use std::sync::atomic::AtomicBool;
use support::ModelServer;

const ZH: &str = "zh-CN";
const GPU_BUDGET: u64 = 4_000_000_000;

struct Fixture {
    dir: tempfile::TempDir,
    library: Arc<Library>,
    ids: Vec<String>,
    server: ModelServer,
    fake: InMemoryTagger,
}

impl Fixture {
    fn new(images: u8) -> Fixture {
        let dir = tempfile::tempdir().unwrap();
        let library = Arc::new(Library::create(&dir.path().join("lib"), "库").unwrap());
        // 这里只看打标结果；安全模式（#60）另有测试，关掉它以便读到成人分级的图。
        library.set_safe_mode(false);
        let fixture = Fixture {
            library,
            ids: Vec::new(),
            server: ModelServer::start(),
            fake: InMemoryTagger::new(),
            dir,
        };
        let mut fixture = fixture;
        fixture.ids = fixture.import(0..images);
        fixture
    }

    fn import(&self, seeds: impl Iterator<Item = u8>) -> Vec<String> {
        import_into(&self.dir, &self.library, seeds)
    }

    fn original(&self, i: usize) -> PathBuf {
        self.library.original_path(&self.ids[i]).unwrap()
    }

    fn config(&self, models: Vec<kinshoko_core::tagging::ModelSpec>) -> TaggingConfig {
        let mut config = TaggingConfig::new(self.dir.path().join("models"), models);
        config.base_url = self.server.base_url().to_owned();
        config.quiet_period = Duration::from_millis(40);
        config.retry_delay = Duration::from_millis(20);
        config
    }

    /// 先把模型备好，不经过“需要下载”。轮询间隔长的用例用它：后台线程正要睡下时 `download`
    /// 叫不醒它，下一次轮询又太远。
    fn prepare(&self, spec: &kinshoko_core::tagging::ModelSpec) {
        kinshoko_core::tagging::ModelStore::new(
            self.dir.path().join("models"),
            self.server.base_url(),
        )
        .prepare(spec, &mut |_| {}, &AtomicBool::new(false))
        .unwrap();
    }

    fn start(&self, config: TaggingConfig) -> Tagging {
        Tagging::start(
            Arc::new(vec![self.library.clone()]),
            Arc::new(self.fake.clone()),
            config,
        )
    }
}

/// 把几张小图导入 `library`；`seeds` 决定图的内容与文件名。
fn import_into(
    dir: &tempfile::TempDir,
    library: &Library,
    seeds: impl Iterator<Item = u8>,
) -> Vec<String> {
    let paths: Vec<PathBuf> = seeds
        .map(|i| {
            let path = dir.path().join(format!("in/{i}.png"));
            std::fs::create_dir_all(path.parent().unwrap()).unwrap();
            RgbaImage::from_fn(4, 4, |x, y| image::Rgba([i, x as u8, y as u8, 255]))
                .save(&path)
                .unwrap();
            path
        })
        .collect();
    library
        .import(ImportSource { paths })
        .wait()
        .items
        .into_iter()
        .map(|item| match item.outcome {
            ImportOutcome::Imported { image_id } => image_id,
            other => panic!("未导入：{other:?}"),
        })
        .collect()
}

fn raw(name: &str, category: u8, score: f32) -> RawTag {
    RawTag {
        name: name.into(),
        category,
        score,
    }
}

fn wait_for(tagging: &Tagging, what: &str, f: impl Fn(&TaggingStatus) -> bool) -> TaggingStatus {
    let deadline = Instant::now() + Duration::from_secs(10);
    loop {
        let status = tagging.status();
        if f(&status) {
            return status;
        }
        assert!(
            Instant::now() < deadline,
            "等待{what}超时，当前状态 {status:?}"
        );
        std::thread::sleep(Duration::from_millis(5));
    }
}

fn idle(tagging: &Tagging) -> TaggingStatus {
    wait_for(tagging, "打标完成", |s| {
        matches!(s, TaggingStatus::Idle { .. })
    })
}

/// 有效标签：(命名空间, 显示名, 出处)。
fn tags_of(library: &Library, id: &str) -> Vec<(TagNamespace, String, Vec<TagOrigin>)> {
    let tags: ImageTags = library.image_tags(id, ZH).unwrap();
    let mut out: Vec<_> = tags
        .tags
        .into_iter()
        .map(|t| (t.tag.namespace, t.tag.name, t.origins))
        .collect();
    out.sort_by(|a, b| a.1.cmp(&b.1));
    out
}

fn model_origin(score: f32) -> Vec<TagOrigin> {
    vec![TagOrigin::Source {
        source: "model:test-tagger".into(),
        score: Some(score),
    }]
}

fn completion(t: &Tagging) -> kinshoko_core::tagging::TaggingCompletion {
    wait_for(t, "wave completion", |_| {
        t.wake();
        t.snapshot()
            .feedback
            .is_some_and(|f| f.wave.is_none() && f.last.is_some())
    });
    t.snapshot().feedback.unwrap().last.unwrap()
}

#[test]
fn startup_and_overlapping_inputs_span_idle_sessions_and_pause() {
    let f = Fixture::new(1);
    f.fake.set_gpu(Some(GPU_BUDGET));
    let spec = f.server.publish("gpu", Device::DirectMl, b"model");
    let mut config = f.config(vec![spec]);
    config.poll_interval = Duration::from_millis(10);
    let (t, start) = Tagging::start_with_input(
        Arc::new(vec![f.library.clone()]),
        Arc::new(f.fake.clone()),
        config,
    );
    assert!(t.snapshot().feedback.unwrap().wave.is_none());
    t.download();
    idle(&t);
    let wave = t.snapshot().feedback.unwrap().wave.unwrap();
    let other = t.begin_input();
    for i in 1..=3 {
        std::thread::sleep(Duration::from_millis(80));
        assert_eq!(f.fake.live_sessions(), 0);
        f.import(i..i + 1);
        wait_for(
            &t,
            "next idle",
            |s| matches!(s,TaggingStatus::Idle{tagged,..} if *tagged==u32::from(i)+1),
        );
        let feedback = t.snapshot().feedback.unwrap();
        assert!(feedback.last.is_none());
        assert_eq!(feedback.wave.unwrap().id, wave.id);
    }
    let snapshot = t.snapshot();
    drop(start);
    assert_eq!(snapshot, t.snapshot());
    t.pause();
    wait_for(&t, "pause", |s| matches!(s, TaggingStatus::Paused));
    drop(other);
    assert!(!t.snapshot().feedback.unwrap().wave.unwrap().input_open);
    t.resume();
    let last = completion(&t);
    assert_eq!((last.id, last.count, last.partial), (wave.id, 4, false));
    let snapshot = t.snapshot();
    drop(t.begin_input());
    assert_eq!(snapshot, t.snapshot());
}
