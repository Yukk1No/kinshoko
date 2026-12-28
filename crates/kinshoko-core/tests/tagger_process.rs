//! 打标子进程 adapter（#52，ADR-0004）：真的启动子进程，经标准输入输出交换结果；
//! 子进程崩溃、卡住都只结束子进程，调度重启后继续。
//!
//! 子进程就是本测试程序自己：设了环境变量时，测试 `child_tagger_worker` 扮演打标子进程，
//! 用按文件名决定行为的假推理后端跑 [`serve`]（名字含 crash 就不作回答直接退出、含 hang 就卡住、
//! 含 bad 就报告坏图，其余返回以文件名为外部名称的标签；也可以用环境变量指定会崩溃的原图，
//! 或让第一次加载模型卡住，模拟 DirectML 编译图的漫长加载）。

mod support;

use std::io::BufReader;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use kinshoko_core::Library;
use kinshoko_core::library::{ImportOutcome, ImportSource};
use kinshoko_core::tagging::{
    Backend, Device, DeviceInfo, Engine, EngineError, GpuInfo, PreparedModel, ProcessTagger,
    RawTag, SessionStopper, TagFailure, Tagger, Tagging, TaggingConfig, TaggingStatus,
    abort_device_lost, serve,
};

const CHILD: &str = "child_tagger_worker";
const CHILD_ENV: &str = "KINSHOKO_TEST_TAGGER_CHILD";
/// 打到这张原图时子进程崩溃。
const CRASH_ON_ENV: &str = "KINSHOKO_TEST_TAGGER_CRASH_ON";
/// 这个文件还不存在时，加载模型先把子进程 PID 写进去，然后卡住；之后的加载照常。
const SLOW_LOAD_ENV: &str = "KINSHOKO_TEST_TAGGER_SLOW_LOAD";

const SLOW_PROBE_ENV: &str = "KINSHOKO_TEST_TAGGER_SLOW_PROBE";
const SLOW_TAG_ENV: &str = "KINSHOKO_TEST_TAGGER_SLOW_TAG";

fn hang_once(stage: &str) {
    if let Some(marker) = std::env::var_os(stage).map(PathBuf::from)
        && !marker.exists()
    {
        let tmp = marker.with_extension("tmp");
        std::fs::write(&tmp, std::process::id().to_string()).unwrap();
        std::fs::rename(&tmp, &marker).unwrap();
        std::thread::sleep(Duration::from_secs(3600));
    }
}

struct FakeBackend;

struct FakeEngine;

impl Backend for FakeBackend {
    fn probe(&mut self) -> DeviceInfo {
        hang_once(SLOW_PROBE_ENV);
        DeviceInfo {
            gpu: Some(GpuInfo {
                name: "子进程里的显卡".into(),
                vram_budget: 4_000_000_000,
            }),
            available_ram: 8_000_000_000,
        }
    }

    fn load(
        &mut self,
        onnx: &Path,
        _tags: &Path,
        _device: Device,
    ) -> Result<Box<dyn Engine>, EngineError> {
        if !onnx.is_file() {
            return Err(EngineError::Fatal("没有模型文件".into()));
        }
        hang_once(SLOW_LOAD_ENV);
        Ok(Box::new(FakeEngine))
    }
}

impl Engine for FakeEngine {
    fn tag(&mut self, image: &Path) -> Result<Vec<RawTag>, EngineError> {
        hang_once(SLOW_TAG_ENV);
        let name = image.file_stem().unwrap().to_string_lossy().into_owned();
        let crash_on = std::env::var_os(CRASH_ON_ENV).map(PathBuf::from);
        if name.contains("crash") || crash_on.as_deref() == Some(image) {
            // 用 `abort()` 的退出码直接结束：真的 abort 会先经过 Windows 错误报告，
            // 子进程被它占住几秒到几十秒才断开，用例就成了在赌它的快慢。
            std::process::exit(0xC000_0409_u32 as i32);
        }
        if name.contains("hang") {
            std::thread::sleep(Duration::from_secs(3600));
        }
        if name.contains("noisy") {
            eprintln!(r"ORT 警告：C:\Users\画师\models\model.onnx 的节点回退到 CPU");
        }
        if name.contains("vram") {
            // 推理进行中显存超额：别的线程报告后立即结束子进程，不等这张图。
            std::thread::spawn(|| abort_device_lost("显存占用超过系统额度"));
            std::thread::sleep(Duration::from_secs(3600));
        }
        if name.contains("bad") {
            return Err(EngineError::BadImage("无法解码".into()));
        }
        Ok(vec![RawTag {
            name,
            category: 0,
            score: 0.9,
        }])
    }
}

/// 只在作为子进程启动时做事。
#[test]
fn child_tagger_worker() {
    if std::env::var_os(CHILD_ENV).is_none() {
        return;
    }
    let stdin = std::io::stdin();
    let code = serve(
        &mut FakeBackend,
        BufReader::new(stdin.lock()),
        std::io::stdout(),
    );
    std::process::exit(code);
}

fn tagger() -> ProcessTagger {
    let mut t = ProcessTagger::new(
        std::env::current_exe().unwrap(),
        vec![CHILD.into(), "--exact".into(), "--nocapture".into()],
    )
    .env(CHILD_ENV, "1");
    // 兜底：只有专门测超时的用例才改短。
    t.image_timeout = Duration::from_secs(60);
    t
}

fn model(dir: &Path) -> PreparedModel {
    let onnx = dir.join("model.onnx");
    std::fs::write(&onnx, b"model").unwrap();
    PreparedModel {
        spec: support::test_spec("proc", Device::DirectMl, b"model"),
        onnx,
        tags_csv: dir.join("selected_tags.csv"),
    }
}

#[test]
fn the_subprocess_reports_the_device_and_tags_images() {
    let dir = tempfile::tempdir().unwrap();
    let tagger = tagger();
    assert_eq!(
        tagger.probe().gpu.map(|g| g.name),
        Some("子进程里的显卡".to_owned())
    );

    let mut session = tagger
        .start(&model(dir.path()), Device::DirectMl, &|_| {})
        .unwrap();
    let tags = session.tag(&dir.path().join("blue_eyes.png")).unwrap();
    assert_eq!(tags[0].name, "blue_eyes");
    assert_eq!(
        session.tag(&dir.path().join("bad.png")),
        Err(TagFailure::BadImage("无法解码".into()))
    );
    // 坏图之后会话照常可用。
    assert!(session.tag(&dir.path().join("smile.png")).is_ok());
}

struct WallClock;

impl kinshoko_core::diagnostics::Clock for WallClock {
    fn now(&self) -> kinshoko_core::diagnostics::Moment {
        kinshoko_core::diagnostics::Moment {
            unix_ms: std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_millis() as i64,
            utc_offset_secs: 0,
        }
    }
}

fn run_log_text(dir: &Path) -> String {
    std::fs::read_dir(dir)
        .map(|entries| {
            entries
                .map(|e| std::fs::read_to_string(e.unwrap().path()).unwrap())
                .collect()
        })
        .unwrap_or_default()
}

#[test]
fn the_run_log_keeps_vram_budget_and_stderr_events_without_gpu_or_stderr_text() {
    let dir = tempfile::tempdir().unwrap();
    let logs = tempfile::tempdir().unwrap();
    let log = kinshoko_core::diagnostics::RunLog::open(logs.path(), true, Arc::new(WallClock));
    let tagger = tagger().log_to(log);

    tagger.probe();
    let mut session = tagger
        .start(&model(dir.path()), Device::DirectMl, &|_| {})
        .unwrap();
    session.tag(&dir.path().join("noisy.png")).unwrap();

    within(Duration::from_secs(10), "标准错误进了日志", || {
        run_log_text(logs.path()).contains("taggerOutput")
    });
    let text = run_log_text(logs.path());
    assert!(
        text.contains(r#""event":"vramBudget","gpu":"redacted","budgetMb":3814"#),
        "{text}"
    );
    assert!(
        text.contains(r#""event":"taggerOutput","detail":"redacted""#),
        "{text}"
    );
    assert!(
        !text.contains("子进程里的显卡")
            && !text.contains("ORT")
            && !text.contains("画师")
            && !text.contains("model.onnx"),
        "{text}"
    );
}

/// 推理进行中显存超额（#212）：子进程立即结束、归还显存，报告为显卡问题而不是这张图的问题。
#[test]
fn running_out_of_video_memory_mid_inference_ends_the_session_as_a_device_problem() {
    let dir = tempfile::tempdir().unwrap();
    let mut session = tagger()
        .start(&model(dir.path()), Device::DirectMl, &|_| {})
        .unwrap();
    // 这张图永远打不完：没有立即结束就会等到超时，报的是崩溃而不是显卡问题。
    assert!(matches!(
        session.tag(&dir.path().join("vram.png")),
        Err(TagFailure::DeviceLost(_))
    ));
}

#[test]
fn a_crash_or_hang_in_the_subprocess_ends_only_the_session() {
    let dir = tempfile::tempdir().unwrap();
    let tagger = tagger();
    let model = model(dir.path());

    let mut session = tagger.start(&model, Device::DirectMl, &|_| {}).unwrap();
    assert!(matches!(
        session.tag(&dir.path().join("crash.png")),
        Err(TagFailure::Crashed(_))
    ));

    let mut impatient = tagger.clone();
    impatient.image_timeout = Duration::from_secs(2);
    let mut session = impatient.start(&model, Device::DirectMl, &|_| {}).unwrap();
    let t = Instant::now();
    assert!(matches!(
        session.tag(&dir.path().join("hang.png")),
        Err(TagFailure::Crashed(_))
    ));
    assert!(t.elapsed() < Duration::from_secs(30), "按超时结束了子进程");

    let mut session = tagger.start(&model, Device::DirectMl, &|_| {}).unwrap();
    assert!(session.tag(&dir.path().join("ok.png")).is_ok());
}

#[test]
fn stopping_a_session_ends_the_subprocess_in_the_middle_of_an_image() {
    let dir = tempfile::tempdir().unwrap();
    let tagger = tagger();
    let slot: Arc<Mutex<Option<SessionStopper>>> = Arc::default();
    let mut session = tagger
        .start(&model(dir.path()), Device::DirectMl, &|stop| {
            *slot.lock().unwrap() = Some(stop)
        })
        .unwrap();
    let stop = slot.lock().unwrap().take().expect("开始时交出了结束开关");
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_millis(200));
        stop();
    });
    let t = Instant::now();
    assert!(matches!(
        session.tag(&dir.path().join("hang.png")),
        Err(TagFailure::Crashed(_))
    ));
    assert!(t.elapsed() < Duration::from_secs(10), "没有等到超时");
}

#[test]
fn loading_a_missing_model_fails_without_hanging() {
    let dir = tempfile::tempdir().unwrap();
    let mut model = model(dir.path());
    model.onnx = dir.path().join("missing.onnx");
    assert!(matches!(
        tagger().start(&model, Device::Cpu, &|_| {}),
        Err(TagFailure::Crashed(_))
    ));
}

fn import(library: &Library, dir: &Path, names: &[&str]) -> Vec<String> {
    let paths: Vec<PathBuf> = names
        .iter()
        .enumerate()
        .map(|(i, name)| {
            let path = dir.join(format!("{name}.png"));
            image::RgbaImage::from_fn(4, 4, |x, y| image::Rgba([i as u8, x as u8, y as u8, 255]))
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

#[test]
fn tagging_continues_after_the_subprocess_crashes() {
    let dir = tempfile::tempdir().unwrap();
    let library = Arc::new(Library::create(&dir.path().join("lib"), "库").unwrap());
    let ids = import(&library, dir.path(), &["first", "second", "last"]);
    // 原图按 SHA-256 命名；告诉子进程哪一张原图会让它崩溃。
    let crashing = library.original_path(&ids[1]).unwrap();
    let tagger = tagger().env(CRASH_ON_ENV, crashing.to_str().unwrap());

    let server = support::ModelServer::start();
    let spec = server.publish("proc", Device::DirectMl, b"model");
    let mut config = TaggingConfig::new(dir.path().join("models"), vec![spec]);
    config.base_url = server.base_url().to_owned();
    config.retry_delay = Duration::from_millis(20);
    let tagging = Tagging::start(Arc::new(vec![library.clone()]), Arc::new(tagger), config);
    tagging.download();
    let deadline = Instant::now() + Duration::from_secs(60);
    while !matches!(tagging.status(), TaggingStatus::Idle { .. }) {
        assert!(Instant::now() < deadline, "{:?}", tagging.status());
        std::thread::sleep(Duration::from_millis(20));
    }
    for id in [&ids[0], &ids[2]] {
        assert_eq!(library.image_tags(id, "zh-CN").unwrap().tags.len(), 1);
    }
    assert!(
        library
            .image_tags(&ids[1], "zh-CN")
            .unwrap()
            .tags
            .is_empty()
    );
    assert!(
        library
            .images_to_tag(
                &kinshoko_core::library::FactSource::model("test-tagger"),
                10
            )
            .unwrap()
            .is_empty(),
        "反复崩溃的图记为无法打标，不再重试"
    );
}

/// 等子进程开始加载模型（卡住的那一次），返回它的 PID。
fn loading_child(marker: &Path, status: impl Fn() -> String) -> u32 {
    let deadline = Instant::now() + Duration::from_secs(60);
    loop {
        if let Some(pid) = std::fs::read_to_string(marker)
            .ok()
            .and_then(|s| s.parse().ok())
        {
            return pid;
        }
        assert!(
            Instant::now() < deadline,
            "子进程没有开始加载：{}",
            status()
        );
        std::thread::sleep(Duration::from_millis(10));
    }
}

/// 进程是否还在（包括已退出但没有被回收、句柄仍开着的僵尸）。
fn alive(pid: u32) -> bool {
    let out = std::process::Command::new("tasklist")
        .args(["/FI", &format!("PID eq {pid}"), "/NH", "/FO", "CSV"])
        .output()
        .unwrap();
    String::from_utf8_lossy(&out.stdout).contains(&format!("\"{pid}\""))
}

/// 等到 `done` 成立；超过 `limit` 时失败。
fn within(limit: Duration, what: &str, mut done: impl FnMut() -> bool) {
    let deadline = Instant::now() + limit;
    while !done() {
        assert!(Instant::now() < deadline, "{what}：超过 {limit:?}");
        std::thread::sleep(Duration::from_millis(10));
    }
}

/// 带一张图的资料库与打标调度；第一次加载模型会卡住。
fn tagging_with_slow_load(dir: &Path) -> (Arc<Library>, String, Tagging, PathBuf) {
    tagging_with_slow_load_and(dir, |_| {})
}

fn tagging_with_slow_load_and(
    dir: &Path,
    configure: impl FnOnce(&mut TaggingConfig),
) -> (Arc<Library>, String, Tagging, PathBuf) {
    let library = Arc::new(Library::create(&dir.join("lib"), "库").unwrap());
    let id = import(&library, dir, &["first"]).remove(0);
    let marker = dir.join("loading.pid");
    let tagger = tagger().env(SLOW_LOAD_ENV, marker.to_str().unwrap());
    let server = support::ModelServer::start();
    let spec = server.publish("proc", Device::DirectMl, b"model");
    let mut config = TaggingConfig::new(dir.join("models"), vec![spec]);
    config.base_url = server.base_url().to_owned();
    config.retry_delay = Duration::from_millis(20);
    config.poll_interval = Duration::from_millis(20);
    configure(&mut config);
    let tagging = Tagging::start(Arc::new(vec![library.clone()]), Arc::new(tagger), config);
    tagging.download();
    (library, id, tagging, marker)
}

#[test]
fn shutdown_reaps_each_hung_stage_and_a_fresh_scheduler_retries_the_image() {
    for stage in [SLOW_PROBE_ENV, SLOW_LOAD_ENV, SLOW_TAG_ENV] {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        let library = Arc::new(Library::create(&root.join("lib"), "lib").unwrap());
        let id = import(&library, root, &["pending"]).remove(0);
        let marker = root.join("hung.pid");
        let server = support::ModelServer::start();
        let spec = server.publish("proc", Device::DirectMl, b"model");
        let mut config = TaggingConfig::new(root.join("models"), vec![spec]);
        config.base_url = server.base_url().to_owned();
        let start = || {
            let (tagging, input) = Tagging::start_process_with_input(
                Arc::new(vec![library.clone()]),
                tagger().env(stage, marker.to_str().unwrap()),
                config.clone(),
            );
            drop(input);
            tagging.download();
            Arc::new(tagging)
        };
        let tagging = start();
        let observer = tagging.clone();
        let pid = loading_child(&marker, || format!("{stage}: {:?}", tagging.status()));
        let before = Instant::now();
        tagging.shutdown();
        observer.shutdown();
        assert!(before.elapsed() < Duration::from_secs(5), "{stage}");
        assert!(!alive(pid), "{stage}: {pid}");
        drop(observer);
        drop(tagging);

        let restarted = start();
        within(Duration::from_secs(60), stage, || {
            matches!(restarted.status(), TaggingStatus::Idle { .. })
        });
        assert_eq!(library.image_tags(&id, "zh-CN").unwrap().tags.len(), 1);
    }
}

#[test]
fn failed_install_restarts_an_interrupted_probe_but_keeps_manual_pause() {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path();
    let library = Arc::new(Library::create(&root.join("lib"), "lib").unwrap());
    let id = import(&library, root, &["pending"]).remove(0);
    let marker = root.join("probe.pid");
    let server = support::ModelServer::start();
    let spec = server.publish("proc", Device::DirectMl, b"model");
    let mut config = TaggingConfig::new(root.join("models"), vec![spec]);
    config.base_url = server.base_url().to_owned();
    let (tagging, input) = Tagging::start_process_with_input(
        Arc::new(vec![library.clone()]),
        tagger().env(SLOW_PROBE_ENV, marker.to_str().unwrap()),
        config,
    );
    tagging.download();
    let pid = loading_child(&marker, || format!("{:?}", tagging.status()));
    tagging.pause();
    tagging.stop_for_install();
    assert!(!alive(pid));
    tagging.install_failed();
    within(Duration::from_secs(5), "paused", || {
        matches!(tagging.status(), TaggingStatus::Paused)
    });
    tagging.resume();
    within(Duration::from_secs(60), "restarted", || {
        matches!(tagging.status(), TaggingStatus::Idle { .. })
    });
    assert_eq!(library.image_tags(&id, "zh-CN").unwrap().tags.len(), 1);

    // 同一轮已经提交了一张；再次交接失败不能清零这一轮或本次运行的计数。
    let wave = || tagging.snapshot().feedback.unwrap().wave.unwrap();
    let first = wave();
    assert_eq!(first.tagged, 1);
    tagging.pause();
    within(Duration::from_secs(5), "paused", || {
        matches!(tagging.status(), TaggingStatus::Paused)
    });
    let path = root.join("second.png");
    image::RgbaImage::from_pixel(4, 4, image::Rgba([22, 5, 9, 255]))
        .save(&path)
        .unwrap();
    library.import(ImportSource { paths: vec![path] }).wait();
    tagging.stop_for_install();
    tagging.install_failed();
    tagging.resume();
    within(Duration::from_secs(60), "continued", || {
        matches!(tagging.status(), TaggingStatus::Idle { tagged: 2, .. })
    });
    assert_eq!(wave().id, first.id);
    assert_eq!(wave().tagged, 2);
    drop(input);
}

/// 暂停要立刻结束正在加载模型的子进程、归还显存，不等加载完（#76 Core2）；恢复后照常打标。
#[test]
fn pausing_while_the_subprocess_loads_the_model_ends_it_at_once() {
    let dir = tempfile::tempdir().unwrap();
    let (library, id, tagging, marker) = tagging_with_slow_load(dir.path());
    let pid = loading_child(&marker, || format!("{:?}", tagging.status()));

    tagging.pause();
    within(
        Duration::from_secs(5),
        "暂停后结束并回收子进程",
        || matches!(tagging.status(), TaggingStatus::Paused) && !alive(pid),
    );

    tagging.resume();
    within(Duration::from_secs(60), "恢复后打完", || {
        matches!(tagging.status(), TaggingStatus::Idle { .. })
    });
    assert_eq!(library.image_tags(&id, "zh-CN").unwrap().tags.len(), 1);
}

/// 加载模型期间出现全屏程序（#212）：立刻结束正在加载的子进程、归还显卡，状态是让出而不是出错。
#[test]
fn a_full_screen_program_appearing_while_the_model_loads_ends_the_load_at_once() {
    let dir = tempfile::tempdir().unwrap();
    let full_screen = Arc::new(std::sync::atomic::AtomicBool::new(false));
    let watched = full_screen.clone();
    let (_library, _id, tagging, marker) = tagging_with_slow_load_and(dir.path(), move |config| {
        config.foreground = Some(kinshoko_core::tagging::ForegroundCheck::new(move || {
            watched.load(std::sync::atomic::Ordering::SeqCst)
        }));
    });
    let pid = loading_child(&marker, || format!("{:?}", tagging.status()));

    full_screen.store(true, std::sync::atomic::Ordering::SeqCst);
    within(
        Duration::from_secs(5),
        "让出并回收加载中的子进程",
        || matches!(tagging.status(), TaggingStatus::YieldedToFullScreen) && !alive(pid),
    );
}

/// 关闭资料库（丢弃调度）时子进程正在加载模型：同样立刻结束并回收，不等加载完。
#[test]
fn dropping_tagging_while_the_subprocess_loads_the_model_ends_it_at_once() {
    let dir = tempfile::tempdir().unwrap();
    let (_library, _id, tagging, marker) = tagging_with_slow_load(dir.path());
    let pid = loading_child(&marker, || format!("{:?}", tagging.status()));

    let t = Instant::now();
    drop(tagging);
    assert!(t.elapsed() < Duration::from_secs(5), "{:?}", t.elapsed());
    within(Duration::from_secs(5), "回收子进程", || !alive(pid));
}

/// 加载超时也要结束并回收子进程。
#[test]
fn a_load_timeout_ends_and_reaps_the_subprocess() {
    let dir = tempfile::tempdir().unwrap();
    let marker = dir.path().join("loading.pid");
    let mut tagger = tagger().env(SLOW_LOAD_ENV, marker.to_str().unwrap());
    tagger.load_timeout = Duration::from_secs(1);
    // 超时从启动子进程算起：机器忙时它还没开始加载就被结束了，放宽一倍再来，直到超时落在加载途中。
    while !marker.exists() {
        assert!(
            tagger.load_timeout < Duration::from_secs(60),
            "子进程没有开始加载"
        );
        let result = tagger.start(&model(dir.path()), Device::DirectMl, &|_| {});
        assert!(matches!(result, Err(TagFailure::Crashed(_))));
        tagger.load_timeout *= 2;
    }
    let pid = loading_child(&marker, || "已超时".into());
    within(Duration::from_secs(5), "回收子进程", || !alive(pid));
}

/// 结束开关在子进程开始加载模型之前就交出来：加载中按下它，子进程立即结束并被回收（#76 Core2）。
#[test]
fn the_stopper_ends_the_subprocess_while_it_loads_the_model() {
    let dir = tempfile::tempdir().unwrap();
    let marker = dir.path().join("loading.pid");
    let tagger = tagger().env(SLOW_LOAD_ENV, marker.to_str().unwrap());
    let model = model(dir.path());
    let slot: Arc<Mutex<Option<SessionStopper>>> = Arc::default();
    let registered = slot.clone();
    let loading = std::thread::spawn(move || {
        tagger
            .start(&model, Device::DirectMl, &|stop| {
                *registered.lock().unwrap() = Some(stop)
            })
            .map(|_| ())
    });
    let pid = loading_child(&marker, || "加载中".into());
    let stop = slot.lock().unwrap().take().expect("加载期间已有结束开关");

    let t = Instant::now();
    stop();
    assert!(matches!(
        loading.join().unwrap(),
        Err(TagFailure::Crashed(_))
    ));
    assert!(t.elapsed() < Duration::from_secs(5), "{:?}", t.elapsed());
    assert!(!alive(pid), "子进程已被回收");
}

/// 打标子进程以低于普通的优先级运行（#212）：CPU 档推理会占满所有核，画师同时开着的绘画软件
/// 要能先拿到 CPU。用加载卡住的子进程查它的优先级类，查完结束它。
#[cfg(windows)]
#[test]
fn the_subprocess_runs_below_normal_priority() {
    let dir = tempfile::tempdir().unwrap();
    let marker = dir.path().join("loading.pid");
    let tagger = tagger().env(SLOW_LOAD_ENV, marker.to_str().unwrap());
    let model = model(dir.path());
    let slot: Arc<Mutex<Option<SessionStopper>>> = Arc::default();
    let registered = slot.clone();
    let loading = std::thread::spawn(move || {
        tagger
            .start(&model, Device::Cpu, &|stop| {
                *registered.lock().unwrap() = Some(stop)
            })
            .map(|_| ())
    });
    let pid = loading_child(&marker, || "加载中".into());
    let out = std::process::Command::new("powershell")
        .args([
            "-NoProfile",
            "-Command",
            &format!("(Get-Process -Id {pid}).PriorityClass"),
        ])
        .output()
        .unwrap();
    slot.lock().unwrap().take().expect("加载期间已有结束开关")();
    let _ = loading.join();
    assert_eq!(String::from_utf8_lossy(&out.stdout).trim(), "BelowNormal");
}
