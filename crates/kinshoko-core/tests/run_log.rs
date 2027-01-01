//! 运行日志（#219）：错误、警告与关键事件的时间点和耗时，只写本机，按天切分，
//! 最多保留 7 天或 20 MB；画师决定是否连同诊断信息导出。日志里没有文件名、路径、
//! 标签文字或图片。

use std::sync::{Arc, Mutex};

use kinshoko_core::diagnostics::{Clock, Detail, LogEvent, Moment, RunLog};

/// 东八区 2026-10-21 14:03:05.123。
const OCT_21_AFTERNOON: i64 = 1_792_562_585_123;
const DAY_MS: i64 = 86_400_000;
const CHINA: i32 = 8 * 3600;

#[derive(Clone)]
struct TestClock(Arc<Mutex<Moment>>);

impl TestClock {
    fn at(unix_ms: i64) -> TestClock {
        TestClock(Arc::new(Mutex::new(Moment {
            unix_ms,
            utc_offset_secs: CHINA,
        })))
    }

    fn advance(&self, ms: i64) {
        self.0.lock().unwrap().unix_ms += ms;
    }
}

impl Clock for TestClock {
    fn now(&self) -> Moment {
        *self.0.lock().unwrap()
    }
}

fn open(dir: &std::path::Path, clock: &TestClock) -> RunLog {
    RunLog::open(dir, true, Arc::new(clock.clone()))
}

fn files(dir: &std::path::Path) -> Vec<String> {
    let mut names: Vec<String> = std::fs::read_dir(dir)
        .unwrap()
        .map(|e| e.unwrap().file_name().into_string().unwrap())
        .collect();
    names.sort();
    names
}

fn lines(path: &std::path::Path) -> Vec<serde_json::Value> {
    std::fs::read_to_string(path)
        .unwrap()
        .lines()
        .map(|l| serde_json::from_str(l).unwrap())
        .collect()
}

#[test]
fn pximg_failures_are_counted_by_kind_without_logging_every_card() {
    let dir = tempfile::tempdir().unwrap();
    let clock = TestClock::at(OCT_21_AFTERNOON);
    let log = open(dir.path(), &clock);
    let record = |kind| {
        log.record(
            serde_json::from_value(serde_json::json!({
                "event": "pximgFailed", "kind": kind, "count": 1,
                "url": "https://i.pximg.net/private.jpg?token=secret",
                "title": "private"
            }))
            .unwrap(),
        );
    };
    for _ in 0..50 {
        record("network");
    }
    record("cache_io");
    clock.advance(60_000);
    record("network");
    let rows = lines(&dir.path().join("run-2026-10-21.jsonl"));
    assert_eq!(rows.len(), 3);
    assert_eq!(rows[0]["level"], "warn");
    assert_eq!(rows[0]["count"], 1);
    assert_eq!(rows[1]["kind"], "cache_io");
    assert_eq!(rows[2]["kind"], "network");
    assert_eq!(rows[2]["count"], 50);
    assert!(!serde_json::to_string(&rows).unwrap().contains("private"));
    log.clear().unwrap();
    record("network");
    assert_eq!(lines(&dir.path().join("run-2026-10-21.jsonl")).len(), 1);
}

#[test]
fn pximg_rate_limit_starts_at_the_first_successful_write() {
    let dir = tempfile::tempdir().unwrap();
    let clock = TestClock::at(OCT_21_AFTERNOON);
    let log = open(dir.path(), &clock);
    let path = dir.path().join("run-2026-10-21.jsonl");
    let failure: LogEvent = serde_json::from_value(serde_json::json!({
        "event": "pximgFailed", "kind": "timeout", "count": 1,
        "url": "https://example.invalid/private.jpg?token=fake-secret",
        "account": "private-artist"
    }))
    .unwrap();

    // A directory in place of today's file blocks append even with elevated permissions.
    std::fs::create_dir(&path).unwrap();
    log.record(failure.clone());
    std::fs::remove_dir(&path).unwrap();
    clock.advance(1_000);
    log.record(failure.clone());
    assert!(
        path.is_file(),
        "first timeout after recovery was suppressed"
    );
    let first = lines(&path);
    assert_eq!(first.len(), 1);
    assert_eq!(first[0]["event"], "pximgFailed");
    assert_eq!(first[0]["kind"], "timeout");
    assert_eq!(first[0]["at"], "2026-10-21T14:03:06.123+08:00");

    // One minute after the failed write, only 59 seconds have passed since recovery.
    clock.advance(59_000);
    log.record(failure.clone());
    assert_eq!(lines(&path).len(), 1);
    clock.advance(1_000);
    log.record(failure);
    let rows = lines(&path);
    assert_eq!(rows.len(), 2);
    assert_eq!(rows[1]["count"], 2);

    let bundle = dir.path().join("report.zip");
    log.export(&bundle, "report").unwrap();
    let exported = unzip_logs(&bundle);
    let saved: Vec<serde_json::Value> = exported
        .lines()
        .map(|line| serde_json::from_str(line).unwrap())
        .collect();
    assert_eq!(saved, rows);
    assert!(!exported.contains("private") && !exported.contains("fake-secret"));
}

#[test]
fn pximg_pending_count_survives_a_failed_write_on_the_next_day() {
    let dir = tempfile::tempdir().unwrap();
    let clock = TestClock::at(OCT_21_AFTERNOON);
    let log = open(dir.path(), &clock);
    let timeout = |count| LogEvent::PximgFailed {
        kind: kinshoko_core::diagnostics::PximgFailure::Timeout,
        count,
    };
    log.record(timeout(1));
    log.record(timeout(3));

    clock.advance(DAY_MS);
    let path = dir.path().join("run-2026-10-22.jsonl");
    std::fs::create_dir(&path).unwrap();
    log.record(timeout(10));
    std::fs::remove_dir(&path).unwrap();
    clock.advance(1_000);
    log.record(timeout(2));
    assert!(path.is_file(), "failed append advanced the timeout window");

    clock.advance(60_000);
    log.record(timeout(1));
    let rows = lines(&path);
    assert_eq!(rows.len(), 2);
    assert_eq!(rows[0]["count"], 5);
    assert_eq!(rows[1]["count"], 1);
}

#[test]
fn each_event_is_one_line_in_the_file_for_the_local_day_with_local_time_and_level() {
    let dir = tempfile::tempdir().unwrap();
    let clock = TestClock::at(OCT_21_AFTERNOON);
    let log = open(dir.path(), &clock);

    log.record(LogEvent::CaptureStarted);
    log.record(LogEvent::ImportStarted {
        library: None,
        paths: 3,
    });

    assert_eq!(files(dir.path()), ["run-2026-10-21.jsonl"]);
    let lines = lines(&dir.path().join("run-2026-10-21.jsonl"));
    assert_eq!(lines.len(), 2);
    assert_eq!(lines[0]["at"], "2026-10-21T14:03:05.123+08:00");
    assert_eq!(lines[0]["level"], "info");
    assert_eq!(lines[0]["event"], "captureStarted");
    assert_eq!(lines[1]["paths"], 3);
}

/// 首屏各步的耗时（#313）：步骤名、毫秒数，有数量时带上数量。
#[test]
fn a_timing_is_one_line_with_its_step_and_milliseconds() {
    let dir = tempfile::tempdir().unwrap();
    let clock = TestClock::at(OCT_21_AFTERNOON);
    let log = open(dir.path(), &clock);

    log.record(LogEvent::Took {
        step: "浏览：一页",
        ms: 42,
        count: Some(120),
    });
    log.record(LogEvent::Took {
        step: "打开资料库：合计",
        ms: 6500,
        count: None,
    });

    let lines = lines(&dir.path().join("run-2026-10-21.jsonl"));
    assert_eq!(lines[0]["event"], "took");
    assert_eq!(lines[0]["step"], "浏览：一页");
    assert_eq!(lines[0]["ms"], 42);
    assert_eq!(lines[0]["count"], 120);
    assert_eq!(lines[1]["ms"], 6500);
    assert!(lines[1].get("count").is_none());
}

#[test]
fn a_disabled_log_writes_nothing_and_turning_it_off_keeps_what_was_written() {
    let dir = tempfile::tempdir().unwrap();
    let clock = TestClock::at(OCT_21_AFTERNOON);
    let old = "run-2026-10-01.jsonl";
    std::fs::write(dir.path().join(old), "old").unwrap();
    let log = RunLog::open(dir.path(), false, Arc::new(clock.clone()));
    log.record(LogEvent::CaptureStarted);
    assert_eq!(files(dir.path()), [old]);

    log.set_enabled(true);
    log.record(LogEvent::CaptureStarted);
    log.set_enabled(false);
    log.record(LogEvent::PinsHidden);

    let lines = lines(&dir.path().join("run-2026-10-21.jsonl"));
    assert_eq!(lines.len(), 1);
}

#[test]
fn local_midnight_starts_a_new_file() {
    let dir = tempfile::tempdir().unwrap();
    // 东八区 23:59:59。
    let clock = TestClock::at(1_792_598_399_000);
    let log = open(dir.path(), &clock);
    log.record(LogEvent::CaptureStarted);
    clock.advance(2_000);
    log.record(LogEvent::CaptureStarted);

    assert_eq!(
        files(dir.path()),
        ["run-2026-10-21.jsonl", "run-2026-10-22.jsonl"]
    );
}

#[test]
fn days_older_than_a_week_are_removed() {
    let dir = tempfile::tempdir().unwrap();
    let clock = TestClock::at(OCT_21_AFTERNOON);
    let log = open(dir.path(), &clock);
    for _ in 0..10 {
        log.record(LogEvent::CaptureStarted);
        clock.advance(DAY_MS);
    }
    log.record(LogEvent::CaptureStarted);

    assert_eq!(
        files(dir.path()),
        [
            "run-2026-10-25.jsonl",
            "run-2026-10-26.jsonl",
            "run-2026-10-27.jsonl",
            "run-2026-10-28.jsonl",
            "run-2026-10-29.jsonl",
            "run-2026-10-30.jsonl",
            "run-2026-10-31.jsonl",
        ]
    );
}

#[test]
fn a_restart_prunes_old_days_and_keeps_appending_today() {
    let dir = tempfile::tempdir().unwrap();
    let clock = TestClock::at(OCT_21_AFTERNOON);
    open(dir.path(), &clock).record(LogEvent::CaptureStarted);
    clock.advance(8 * DAY_MS);
    open(dir.path(), &clock).record(LogEvent::CaptureStarted);
    open(dir.path(), &clock).record(LogEvent::PinsHidden);

    assert_eq!(files(dir.path()), ["run-2026-10-29.jsonl"]);
    assert_eq!(lines(&dir.path().join("run-2026-10-29.jsonl")).len(), 2);
}

#[test]
fn the_log_never_takes_more_than_twenty_megabytes_and_keeps_the_newest_events() {
    let dir = tempfile::tempdir().unwrap();
    let clock = TestClock::at(OCT_21_AFTERNOON);
    // 脱敏后 detail 长度固定。预置写满的分卷，确保仍实际触发大小上限和换卷。
    for n in 1..=6 {
        std::fs::File::create(dir.path().join(format!("run-2026-10-20-{n:04}.jsonl")))
            .unwrap()
            .set_len(4 * 1024 * 1024)
            .unwrap();
    }
    std::fs::File::create(dir.path().join("run-2026-10-21.jsonl"))
        .unwrap()
        .set_len(4 * 1024 * 1024)
        .unwrap();
    let log = open(dir.path(), &clock);
    log.record(LogEvent::CaptureStarted);
    assert_eq!(
        dir.path()
            .join("run-2026-10-21-0001.jsonl")
            .metadata()
            .unwrap()
            .len(),
        4 * 1024 * 1024
    );
    log.record(LogEvent::ImportStarted {
        library: None,
        paths: 424_242,
    });
    assert!(dir.path().join("run-2026-10-21-0001.jsonl").exists());
    assert!(!dir.path().join("run-2026-10-20-0001.jsonl").exists());

    let size: u64 = std::fs::read_dir(dir.path())
        .unwrap()
        .map(|e| e.unwrap().metadata().unwrap().len())
        .sum();
    assert!(size <= 20 * 1024 * 1024, "日志占用 {size} 字节");
    let bundle = dir.path().join("bundle-size.zip");
    log.export(&bundle, "诊断").unwrap();
    let text = unzip_logs(&bundle);
    assert!(text.contains("424242"), "最新一天的事件还在");
    std::fs::remove_file(bundle).unwrap();
}

/// 导出包里的全部日志文字，按文件名顺序拼起来。
fn unzip_logs(path: &std::path::Path) -> String {
    use std::io::Read as _;
    let mut zip = zip::ZipArchive::new(std::fs::File::open(path).unwrap()).unwrap();
    let mut names: Vec<String> = zip.file_names().map(str::to_owned).collect();
    names.sort();
    let mut text = String::new();
    for name in names.iter().filter(|n| n.starts_with("logs/")) {
        zip.by_name(name)
            .unwrap()
            .read_to_string(&mut text)
            .unwrap();
    }
    text
}

#[test]
fn the_export_holds_the_diagnostics_report_and_the_recent_days_of_logs() {
    let dir = tempfile::tempdir().unwrap();
    let out = tempfile::tempdir().unwrap();
    let clock = TestClock::at(OCT_21_AFTERNOON);
    let log = open(dir.path(), &clock);
    log.record(LogEvent::CaptureStarted);
    clock.advance(DAY_MS);
    log.record(LogEvent::PinsHidden);

    let bundle = out.path().join("kinshoko.zip");
    log.export(&bundle, "Kinshoko 诊断信息\n版本 1.0.0-beta.2\n")
        .unwrap();

    let mut zip = zip::ZipArchive::new(std::fs::File::open(&bundle).unwrap()).unwrap();
    let mut names: Vec<String> = zip.file_names().map(str::to_owned).collect();
    names.sort();
    assert_eq!(
        names,
        [
            "logs/run-2026-10-21.jsonl",
            "logs/run-2026-10-22.jsonl",
            "诊断信息.txt"
        ]
    );
    let mut report = String::new();
    std::io::Read::read_to_string(&mut zip.by_name("诊断信息.txt").unwrap(), &mut report).unwrap();
    assert_eq!(report, "Kinshoko 诊断信息\r\n版本 1.0.0-beta.2\r\n");
    let text = unzip_logs(&bundle);
    assert!(text.contains("captureStarted") && text.contains("pinsHidden"));
}

#[test]
fn error_details_lose_paths_and_file_names_before_they_reach_the_disk() {
    let dir = tempfile::tempdir().unwrap();
    let clock = TestClock::at(OCT_21_AFTERNOON);
    let log = open(dir.path(), &clock);
    let error = std::io::Error::other(r"无法打开 C:\Users\画师\参考\秘密角色.png：拒绝访问");

    log.record(LogEvent::Problem {
        level: kinshoko_core::diagnostics::Level::Error,
        site: "钉剪贴板",
        detail: Detail::new(&error),
    });
    log.record(LogEvent::Frontend {
        level: kinshoko_core::diagnostics::Level::Error,
        detail: Detail::new("TypeError at http://tauri.localhost/assets/index.js:12 秘密角色.png"),
    });

    let text = std::fs::read_to_string(dir.path().join("run-2026-10-21.jsonl")).unwrap();
    assert!(!text.contains("画师"), "{text}");
    assert!(!text.contains("秘密角色"), "{text}");
    assert!(!text.contains("tauri.localhost"), "{text}");
    let lines = lines(&dir.path().join("run-2026-10-21.jsonl"));
    assert_eq!(lines[0]["level"], "error");
    assert!(lines[0].get("site").is_none());
    assert_eq!(lines[0]["detail"], "redacted");
}

#[test]
fn disk_and_export_keep_only_structured_fields_even_for_old_or_broken_lines() {
    use kinshoko_core::diagnostics::{Level, LibraryNo};
    use std::io::Read as _;
    const PRIVATE: &str = r"画师小林-项目A 用户名 小林 标签 委托 私稿.kinshoko-settings C:\Users\artist\秘密 草图.png";
    let dir = tempfile::tempdir().unwrap();
    let log = open(dir.path(), &TestClock::at(OCT_21_AFTERNOON));
    log.record(LogEvent::Problem {
        level: Level::Warn,
        site: PRIVATE,
        detail: Detail::new(PRIVATE),
    });
    log.record(LogEvent::Frontend {
        level: Level::Error,
        detail: Detail::frontend("pinClosed"),
    });
    log.record(LogEvent::Frontend {
        level: Level::Error,
        detail: Detail::frontend("privateClientName"),
    });
    log.record(LogEvent::Took {
        step: PRIVATE,
        ms: 85,
        count: None,
    });
    log.record(LogEvent::ImportStarted {
        library: Some(LibraryNo::from_index(2)),
        paths: 1,
    });
    log.set_enabled(false);
    let disk = std::fs::read_to_string(dir.path().join("run-2026-10-21.jsonl")).unwrap();
    let old = serde_json::json!({
        "at":"2026-10-21T14:03:05.123+08:00", "level":"warn", "event":"problem",
        "detail":PRIVATE, "site":PRIVATE, "unknown":{PRIVATE:PRIVATE}
    });
    let mut forged = old.clone();
    forged["at"] = PRIVATE.into();
    let mut timing = old.clone();
    timing["event"] = "took".into();
    timing["step"] = "浏览：一页".into();
    timing["ms"] = 731.into();
    std::fs::write(
        dir.path().join("run-2026-10-21-0001.jsonl"),
        format!("{old}\n{forged}\n{timing}\n{PRIVATE}\n"),
    )
    .unwrap();
    let bundle = dir.path().join("export.zip");
    let report = kinshoko_core::diagnostics::report(
        &kinshoko_core::diagnostics::AppFacts {
            version: "1.3.0-rc.1".into(),
            force_srgb: false,
            force_srgb_in_effect: false,
            run_log: false,
            data_migration_problem: Some(PRIVATE.into()),
        },
        &kinshoko_core::diagnostics::SystemFacts {
            windows: PRIVATE.into(),
            cpu: PRIVATE.into(),
            memory_bytes: 0,
            gpus: vec![PRIVATE.into()],
            webview2: Some("154.0.4258.53".into()),
            displays: vec![],
        },
        0,
    );
    log.export(&bundle, &report).unwrap();
    let mut zip = zip::ZipArchive::new(std::fs::File::open(&bundle).unwrap()).unwrap();
    let mut exported = String::new();
    for i in 0..zip.len() {
        zip.by_index(i)
            .unwrap()
            .read_to_string(&mut exported)
            .unwrap();
    }
    assert!(exported.contains("1.3.0-rc.1"));
    assert!(
        exported.contains("731") && exported.contains("浏览：一页"),
        "{exported}"
    );
    for text in [&disk, &exported] {
        for secret in [
            "画师",
            "小林",
            "项目A",
            "委托",
            "私稿",
            "Users",
            "artist",
            "草图",
            "privateClientName",
            "unknown",
        ] {
            assert!(!text.contains(secret), "{text}");
        }
        assert!(
            text.contains("资料库 #3") && text.contains("pinClosed") && text.contains("85"),
            "{text}"
        );
    }
    log.clear().unwrap();
    assert_eq!(files(dir.path()), ["export.zip"]);
}

/// 领域错误的 `Display` 只进日志：名称与位置从来源就不写，留下的是原因。
#[test]
fn domain_errors_name_their_cause_but_no_file_library_group_or_tag() {
    use kinshoko_core::DeviceLibraryError;
    use kinshoko_core::error_projection::{ErrorKind, Failure};
    use kinshoko_core::library::Error;
    use kinshoko_core::reference_groups::{GroupError, UnavailableReason};
    let root = || std::path::PathBuf::from(r"D:\虚构画师\秘密 图库");
    let samples = [
        (Error::NotEmpty(root()).to_string(), "所选位置不是空文件夹"),
        (
            Error::OriginalMissing(root()).to_string(),
            "原文件不在了，可能被移走或删除",
        ),
        (
            Error::AmbiguousTag("秘密 标签".into()).to_string(),
            "有多个同名标签，请从候选中选择",
        ),
        (
            Error::DuplicateTagName("秘密 标签".into()).to_string(),
            "同一命名空间里已有同名标签",
        ),
        (
            Error::ExternalTaken("秘密 标签".into()).to_string(),
            "外部名称已对应到另一个标签",
        ),
        (
            DeviceLibraryError::IdentityChanged { root: root() }.to_string(),
            "登记的位置已是另一个资料库，请选择正确位置重新登记",
        ),
        (
            DeviceLibraryError::Unavailable {
                root: root(),
                reason: Error::NotALibrary(root()),
            }
            .to_string(),
            "资料库暂时不可用。请确认移动盘已连接；资料库搬家后请选择新位置重新登记。原因：这里没有 Kinshoko 资料库",
        ),
        (
            UnavailableReason::LibraryMissing {
                root: r"D:\虚构画师\秘密 图库".into(),
            }
            .to_string(),
            "登记的位置没有这个资料库（移动盘没插，或资料库搬了家）",
        ),
        (
            UnavailableReason::LibraryUnavailable {
                cause: Box::new(ErrorKind::NotALibrary {
                    path: r"D:\虚构画师\秘密 图库".into(),
                }),
            }
            .to_string(),
            "资料库暂时不可用：notALibrary",
        ),
        (
            GroupError::Unreadable {
                name: "秘密 参考组".into(),
                cause: Box::new(Failure::system("EOF")),
            }
            .to_string(),
            "参考组文件已损坏：无法核对其中一个参考组：EOF",
        ),
    ];
    for (text, expected) in samples {
        assert_eq!(text, expected);
        assert_eq!(
            serde_json::to_value(Detail::new(&text)).unwrap(),
            serde_json::json!("redacted")
        );
    }
}

#[test]
fn even_ordinary_text_is_discarded() {
    for text in [
        "TypeError: Cannot read properties of undefined (reading 'id').",
        "版本 1.4.0-rc.1，耗时 12.5 ms。",
        r#"图库 "工作参考" 已打开"#,
    ] {
        assert_eq!(
            serde_json::to_value(Detail::new(text)).unwrap(),
            serde_json::json!("redacted")
        );
    }
}

#[test]
fn a_library_appears_only_by_its_number() {
    let dir = tempfile::tempdir().unwrap();
    let clock = TestClock::at(OCT_21_AFTERNOON);
    let log = open(dir.path(), &clock);

    log.record(LogEvent::ImportStarted {
        library: Some(kinshoko_core::diagnostics::LibraryNo::from_index(1)),
        paths: 2,
    });

    let lines = lines(&dir.path().join("run-2026-10-21.jsonl"));
    assert_eq!(lines[0]["library"], "资料库 #2");
}

#[test]
fn clearing_removes_every_day() {
    let dir = tempfile::tempdir().unwrap();
    let clock = TestClock::at(OCT_21_AFTERNOON);
    let log = open(dir.path(), &clock);
    log.record(LogEvent::CaptureStarted);
    clock.advance(DAY_MS);
    log.record(LogEvent::CaptureStarted);

    log.clear().unwrap();
    log.record(LogEvent::PinsHidden);

    assert_eq!(files(dir.path()), ["run-2026-10-22.jsonl"]);
    assert_eq!(lines(&dir.path().join("run-2026-10-22.jsonl")).len(), 1);
}

#[test]
fn the_old_usage_log_is_merged_away_and_other_files_are_left_alone() {
    let dir = tempfile::tempdir().unwrap();
    for name in ["usage.jsonl", "usage.1.jsonl", "notes.txt"] {
        std::fs::write(dir.path().join(name), "{}\n").unwrap();
    }
    let clock = TestClock::at(OCT_21_AFTERNOON);
    let log = open(dir.path(), &clock);
    log.record(LogEvent::CaptureStarted);
    log.clear().unwrap();

    assert_eq!(files(dir.path()), ["notes.txt"]);
}

static CAPTURED: std::sync::Mutex<Vec<LogEvent>> = std::sync::Mutex::new(Vec::new());

fn capture(event: LogEvent) {
    CAPTURED.lock().unwrap().push(event);
}

/// 等锁、持锁 100 毫秒以上各记一条，只带取锁处的行号；短的不记（#337）。
#[test]
fn long_lock_waits_and_holds_are_recorded_with_where_the_lock_was_taken() {
    use kinshoko_core::diagnostics::{HeldLock, set_timing_sink};
    use std::time::{Duration, Instant};
    set_timing_sink(capture);
    let site = std::panic::Location::caller();

    // 机器正好在取放之间停顿时，这一次就不算短：清掉重来。
    loop {
        CAPTURED.lock().unwrap().clear();
        let start = Instant::now();
        drop(HeldLock::acquired("测试锁：短", site, start));
        if start.elapsed() < Duration::from_millis(100) {
            break;
        }
    }
    {
        let _held = HeldLock::acquired(
            "测试锁：长",
            site,
            Instant::now() - Duration::from_millis(150),
        );
        std::thread::sleep(Duration::from_millis(120));
    }

    let events: Vec<serde_json::Value> = CAPTURED
        .lock()
        .unwrap()
        .iter()
        .filter(|e| {
            matches!(
                e,
                LogEvent::LockWaited {
                    lock: "测试锁：长",
                    ..
                } | LogEvent::LockHeld {
                    lock: "测试锁：长",
                    ..
                }
            )
        })
        .map(|e| serde_json::to_value(e).unwrap())
        .collect();
    assert_eq!(events.len(), 2, "{events:?}");
    assert_eq!(events[0]["event"], "lockWaited");
    assert_eq!(events[1]["event"], "lockHeld");
    for event in &events {
        assert!(event.get("lock").is_none());
        assert!(event.get("source").is_none());
        assert_eq!(event["line"], site.line());
        assert!(event["ms"].as_u64().unwrap() >= 100, "{event}");
    }
}

/// 写进日志文件的锁事件仍带着这一行的时间（`at`），取锁处另起一个字段（#337）。
#[test]
fn a_lock_event_in_the_file_keeps_its_timestamp() {
    let dir = tempfile::tempdir().unwrap();
    let clock = TestClock::at(OCT_21_AFTERNOON);
    let log = open(dir.path(), &clock);

    log.record(LogEvent::LockHeld {
        lock: "统一标签目录",
        source: "workspace",
        line: 212,
        ms: 1380,
    });

    let text = std::fs::read_to_string(dir.path().join("run-2026-10-21.jsonl")).unwrap();
    assert_eq!(text.matches("\"at\"").count(), 1, "{text}");
    let lines = lines(&dir.path().join("run-2026-10-21.jsonl"));
    assert_eq!(lines[0]["at"], "2026-10-21T14:03:05.123+08:00");
    assert!(lines[0].get("source").is_none());
    assert_eq!(lines[0]["line"], 212);
}

#[test]
fn export_recomputes_fixed_event_levels() {
    let dir = tempfile::tempdir().unwrap();
    let log = open(dir.path(), &TestClock::at(OCT_21_AFTERNOON));
    std::fs::write(
        dir.path().join("run-2026-10-21.jsonl"),
        r#"{"at":"2026-10-21T14:03:05.123+08:00","level":"info","event":"panic","line":42}"#,
    )
    .unwrap();
    let bundle = dir.path().join("report.zip");
    log.export(&bundle, "report").unwrap();
    let row: serde_json::Value = serde_json::from_str(&unzip_logs(&bundle)).unwrap();
    assert_eq!(row["level"], "error");
}

#[test]
fn exhausted_roll_numbers_do_not_consume_the_rate_limit() {
    use kinshoko_core::diagnostics::PximgFailure;
    let dir = tempfile::tempdir().unwrap();
    let clock = TestClock::at(OCT_21_AFTERNOON);
    let path = dir.path().join("run-2026-10-21.jsonl");
    let last = dir.path().join("run-2026-10-21-4294967295.jsonl");
    std::fs::write(&last, "").unwrap();
    std::fs::File::create(&path)
        .unwrap()
        .set_len(4 * 1024 * 1024)
        .unwrap();
    let log = open(dir.path(), &clock);
    let failure = LogEvent::PximgFailed {
        kind: PximgFailure::Timeout,
        count: 1,
    };
    log.record(failure.clone());
    std::fs::remove_file(last).unwrap();
    log.record(failure);
    assert_eq!(lines(&path)[0]["count"], 1);
}

#[test]
fn a_failed_export_keeps_the_report_it_would_have_replaced() {
    let dir = tempfile::tempdir().unwrap();
    let log = open(dir.path(), &TestClock::at(OCT_21_AFTERNOON));
    let to = dir.path().join("report.zip");
    std::fs::write(&to, b"prior").unwrap();
    std::fs::create_dir(dir.path().join("run-2026-10-21.jsonl")).unwrap();
    assert!(log.export(&to, "report").is_err());
    assert_eq!(std::fs::read(&to).unwrap(), b"prior");
    assert_eq!(files(dir.path()), ["report.zip", "run-2026-10-21.jsonl"]);
}

#[test]
fn an_export_leaves_out_days_past_the_week_even_while_logging_is_off() {
    let dir = tempfile::tempdir().unwrap();
    let clock = TestClock::at(OCT_21_AFTERNOON);
    let log = open(dir.path(), &clock);
    log.record(LogEvent::CaptureStarted);
    log.set_enabled(false);
    let to = dir.path().join("report.zip");
    clock.advance(6 * DAY_MS);
    log.export(&to, "report").unwrap();
    assert!(unzip_logs(&to).contains("captureStarted"));
    clock.advance(DAY_MS);
    log.export(&to, "report").unwrap();
    assert!(!unzip_logs(&to).contains("captureStarted"));
}

#[test]
fn clearing_removes_the_old_usage_log_even_while_logging_is_off() {
    let dir = tempfile::tempdir().unwrap();
    for name in ["usage.jsonl", "usage.1.jsonl", "notes.txt"] {
        std::fs::write(dir.path().join(name), b"old").unwrap();
    }
    let clock = TestClock::at(OCT_21_AFTERNOON);
    RunLog::open(dir.path(), false, std::sync::Arc::new(clock))
        .clear()
        .unwrap();
    assert_eq!(files(dir.path()), ["notes.txt"]);
}

/// 保存失败的原因会显示给画师，还可能被贴进反馈里，不能带上临时文件的路径。
#[test]
fn a_failed_export_names_the_cause_without_a_path() {
    let dir = tempfile::tempdir().unwrap();
    let log = open(dir.path(), &TestClock::at(OCT_21_AFTERNOON));
    let to = dir.path().join("missing").join("report.zip");
    let cause = std::fs::File::create(&to).unwrap_err().to_string();
    assert_eq!(log.export(&to, "report").unwrap_err().to_string(), cause);
}
