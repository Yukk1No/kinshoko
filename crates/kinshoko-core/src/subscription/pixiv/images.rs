//! pixiv 图片转发（#461）：`i.pximg.net` 不带 pixiv 的 Referer 时回 403（#367），界面不能直接显示，
//! 由后端带上 Referer 去取，存进磁盘缓存再交给界面。
//!
//! 缩略图走 CDN，只限同时几张；原图按订阅来源的下载节拍排队，排在后台检查前面。

mod flights;

use std::error::Error;
use std::io::{ErrorKind, Read};
use std::sync::Arc;
use std::sync::atomic::AtomicBool;
use std::time::Duration;

use super::api::{APP_UA, agent_builder};
use super::{PixivRequests, RequestEpoch};
use crate::diagnostics::{PximgFailure, pximg_failed};
use crate::subscription::SourceError;
use crate::subscription::image_cache::{ImageCache, mime};
use crate::subscription::pace::{POLL, Pacers, Priority, THUMBNAIL_SLOTS};

/// pixiv 的图片主机。只转发这里的图。
pub const IMAGE_HOST: &str = "https://i.pximg.net/";
/// `i.pximg.net` 的原图不带 pixiv 的 Referer 时回 403（#367 实测）。
const IMAGE_REFERER: &str = "https://app-api.pixiv.net/";
/// 单张原图的上限：pixiv 原图最大约 50 MB，超过的多半不是图。
const MAX_IMAGE_BYTES: u64 = 200 * 1024 * 1024;

fn network_failure(error: Option<&std::io::Error>) -> SourceError {
    pximg_failed(match error.map(std::io::Error::kind) {
        Some(ErrorKind::TimedOut | ErrorKind::WouldBlock) => PximgFailure::Timeout,
        _ => PximgFailure::Network,
    });
    SourceError::Network
}

/// 带上 Referer 取一张 pixiv 图。
pub(super) fn fetch(agent: &ureq::Agent, url: &str) -> Result<Vec<u8>, SourceError> {
    let response = agent
        .get(url)
        .set("Referer", IMAGE_REFERER)
        .set("User-Agent", APP_UA)
        .call();
    read_response(response)
}

fn read_response(response: Result<ureq::Response, ureq::Error>) -> Result<Vec<u8>, SourceError> {
    let response = response.map_err(|error| match error {
        ureq::Error::Status(429, _) => SourceError::RateLimited,
        ureq::Error::Status(status, _) => SourceError::Status { status },
        ureq::Error::Transport(e) => {
            network_failure(e.source().and_then(|cause| cause.downcast_ref()))
        }
    })?;
    // We never request a byte range. A partial body can still have a valid magic header.
    if response.status() == 206 {
        return Err(network_failure(None));
    }
    let length = response
        .header("Content-Length")
        .and_then(|n| n.parse().ok());
    if length.is_some_and(|n: u64| n > MAX_IMAGE_BYTES) {
        return Err(SourceError::Unreadable);
    }
    // Avoid geometric growth on ordinary thumbnails. Do not reserve a large
    // original solely on the strength of an untrusted length header.
    let capacity = length.filter(|&n| n <= 8 * 1024 * 1024).unwrap_or(0);
    let mut bytes = Vec::with_capacity(capacity as usize);
    response
        .into_reader()
        .take(MAX_IMAGE_BYTES + 1)
        .read_to_end(&mut bytes)
        .map_err(|e| network_failure(Some(&e)))?;
    if bytes.is_empty() {
        return Err(network_failure(None));
    }
    (bytes.len() as u64 <= MAX_IMAGE_BYTES)
        .then_some(bytes)
        .ok_or(SourceError::Unreadable)
}

/// 下载图片用的连接：同时下载的几张图各留一条连接给下一张接着用。默认只留一条，其余每张图都要重新握手，
/// 一页缩略图因此慢一倍以上（订阅页提速，见 `docs/validation/subscriptions-speed.md`）。
pub(super) fn image_agent() -> ureq::Agent {
    agent_builder()
        .max_idle_connections_per_host(THUMBNAIL_SLOTS)
        .build()
}

/// 转发出去的一张图。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Image {
    pub bytes: Vec<u8>,
    pub mime: &'static str,
}

/// 界面要的图是哪一张：图片主机后面的路径，例如 `c/540x540_70/img-master/img/…_p0_master1200.jpg`。
/// 认不出时为空。
pub(super) fn image_url(path: &str) -> Option<String> {
    image_path(path).map(|path| format!("{IMAGE_HOST}{path}"))
}

pub(super) fn image_path(path: &str) -> Option<&str> {
    let path = path.trim_start_matches('/');
    let ok = path.len() <= 512
        && !path.split('/').any(|s| matches!(s, "" | "." | ".."))
        && path
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'/' | b'_' | b'-' | b'.'));
    ok.then_some(path)
}

fn is_original(normalized_path: &str) -> bool {
    normalized_path.starts_with("img-original/")
}

/// pixiv 图片转发：缓存、节拍与下载。
pub struct PixivImages {
    agent: ureq::Agent,
    pacers: Arc<Pacers>,
    cache: ImageCache,
    flights: flights::Flights,
}

impl PixivImages {
    /// `pacers` 是 pixiv 共用的一份节拍。
    pub fn new(pacers: Arc<Pacers>, cache: ImageCache) -> PixivImages {
        PixivImages {
            agent: image_agent(),
            pacers,
            cache,
            flights: flights::Flights::default(),
        }
    }

    pub fn prepare_cache_purge(&self) -> std::io::Result<()> {
        self.cache.prepare_purge()
    }
    pub fn recover_cache(&self) -> std::io::Result<()> {
        self.cache.recover()
    }
    pub fn finish_cache_purge(&self) -> std::io::Result<()> {
        self.cache.finish_purge()
    }

    /// 取图片主机上 `path` 这张图：缓存里有就不联网。`cancel` 置位时不再发请求。
    pub fn get(
        &self,
        path: &str,
        cancel: &AtomicBool,
        requests: &PixivRequests,
        epoch: RequestEpoch,
    ) -> Result<Image, SourceError> {
        self.get_with(path, cancel, requests, epoch, &mut |url| {
            fetch(&self.agent, url)
        })
    }

    fn get_with(
        &self,
        path: &str,
        cancel: &AtomicBool,
        requests: &PixivRequests,
        epoch: RequestEpoch,
        fetch: &mut dyn FnMut(&str) -> Result<Vec<u8>, SourceError>,
    ) -> Result<Image, SourceError> {
        let path = image_path(path).ok_or(SourceError::Unsupported)?;
        let generation = self.cache.epoch();
        let check = || requests.check(epoch, cancel);
        check()?;
        let cancelled = || check().is_err();
        // Each attempt reacquires pacing and admission. Drop the thumbnail
        // slot before backoff, payload validation or cache publication.
        let original = is_original(path);
        let mut attempt = |url: &str| {
            let _slot;
            if original {
                if !self.pacers.download(Priority::Foreground, cancel) {
                    return Err(SourceError::Cancelled);
                }
            } else {
                _slot = self
                    .pacers
                    .thumbnails
                    .take_until(cancelled)
                    .ok_or(SourceError::Cancelled)?;
            }
            requests.send(epoch, cancel, || fetch(url))
        };
        let key = (Arc::from(path), epoch, generation);
        let result = self.flights.run(key, cancelled, || {
            let url = format!("{IMAGE_HOST}{path}");
            self.read_or_fetch(&url, generation, cancelled, || attempt(&url))
        });
        // Each reader, including a waiter or cache hit, needs its own final check.
        check()?;
        result
    }

    fn read_or_fetch(
        &self,
        url: &str,
        generation: u64,
        cancelled: impl Fn() -> bool,
        mut fetch: impl FnMut() -> Result<Vec<u8>, SourceError>,
    ) -> Result<Image, SourceError> {
        if let Some(bytes) = self.cache.get(url) {
            return Ok(Image {
                mime: mime(&bytes),
                bytes,
            });
        }
        let mut attempt = || fetch().inspect_err(record_failure);
        let bytes = match attempt() {
            // HTTP 429 goes through shared backoff, never a local retry.
            Err(
                SourceError::Network
                | SourceError::Status {
                    status: 408 | 500 | 502..=504,
                },
            ) => {
                let mut remaining = Duration::from_millis(200);
                while !remaining.is_zero() {
                    if cancelled() {
                        return Err(SourceError::Cancelled);
                    }
                    std::thread::sleep(remaining.min(POLL));
                    remaining = remaining.saturating_sub(POLL);
                }
                attempt()?
            }
            result => result?,
        };
        let mime = mime(&bytes);
        if mime == "application/octet-stream" {
            pximg_failed(PximgFailure::Unreadable);
            return Err(SourceError::Unreadable);
        }
        if self.cache.put_at(generation, url, &bytes).is_err() {
            // A cache write failure must not discard a valid download.
            pximg_failed(PximgFailure::CacheIo);
        }
        Ok(Image { bytes, mime })
    }
}

fn record_failure(error: &SourceError) {
    use SourceError as E;
    pximg_failed(match error {
        E::Status { status: 400..=499 } => PximgFailure::Http4xx,
        E::Status { status: 500..=599 } => PximgFailure::Http5xx,
        E::RateLimited => PximgFailure::RateLimited,
        E::LoginRequired | E::LoginExpired => PximgFailure::AccountUnavailable,
        E::Store => PximgFailure::CacheIo,
        E::Unreadable => PximgFailure::Unreadable,
        // Transport errors were classified before losing the I/O error kind.
        _ => return,
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::subscription::image_cache::IMAGE_CACHE_BYTES;
    use std::sync::atomic::Ordering;

    fn setup(dir: &std::path::Path) -> (PixivImages, PixivRequests, RequestEpoch) {
        use crate::subscription::Store;
        use crate::subscription::pixiv::PixivAccount;
        let account = Arc::new(PixivAccount::for_image_test(dir));
        let epoch = account.request_epoch().unwrap();
        let pacers = Arc::new(Pacers::default());
        let requests = PixivRequests::new(
            account,
            pacers.clone(),
            Arc::new(Store::open(dir).unwrap()),
            || 100,
            Arc::new(|_| ()),
        );
        (
            PixivImages::new(pacers, ImageCache::new(dir, IMAGE_CACHE_BYTES)),
            requests,
            epoch,
        )
    }

    const JPEG: &[u8] = &[0xFF, 0xD8, 0xFF, 0xE0, 1, 2, 3];

    #[test]
    fn purge_separates_in_flight_downloads_and_rejects_late_writes() {
        let dir = tempfile::tempdir().unwrap();
        let (images, requests, epoch) = setup(dir.path());
        let cancel = AtomicBool::new(false);
        let read = |fetch: &mut dyn FnMut(&str) -> Result<Vec<u8>, SourceError>| {
            images.get_with("c/a.jpg", &cancel, &requests, epoch, fetch)
        };
        let fresh = [JPEG, &[4]].concat();
        let (entered, started) = std::sync::mpsc::channel();
        let (release, wait) = std::sync::mpsc::channel();
        std::thread::scope(|scope| {
            let old = scope.spawn(move || {
                read(&mut |_| {
                    entered.send(()).unwrap();
                    wait.recv_timeout(Duration::from_secs(5)).unwrap();
                    Ok(JPEG.to_vec())
                })
            });
            started.recv_timeout(Duration::from_secs(5)).unwrap();
            images.prepare_cache_purge().unwrap();
            images.finish_cache_purge().unwrap();
            assert_eq!(read(&mut |_| Ok(fresh.clone())).unwrap().bytes, fresh);
            release.send(()).unwrap();
            assert_eq!(old.join().unwrap().unwrap().bytes, JPEG);
        });
        assert_eq!(read(&mut |_| panic!("cache miss")).unwrap().bytes, fresh);
    }

    #[test]
    fn account_changes_during_download_block_publication() {
        for logout in [false, true] {
            let dir = tempfile::tempdir().unwrap();
            let (images, requests, epoch) = setup(dir.path());
            let result = images.get_with(
                "a.jpg",
                &AtomicBool::new(false),
                &requests,
                epoch,
                &mut |_| {
                    if logout {
                        requests.account.log_out().unwrap();
                    } else {
                        requests.account.set_enabled(false);
                        requests.account.set_enabled(true);
                    }
                    Ok(JPEG.to_vec())
                },
            );
            assert_eq!(result, Err(SourceError::Cancelled));
            assert!(images.cache.get(&image_url("a.jpg").unwrap()).is_none());
        }
    }

    #[test]
    fn incomplete_payload_never_becomes_an_image() {
        for wire in [
            "HTTP/1.1 206 Partial Content\r\nContent-Range: bytes 0-2/10\r\n\r\nabc",
            "HTTP/1.1 200 OK\r\nContent-Length: 10\r\n\r\nabc",
            "HTTP/1.1 200 OK\r\nContent-Length: 0\r\n\r\n",
        ] {
            assert_eq!(
                read_response(Ok(wire.parse().unwrap())),
                Err(SourceError::Network)
            );
        }
    }

    #[test]
    fn oversized_response_and_rate_limit_are_classified_before_reading() {
        let response = "HTTP/1.1 200 OK\r\nContent-Length: 209715201\r\n\r\n"
            .parse()
            .unwrap();
        assert_eq!(read_response(Ok(response)), Err(SourceError::Unreadable));
        let response = ureq::Response::new(429, "Too Many Requests", "").unwrap();
        assert_eq!(
            read_response(Err(ureq::Error::Status(429, response))),
            Err(SourceError::RateLimited)
        );
    }

    #[test]
    fn concurrent_preview_misses_share_one_download_and_publish_to_pack() {
        use std::sync::{
            Barrier,
            atomic::{AtomicUsize, Ordering},
        };
        let dir = tempfile::tempdir().unwrap();
        let (images, requests, epoch) = setup(dir.path());
        let calls = AtomicUsize::new(0);
        let start = Barrier::new(3);
        let original = AtomicUsize::new(0);
        let read = |path: &str| {
            start.wait();
            images.get_with(path, &AtomicBool::new(false), &requests, epoch, &mut |_| {
                calls.fetch_add(1, Ordering::SeqCst);
                images.flights.wait_for_readers(2);
                let bytes = JPEG.to_vec();
                original.store(bytes.as_ptr() as usize, Ordering::SeqCst);
                Ok(bytes)
            })
        };
        std::thread::scope(|scope| {
            let wall = scope.spawn(|| read("/c/5.jpg"));
            let detail = scope.spawn(|| read("c/5.jpg"));
            let replies = [
                read("c/5.jpg"),
                wall.join().unwrap(),
                detail.join().unwrap(),
            ]
            .map(Result::unwrap);
            assert!(replies.iter().all(|image| image.bytes == JPEG));
            assert!(
                replies
                    .iter()
                    .any(|image| image.bytes.as_ptr() as usize == original.load(Ordering::SeqCst))
            );
        });
        assert_eq!(calls.load(Ordering::SeqCst), 1);
        let reopened = ImageCache::new(dir.path(), IMAGE_CACHE_BYTES);
        assert_eq!(reopened.get(&image_url("c/5.jpg").unwrap()).unwrap(), JPEG);
    }

    #[test]
    fn transient_preview_failure_retries_once_but_permanent_errors_do_not() {
        let dir = tempfile::tempdir().unwrap();
        let (images, requests, epoch) = setup(dir.path());
        for (i, (error, retry)) in [
            (SourceError::Network, true),
            (SourceError::Status { status: 408 }, true),
            (SourceError::Status { status: 500 }, true),
            (SourceError::Status { status: 502 }, true),
            (SourceError::Status { status: 503 }, true),
            (SourceError::Status { status: 504 }, true),
            (SourceError::Status { status: 429 }, false),
            (SourceError::Status { status: 501 }, false),
            (SourceError::Status { status: 505 }, false),
            (SourceError::Status { status: 401 }, false),
            (SourceError::Status { status: 403 }, false),
            (SourceError::Status { status: 404 }, false),
            (SourceError::Cancelled, false),
            (SourceError::RateLimited, false),
        ]
        .into_iter()
        .enumerate()
        {
            let mut calls = 0;
            let result = images.get_with(
                &format!("c/{i}.jpg"),
                &AtomicBool::new(false),
                &requests,
                epoch,
                &mut |_| {
                    calls += 1;
                    if calls == 1 {
                        Err(error.clone())
                    } else {
                        Ok(JPEG.to_vec())
                    }
                },
            );
            if retry {
                assert_eq!(result.unwrap().bytes, JPEG);
                assert_eq!(calls, 2);
            } else {
                assert_eq!(result, Err(error));
                assert_eq!(calls, 1);
            }
        }
    }

    #[test]
    fn panicking_leader_disconnects_waiters_and_frees_the_key() {
        let dir = tempfile::tempdir().unwrap();
        let (images, _, epoch) = setup(dir.path());
        let flights = &images.flights;
        let key = || (Arc::from("a.jpg"), epoch, 0);
        let (entered, started) = std::sync::mpsc::channel();
        std::thread::scope(|scope| {
            let leader = scope.spawn(|| {
                flights.run(
                    key(),
                    || false,
                    || {
                        entered.send(()).unwrap();
                        flights.wait_for_readers(1);
                        panic!("download panicked")
                    },
                )
            });
            started.recv_timeout(Duration::from_secs(5)).unwrap();
            assert_eq!(
                flights.run(key(), || false, || unreachable!()),
                Err(SourceError::Cancelled)
            );
            assert!(leader.join().is_err());
        });
        assert_eq!(
            flights.run(key(), || false, || Err(SourceError::Network)),
            Err(SourceError::Network)
        );
    }

    #[test]
    fn a_failed_flight_is_shared_then_forgotten() {
        use std::sync::mpsc::channel;
        use std::time::Duration;
        let dir = tempfile::tempdir().unwrap();
        let (images, requests, epoch) = setup(dir.path());
        let cancel = AtomicBool::new(false);
        let (entered, started) = channel();
        let (release, wait) = channel();
        let images = &images;
        let requests = &requests;
        let cancel = &cancel;
        std::thread::scope(|scope| {
            let first = scope.spawn(move || {
                images.get_with("c/5.jpg", cancel, requests, epoch, &mut |_| {
                    entered.send(()).unwrap();
                    wait.recv_timeout(Duration::from_secs(5)).unwrap();
                    Err(SourceError::Status { status: 404 })
                })
            });
            started.recv_timeout(Duration::from_secs(5)).unwrap();
            let second = scope.spawn(|| {
                images.get_with("c/5.jpg", cancel, requests, epoch, &mut |_| {
                    Ok(JPEG.to_vec())
                })
            });
            images.flights.wait_for_readers(1);
            release.send(()).unwrap();
            assert_eq!(
                first.join().unwrap(),
                Err(SourceError::Status { status: 404 })
            );
            assert_eq!(
                second.join().unwrap(),
                Err(SourceError::Status { status: 404 })
            );
        });
        assert!(
            images
                .get_with("c/5.jpg", cancel, requests, epoch, &mut |_| Ok(
                    JPEG.to_vec()
                ))
                .is_ok()
        );
    }

    #[test]
    fn a_new_429_between_attempts_prevents_the_second_send() {
        let dir = tempfile::tempdir().unwrap();
        let (images, requests, epoch) = setup(dir.path());
        let cancel = AtomicBool::new(false);
        let mut calls = 0;
        let result = images.get_with("c/5.jpg", &cancel, &requests, epoch, &mut |_| {
            calls += 1;
            let _ = requests.send(epoch, &cancel, || Err::<(), _>(SourceError::RateLimited));
            Err(SourceError::Network)
        });
        assert_eq!(result, Err(SourceError::RateLimited));
        assert_eq!(calls, 1);
    }

    #[test]
    fn retry_is_bounded_and_cancellable() {
        let dir = tempfile::tempdir().unwrap();
        let (images, requests, epoch) = setup(dir.path());
        for stop in [false, true] {
            let cancel = AtomicBool::new(false);
            let mut calls = 0;
            let result = images.get_with("c/5.jpg", &cancel, &requests, epoch, &mut |_| {
                calls += 1;
                cancel.store(stop, Ordering::SeqCst);
                Err(SourceError::Network)
            });
            assert_eq!(calls, if stop { 1 } else { 2 });
            assert_eq!(
                result,
                Err(if stop {
                    SourceError::Cancelled
                } else {
                    SourceError::Network
                })
            );
        }
    }

    #[test]
    fn pximg_diagnostics_keep_only_a_fixed_kind_and_count() {
        use crate::diagnostics::LogEvent;
        let safe = serde_json::json!({"event":"pximgFailed","kind":"http_4xx","count":3});
        let mut raw = safe.clone();
        raw["url"] = "https://i.pximg.net/private.jpg?token=secret".into();
        raw["title"] = "private".into();
        let event: LogEvent = serde_json::from_value(raw.clone()).unwrap();
        assert_eq!(serde_json::to_value(event).unwrap(), safe);
        raw["kind"] = "private/path".into();
        assert!(serde_json::from_value::<LogEvent>(raw).is_err());
    }

    #[test]
    fn only_paths_on_the_image_host_are_forwarded() {
        assert_eq!(
            image_url("/c/540x540_70/img-master/img/2024/03/01/09/00/00/5_p0_master1200.jpg")
                .as_deref(),
            Some(
                "https://i.pximg.net/c/540x540_70/img-master/img/2024/03/01/09/00/00/5_p0_master1200.jpg"
            )
        );
        for bad in [
            "",
            "/",
            "img-original/../x.png",
            "a//b.jpg",
            "@example.com/a.jpg",
            "a.jpg?x=1",
            "a b.jpg",
        ] {
            assert_eq!(image_url(bad), None, "{bad}");
        }
        assert!(is_original(image_path("/img-original/5.png").unwrap()));
        assert!(!is_original(
            image_path("/c/540x540_70/img-master/5.jpg").unwrap()
        ));
    }

    #[test]
    fn thumbnails_fetched_at_once_reuse_their_connections() {
        use std::sync::atomic::Ordering;
        let (address, connections) = super::super::test_server::keep_alive(JPEG, THUMBNAIL_SLOTS);
        let agent = image_agent();
        // 一页缩略图按名额同时下载，分好几批：每批都该接着用上一批留下的连接，不再重新握手。
        for _ in 0..3 {
            std::thread::scope(|scope| {
                for i in 0..THUMBNAIL_SLOTS {
                    let (agent, url) = (&agent, format!("{address}{i}.jpg"));
                    scope.spawn(move || fetch(agent, &url).unwrap());
                }
            });
        }
        assert_eq!(connections.load(Ordering::SeqCst), THUMBNAIL_SLOTS);
    }

    #[test]
    fn images_are_fetched_once_then_served_from_cache() {
        let dir = tempfile::tempdir().unwrap();
        let (images, requests, epoch) = setup(dir.path());
        let cancel = AtomicBool::new(false);
        let mut asked = Vec::new();
        let mut fetch = |url: &str| {
            asked.push(url.to_owned());
            Ok(JPEG.to_vec())
        };
        let path = "c/540x540_70/img-master/5_p0.jpg";
        for _ in 0..2 {
            let image = images
                .get_with(path, &cancel, &requests, epoch, &mut fetch)
                .unwrap();
            assert_eq!(image.mime, "image/jpeg");
            assert_eq!(image.bytes, JPEG);
        }
        assert_eq!(asked, [format!("{IMAGE_HOST}{path}")]);

        // 回来的不是图（例如错误页）时不存，下次再试。
        let mut html = |_: &str| Ok(b"<html>".to_vec());
        assert_eq!(
            images.get_with("c/x/6_p0.jpg", &cancel, &requests, epoch, &mut html),
            Err(SourceError::Unreadable)
        );
        assert_eq!(
            images.get_with("../6_p0.jpg", &cancel, &requests, epoch, &mut html),
            Err(SourceError::Unsupported)
        );
    }
}
