//! 安装失败后的重试：用模拟运行时加真实的 updater 插件，向本机的更新入口下载，下载中途断开。

use std::io::{BufRead, BufReader, Write};
use std::net::{TcpListener, TcpStream};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use kinshoko_core::error_projection::ErrorKind;
use tauri::test::{MockRuntime, mock_builder, mock_context, noop_assets};

use super::*;

/// Local manifest and package endpoint. By default the package stream is interrupted.
struct Endpoint {
    url: String,
    downloads: Arc<AtomicUsize>,
}

impl Endpoint {
    /// `on_download` 在每次开始下载、断开之前调用。每个请求单独一个线程，下载途中也能再请求。
    fn start(on_download: impl Fn() + Send + Sync + 'static) -> Self {
        Self::with_download(move |stream| {
            let _ = stream.write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 1048576\r\n\r\npartial");
            on_download();
        })
    }

    fn with_download(on_download: impl Fn(&mut TcpStream) + Send + Sync + 'static) -> Self {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        let downloads = Arc::new(AtomicUsize::new(0));
        let (base, count) = (url.clone(), downloads.clone());
        let on_download = Arc::new(on_download);
        std::thread::spawn(move || {
            for stream in listener.incoming() {
                let mut stream = stream.unwrap();
                let (base, count, on_download) = (base.clone(), count.clone(), on_download.clone());
                std::thread::spawn(move || match request_path(&stream).as_str() {
                    "/latest.json" => respond(&mut stream, &latest(&base)),
                    _ => {
                        count.fetch_add(1, Ordering::SeqCst);
                        on_download(&mut stream);
                    }
                });
            }
        });
        Endpoint { url, downloads }
    }

    fn downloads(&self) -> usize {
        self.downloads.load(Ordering::SeqCst)
    }
}

fn request_path(stream: &TcpStream) -> String {
    let mut reader = BufReader::new(stream);
    let mut line = String::new();
    reader.read_line(&mut line).unwrap();
    let path = line
        .split_whitespace()
        .nth(1)
        .unwrap_or_default()
        .to_owned();
    while reader.read_line(&mut line).unwrap() > 2 {
        line.clear();
    }
    path
}

fn respond(stream: &mut TcpStream, body: &str) {
    let head = format!(
        "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\n\r\n",
        body.len()
    );
    stream.write_all(head.as_bytes()).unwrap();
    stream.write_all(body.as_bytes()).unwrap();
}

/// 本机入口提供的新版本。
const OFFERED: &str = "9.9.9";

fn latest(base: &str) -> String {
    serde_json::json!({
        "version": OFFERED,
        "platforms": { "test": { "url": format!("{base}/kinshoko-setup.exe"), "signature": "!" } },
    })
    .to_string()
}

/// 公开阶段的构建，配置与发布用的 `tauri.conf.json` 相同；实际请求的入口由测试指定。
fn app() -> AppHandle<MockRuntime> {
    app_at_stage("public")
}

fn app_at_stage(stage: &str) -> AppHandle<MockRuntime> {
    let mut context = mock_context(noop_assets());
    let release: serde_json::Value =
        serde_json::from_str(include_str!("../../tauri.conf.json")).unwrap();
    let mut updater = release["plugins"]["updater"].clone();
    updater["dangerousInsecureTransportProtocol"] = true.into();
    updater["releaseStage"] = stage.into();
    context
        .config_mut()
        .plugins
        .0
        .insert("updater".into(), updater);
    let app = mock_builder()
        .manage(crate::app_notice::AppNotices::<MockRuntime>::new(vec![
            crate::window_events::on_notice,
        ]))
        .plugin(tauri_plugin_updater::Builder::new().build())
        .build(context)
        .unwrap();
    let handle = app.handle().clone();
    handle.manage(UpdaterState::new(&handle));
    handle
}

/// 像 [`check_update`] 查到新版本那样，留下可安装的更新。
fn check(app: &AppHandle<MockRuntime>, endpoint: &Endpoint) {
    check_with_idle(app, endpoint, TIMEOUTS.read_idle);
}

fn check_with_idle(app: &AppHandle<MockRuntime>, endpoint: &Endpoint, idle: Duration) {
    let url = Url::parse(&format!("{}/latest.json", endpoint.url)).unwrap();
    let update = tauri::async_runtime::block_on(async {
        with_timeouts(
            app.updater_builder().no_proxy(),
            UpdateTimeouts {
                read_idle: idle,
                ..TIMEOUTS
            },
        )
        .endpoints(vec![url])
        .unwrap()
        .target("test")
        .build()
        .unwrap()
        .check()
        .await
    })
    .unwrap()
    .expect("本机入口提供新版本");
    let state = app.state::<UpdaterState>();
    let version = update.version.clone();
    let ticket = state.flow.begin_check();
    let status = state.flow.complete_check(
        ticket,
        CheckResult::Available {
            update,
            version,
            notes: None,
        },
    );
    assert!(matches!(status, UpdateStatus::Available { .. }));
}

fn install(app: &AppHandle<MockRuntime>) -> ErrorKind {
    install_version(app, OFFERED)
}

fn install_version(app: &AppHandle<MockRuntime>, version: &str) -> ErrorKind {
    let state = app.state::<UpdaterState>();
    tauri::async_runtime::block_on(install_pending(app, &state, version))
        .map_err(crate::command_error::CommandError::from)
        .expect_err("fixture must never install an update")
        .into()
}

#[test]
fn complete_download_with_invalid_base64_is_a_signature_failure() {
    let app = app();
    let endpoint = Endpoint::with_download(|stream| respond(stream, "complete"));
    check(&app, &endpoint);
    assert!(matches!(install(&app), ErrorKind::UpdateSignatureInvalid));
    assert_eq!(endpoint.downloads(), 1);
}

#[cfg(windows)]
#[test]
fn failed_extraction_leaves_no_staging_directory_on_retry() {
    let app = app();
    let endpoint = Endpoint::start(|| {});
    check(&app, &endpoint);
    let state = app.state::<UpdaterState>();
    let claim = state.flow.begin_install(OFFERED).unwrap();
    let mut update = claim.update().clone();
    update.version = uuid::Uuid::new_v4().to_string();
    let marker = format!("-{}-updater-", update.version);
    for _ in 0..2 {
        // A truncated ZIP fails after the staging directory is created, before launch.
        assert!(matches!(
            update.install(b"PK\x03\x04truncated"),
            Err(tauri_plugin_updater::Error::Extract(_))
        ));
        assert!(
            !std::fs::read_dir(std::env::temp_dir())
                .unwrap()
                .any(|entry| {
                    entry
                        .unwrap()
                        .file_name()
                        .to_string_lossy()
                        .contains(&marker)
                })
        );
    }
}

#[test]
fn an_install_without_a_pending_update_returns_the_shell_rejection() {
    let app = app();
    let rejection = crate::command_error::CommandError::from(
        tauri::async_runtime::block_on(install_pending(
            &app,
            &app.state::<UpdaterState>(),
            OFFERED,
        ))
        .unwrap_err(),
    );

    assert_eq!(
        serde_json::to_value(&rejection).unwrap(),
        serde_json::json!({"code": "updateNotPending"})
    );
    assert_eq!(rejection.to_string(), "没有可以安装的更新，请先检查更新。");
}

#[test]
fn a_manual_build_rejects_the_install_and_keeps_the_manual_status() {
    let app = app_at_stage("private");
    let rejection = crate::command_error::CommandError::from(
        tauri::async_runtime::block_on(install_pending(
            &app,
            &app.state::<UpdaterState>(),
            OFFERED,
        ))
        .unwrap_err(),
    );

    assert_eq!(
        serde_json::to_value(&rejection).unwrap(),
        serde_json::json!({"code": "updateManual"})
    );
    assert_eq!(rejection.to_string(), "当前使用安装包手动更新。");
    assert_eq!(
        serde_json::to_value(app.state::<UpdaterState>().flow.status()).unwrap(),
        serde_json::json!({"state": "manual", "message": {"code": "updateManual"}})
    );
}

#[test]
fn each_update_rejection_keeps_its_code_and_log_text() {
    use kinshoko_core::UpdateUnavailable;
    for (rejection, json, text) in [
        (
            UpdateRejection::Unavailable(UpdateUnavailable::NoPublicKey),
            serde_json::json!({"code": "updateNoPublicKey"}),
            "未配置更新公钥，自动更新未启用。请使用新版安装包手动更新。",
        ),
        (
            UpdateRejection::Unavailable(UpdateUnavailable::NoEndpoint),
            serde_json::json!({"code": "updateNoEndpoint"}),
            "未配置原仓库的公开更新入口，自动更新未启用。请使用新版安装包手动更新。",
        ),
        (
            UpdateRejection::Unavailable(UpdateUnavailable::UnknownStage),
            serde_json::json!({"code": "updateUnknownStage"}),
            "更新阶段配置无法识别，自动更新未启用。请使用新版安装包手动更新。",
        ),
        (
            UpdateRejection::Installing,
            serde_json::json!({"code": "updateInstalling"}),
            "正在下载更新，请等这次完成。",
        ),
        (
            UpdateRejection::SignatureInvalid,
            serde_json::json!({"code": "updateSignatureInvalid"}),
            "更新包签名不对，已放弃安装。",
        ),
        (
            UpdateRejection::InstallFailed,
            serde_json::json!({"code": "updateInstallFailed"}),
            "下载或安装更新失败，请稍后重试。",
        ),
    ] {
        let error = crate::command_error::CommandError::from(rejection);
        assert_eq!(serde_json::to_value(&error).unwrap(), json);
        assert_eq!(error.to_string(), text);
    }
}

#[test]
fn retrying_after_an_interrupted_download_downloads_again() {
    let endpoint = Endpoint::start(|| {});
    let app = app();
    check(&app, &endpoint);

    assert_eq!(install(&app), ErrorKind::UpdateInstallFailed);
    assert_eq!(install(&app), ErrorKind::UpdateInstallFailed);
    assert_eq!(endpoint.downloads(), 2, "重试又下载了一次");
    assert!(matches!(
        app.state::<UpdaterState>().flow.status(),
        UpdateStatus::Available { .. }
    ));
}

#[test]
fn an_install_for_another_version_is_refused_without_downloading() {
    let endpoint = Endpoint::start(|| {});
    let app = app();
    check(&app, &endpoint);

    assert_eq!(install_version(&app, "1.0.0"), ErrorKind::UpdateNotPending);
    assert_eq!(endpoint.downloads(), 0, "没有下载画师没确认的版本");
    assert_eq!(install(&app), ErrorKind::UpdateInstallFailed);
    assert_eq!(endpoint.downloads(), 1);
}

#[test]
fn a_channel_change_during_the_download_drops_the_update() {
    let app = app();
    let changer = app.clone();
    let endpoint = Endpoint::start(move || channel_changed(&changer));
    check(&app, &endpoint);

    assert_eq!(install(&app), ErrorKind::UpdateInstallFailed);
    assert_eq!(install(&app), ErrorKind::UpdateNotPending);
    assert_eq!(endpoint.downloads(), 1);
    assert_eq!(
        app.state::<UpdaterState>().flow.status(),
        UpdateStatus::Unchecked
    );
}

#[test]
fn a_second_install_during_the_download_is_refused() {
    let app = app();
    let during = Arc::new(Mutex::new(None));
    let (installer, seen, first) = (app.clone(), during.clone(), AtomicBool::new(true));
    let endpoint = Endpoint::start(move || {
        if first.swap(false, Ordering::SeqCst) {
            *seen.lock().unwrap() = Some(install(&installer));
        }
    });
    check(&app, &endpoint);

    assert_eq!(install(&app), ErrorKind::UpdateInstallFailed);
    assert_eq!(*during.lock().unwrap(), Some(ErrorKind::UpdateInstalling));
    assert_eq!(endpoint.downloads(), 1, "下载途中的第二次安装没有再下载");
    assert_eq!(install(&app), ErrorKind::UpdateInstallFailed);
    assert_eq!(endpoint.downloads(), 2, "失败后可以重试");
}

fn assert_check_timeout(scheme: &'static str, timeouts: UpdateTimeouts) {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let url = Url::parse(&format!(
        "{scheme}://{}/latest.json",
        listener.local_addr().unwrap()
    ))
    .unwrap();
    let (release, wait) = std::sync::mpsc::channel();
    let (ready, stalled) = std::sync::mpsc::channel();
    std::thread::spawn(move || {
        let (mut stream, _) = listener.accept().unwrap();
        // For HTTPS, stall the TLS handshake itself. For HTTP, stall mid-body.
        if scheme == "http" {
            assert_eq!(request_path(&stream), "/latest.json");
            stream
                .write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 100\r\n\r\n{")
                .unwrap();
        }
        ready.send(()).unwrap();
        let _ = wait.recv_timeout(Duration::from_secs(5));
    });
    let app = app();
    let result = tauri::async_runtime::block_on(async {
        with_timeouts(app.updater_builder().no_proxy(), timeouts)
            .endpoints(vec![url])
            .unwrap()
            .target("test")
            .build()
            .unwrap()
            .check()
            .await
    });
    stalled.recv_timeout(Duration::from_secs(5)).unwrap();
    release
        .send(())
        .expect("peer closed before the client timed out");
    assert!(matches!(result, Err(tauri_plugin_updater::Error::Reqwest(e)) if e.is_timeout()));
}

#[test]
fn stalled_tls_handshake_uses_the_connect_budget() {
    assert_check_timeout(
        "https",
        UpdateTimeouts {
            connect: Duration::from_millis(500),
            ..TIMEOUTS
        },
    );
}

#[test]
fn stalled_manifest_times_out() {
    assert_check_timeout(
        "http",
        UpdateTimeouts {
            check: Duration::from_millis(500),
            ..TIMEOUTS
        },
    );
}

#[test]
fn stalled_download_releases_both_install_claims_before_the_peer_closes() {
    let app = app();
    app.manage(crate::backup::BackupState::default());
    let backup = app.state::<crate::backup::BackupState>();
    let (release, wait) = std::sync::mpsc::channel();
    let wait = Mutex::new(Some(wait));
    let during = app.clone();
    let endpoint = Endpoint::start(move || {
        let wait = wait.lock().unwrap().take().unwrap();
        assert!(
            during
                .state::<crate::backup::BackupState>()
                .begin_install()
                .is_err()
        );
        let _ = wait.recv_timeout(Duration::from_secs(5));
    });
    check_with_idle(&app, &endpoint, Duration::from_millis(500));
    let error = tauri::async_runtime::block_on(install_update(
        app.clone(),
        app.state::<UpdaterState>(),
        OFFERED.into(),
    ))
    .unwrap_err();
    release
        .send(())
        .expect("client must time out before the server closes");
    assert_eq!(error.kind(), &ErrorKind::UpdateInstallFailed);
    assert_eq!(endpoint.downloads(), 1);
    drop(backup.begin_install().unwrap());
    drop(
        app.state::<UpdaterState>()
            .flow
            .begin_install(OFFERED)
            .unwrap(),
    );
}
