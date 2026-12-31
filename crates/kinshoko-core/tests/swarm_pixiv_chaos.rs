//! Loopback-only Pixiv failures. Hold the HTTP response until the competing
//! operation has completed, so the race does not depend on network timing.

use std::cell::RefCell;
use std::io::{BufRead, BufReader, Cursor, ErrorKind, Write};
use std::net::{TcpListener, TcpStream};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, mpsc};
use std::thread;
use std::time::{Duration, Instant};

use kinshoko_core::Library;
use kinshoko_core::library::SubscriptionPage;
use kinshoko_core::subscription::image_cache::{ImageCache, mime};
use kinshoko_core::subscription::pace::{Pacers, Priority};
use kinshoko_core::subscription::pixiv::{
    IMAGE_HOST, Image, PixivAccount, PixivImages, PixivRequests, PixivSource, RequestEpoch,
    work_from_illust,
};
use kinshoko_core::subscription::{
    Backlog, CheckReport, Coverage, Destination, NewSubscription, Source, SourceError, SourceId,
    Store, Subscription, Target, Work, WorkPages, check, schedule,
};
use serde_json::json;

// These private modules are not exported to integration tests. Compile the
// repository's server and flight registry directly, including wait_for_readers.
#[path = "../src/subscription/pixiv/images/flights.rs"]
mod flights;
#[path = "../src/subscription/pixiv/test_server.rs"]
mod test_server;

const POLL: Duration = Duration::from_millis(50);
const TIMEOUT: Duration = Duration::from_secs(10);
const NOW: i64 = 10_000;
const PIXIV: SourceId = SourceId::Pixiv;

fn png(seed: u8) -> Vec<u8> {
    let mut bytes = Cursor::new(Vec::new());
    image::RgbImage::from_pixel(4, 4, image::Rgb([seed, 0, 0]))
        .write_to(&mut bytes, image::ImageFormat::Png)
        .unwrap();
    bytes.into_inner()
}

// keep_alive always sends a complete 200. For faults, let the test own each
// accepted socket and decide exactly when to send headers, bytes and EOF.
struct Server(TcpListener);

impl Server {
    fn new() -> Self {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        listener.set_nonblocking(true).unwrap();
        Self(listener)
    }

    fn url(&self, path: &str) -> String {
        format!("http://{}/{path}", self.0.local_addr().unwrap())
    }

    fn accept(&self, path: &str) -> Pending {
        let start = Instant::now();
        let stream = loop {
            match self.0.accept() {
                Ok((stream, _)) => break stream,
                Err(e) if e.kind() == ErrorKind::WouldBlock => {
                    assert!(start.elapsed() < TIMEOUT, "missing request for {path}");
                    thread::sleep(Duration::from_millis(1));
                }
                Err(e) => panic!("accept: {e}"),
            }
        };
        stream.set_nonblocking(false).unwrap();
        stream.set_read_timeout(Some(TIMEOUT)).unwrap();
        stream.set_write_timeout(Some(TIMEOUT)).unwrap();
        let reader = BufReader::new(&stream);
        let mut lines = reader.lines().map(Result::unwrap);
        assert_eq!(lines.next().unwrap(), format!("GET /{path} HTTP/1.1"));
        let headers: Vec<_> = lines.take_while(|line| !line.is_empty()).collect();
        assert!(
            headers
                .iter()
                .any(|line| line.eq_ignore_ascii_case("Referer: https://app-api.pixiv.net/"))
        );
        Pending(stream)
    }
}

struct Pending(TcpStream);

impl Pending {
    fn reply(self, status: u16, bytes: &[u8]) {
        self.send(status, bytes.len(), bytes);
    }

    fn send(mut self, status: u16, length: usize, bytes: &[u8]) {
        write!(
            self.0,
            "HTTP/1.1 {status} Test\r\nContent-Length: {length}\r\nConnection: close\r\n\r\n"
        )
        .unwrap();
        self.0.write_all(bytes).unwrap();
    }
}

struct Fixture {
    account: Arc<PixivAccount>,
    requests: Arc<PixivRequests>,
    store: Arc<Store>,
    pacers: Arc<Pacers>,
    epoch: RequestEpoch,
    cancel: Arc<AtomicBool>,
    dir: tempfile::TempDir,
}

impl Fixture {
    fn new() -> Self {
        let dir = tempfile::tempdir().unwrap();
        // Legacy reads keep the in-memory account even when migration to
        // DPAPI is unavailable. No OAuth requests or real credentials.
        let saved = json!({
            "refreshToken": "fixture",
            "account": {"userId": "7", "name": "Test", "explicitAllowed": false}
        });
        std::fs::write(dir.path().join("pixiv-account.json"), saved.to_string()).unwrap();
        let account = Arc::new(PixivAccount::open(dir.path(), true));
        let epoch = account.request_epoch().unwrap();
        let store = Arc::new(Store::open(dir.path()).unwrap());
        let pacers = Arc::new(Pacers::default());
        let requests = Arc::new(PixivRequests::new(
            account.clone(),
            pacers.clone(),
            store.clone(),
            now,
            Arc::new(|_| ()),
        ));
        Self {
            account,
            requests,
            store,
            pacers,
            epoch,
            cancel: Arc::new(AtomicBool::new(false)),
            dir,
        }
    }

    fn source(&self) -> PixivSource {
        PixivSource::new(
            self.requests.clone(),
            self.epoch,
            self.cancel.clone(),
            Priority::Foreground,
        )
    }

    fn cache(&self) -> ImageCache {
        ImageCache::new(self.dir.path().join("images"), 1 << 20)
    }
}

thread_local! {
    static BEFORE_NOW: RefCell<Option<Box<dyn FnOnce()>>> = const { RefCell::new(None) };
}

fn now() -> i64 {
    if let Some(hook) = BEFORE_NOW.take() {
        hook();
    }
    NOW
}

#[test]
fn burst_of_429s_advances_once_and_a_late_success_cannot_clear_it() {
    let f = Fixture::new();
    f.store.set_backoff(PIXIV, NOW - 1, 2).unwrap();
    let server = Server::new();
    let url = server.url("burst.png");
    thread::scope(|scope| {
        let download = || f.source().download(&url);
        let late = scope.spawn(download);
        let success = server.accept("burst.png");
        let burst: Vec<_> = (0..4).map(|_| scope.spawn(download)).collect();
        // All four have passed admission before the first 429 is visible.
        let pending: Vec<_> = (0..4).map(|_| server.accept("burst.png")).collect();
        for request in pending {
            request.reply(429, b"");
        }
        for task in burst {
            assert_eq!(task.join().unwrap(), Err(SourceError::RateLimited));
        }
        success.reply(200, &png(1));
        assert_eq!(late.join().unwrap().unwrap(), png(1));
        // Close the listener. A new network attempt would yield Network.
        drop(server);
        assert_eq!(download(), Err(SourceError::RateLimited));
    });
    assert_eq!(
        f.store.backoff(PIXIV).unwrap(),
        Some((NOW + schedule::backoff_ms(2), 3))
    );
}

#[test]
fn intermittent_gateway_errors_do_not_poison_the_next_download() {
    let f = Fixture::new();
    let server = Server::new();
    let url = server.url("intermittent.png");
    let mut source = f.source();
    thread::scope(|scope| {
        scope.spawn(|| {
            for status in [500, 502, 504] {
                server.accept("intermittent.png").reply(status, b"busy");
                server.accept("intermittent.png").reply(200, &png(2));
            }
        });
        for status in [500, 502, 504] {
            f.store.set_backoff(PIXIV, NOW, 1).unwrap();
            assert_eq!(source.download(&url), Err(SourceError::Status { status }));
            assert_eq!(f.store.backoff(PIXIV).unwrap(), Some((NOW, 1)));
            assert_eq!(source.download(&url).unwrap(), png(2));
            assert_eq!(f.store.backoff(PIXIV).unwrap(), None);
        }
    });
}

#[test]
fn short_body_is_a_transport_failure_and_oversized_headers_are_rejected() {
    let f = Fixture::new();
    let server = Server::new();
    let mut source = f.source();
    thread::scope(|scope| {
        scope.spawn(|| {
            server.accept("short.png").send(200, 1024, b"\x89PNG\r\n");
            server.accept("huge.png").send(200, 209_715_201, b"");
        });
        assert_eq!(
            source.download(&server.url("short.png")),
            Err(SourceError::Network)
        );
        assert_eq!(
            source.download(&server.url("huge.png")),
            Err(SourceError::Unreadable)
        );
    });
}

// Only the listing and CDN origin are synthetic. Keep the Pixiv parser,
// download, subscription ledger and library importer on their normal paths.
struct Listing {
    source: PixivSource,
    origin: String,
    pages: u32,
}

impl Source for Listing {
    fn id(&self) -> SourceId {
        PIXIV
    }

    fn works(
        &mut self,
        _: &Subscription,
        _: &mut dyn FnMut(&Work) -> bool,
    ) -> Result<Vec<Work>, SourceError> {
        let pages: Vec<_> = (0..self.pages)
            .map(|n| json!({"image_urls": {"original": format!("{IMAGE_HOST}42_p{n}.png")}}))
            .collect();
        let work = work_from_illust(&json!({
            "id": 42, "type": "illust", "page_count": self.pages, "meta_pages": pages
        }))
        .unwrap();
        Ok(vec![work])
    }

    fn download(&mut self, url: &str) -> Result<Vec<u8>, SourceError> {
        let path = url.strip_prefix(IMAGE_HOST).unwrap();
        self.source.download(&format!("{}{path}", self.origin))
    }
}

struct Collection {
    library: Library,
    subscription: Subscription,
    fixture: Fixture,
}

impl Destination for Collection {
    fn import(
        &self,
        library_id: &str,
        page: SubscriptionPage,
        bytes: &[u8],
    ) -> Result<String, String> {
        assert_eq!(self.library.info().id, library_id);
        self.library
            .import_from_subscription(page, bytes)
            .map_err(|e| e.to_string())
    }
}

impl Collection {
    fn new() -> Self {
        let fixture = Fixture::new();
        let library = Library::create(&fixture.dir.path().join("library"), "Test").unwrap();
        let subscription = fixture
            .store
            .add(
                NewSubscription {
                    target: Target::PixivArtist {
                        user_id: "7".into(),
                    },
                    name: "Test".into(),
                    library_id: library.info().id,
                    include_explicit: false,
                    include_manga: false,
                    backlog: Backlog::All,
                    private_backlog: None,
                },
                0,
            )
            .unwrap();
        Self {
            library,
            subscription,
            fixture,
        }
    }

    fn run(
        &self,
        pages: u32,
        respond: impl FnOnce(&Server) + Send,
    ) -> Result<CheckReport, SourceError> {
        let server = Server::new();
        let mut listing = Listing {
            source: self.fixture.source(),
            origin: server.url(""),
            pages,
        };
        thread::scope(|scope| {
            scope.spawn(move || respond(&server));
            check(
                &self.fixture.store,
                &self.subscription,
                &mut listing,
                self,
                &now,
                &self.fixture.cancel,
            )
        })
    }

    fn coverage(&self, page_count: u32) -> Coverage {
        self.fixture
            .store
            .collected(
                PIXIV,
                &[WorkPages {
                    work_id: "42".into(),
                    page_count,
                }],
                &[],
            )
            .unwrap()
            .remove(0)
            .coverage
    }
}

#[test]
fn a_truncated_transfer_delays_the_check_but_an_html_body_only_fails_the_work() {
    let c = Collection::new();
    let result = c.run(1, |server| {
        server.accept("42_p0.png").send(200, 256, b"short");
    });
    assert_eq!(result, Err(SourceError::Network));
    let store = &c.fixture.store;
    let subscriptions = store.list().unwrap();
    assert_eq!(subscriptions[0].last_error, Some(SourceError::Network));
    assert_eq!(
        schedule::next_due(&subscriptions, NOW),
        Some(NOW + schedule::RETRY_MS)
    );
    assert_eq!(store.backoff(PIXIV).unwrap(), None);
    let report = c
        .run(1, |server| {
            server.accept("42_p0.png").reply(200, b"<html>busy</html>");
        })
        .unwrap();
    assert_eq!((report.failed, report.collected), (1, 0));
    assert_eq!(c.coverage(1), Coverage::Known { missing: vec![0] });
}

#[test]
fn malformed_middle_page_keeps_the_first_receipt_and_only_missing_pages_retry() {
    let c = Collection::new();
    let report = c
        .run(3, |server| {
            server.accept("42_p0.png").reply(200, &png(0));
            // HTTP framing is complete, but the PNG itself ends mid-header.
            server.accept("42_p1.png").reply(200, &png(1)[..12]);
        })
        .unwrap();
    assert_eq!((report.failed, report.collected), (1, 0));
    assert_eq!(
        c.coverage(3),
        Coverage::Known {
            missing: vec![1, 2]
        }
    );
    let report = c
        .run(3, |server| {
            server.accept("42_p1.png").reply(200, &png(1));
            server.accept("42_p2.png").reply(200, &png(2));
        })
        .unwrap();
    assert_eq!((report.failed, report.collected), (0, 2));
    assert_eq!(c.coverage(3), Coverage::Known { missing: vec![] });
    assert_eq!(c.fixture.store.new_count(true).unwrap(), 3);
}

#[test]
#[ignore = "BUG: the first 15-minute Pixiv backoff also incurs the 30-minute failure delay"]
fn first_429_is_due_when_the_source_backoff_ends() {
    let c = Collection::new();
    assert_eq!(
        c.run(1, |server| server.accept("42_p0.png").reply(429, b"")),
        Err(SourceError::RateLimited)
    );
    let store = &c.fixture.store;
    let (until, _) = store.backoff(PIXIV).unwrap().unwrap();
    let subscriptions = store.list().unwrap();
    let due = |at| schedule::due(&subscriptions, at, |_| at < until).len();
    assert_eq!(due(until - 1), 0);
    // RETRY_MS is documented for failures other than rate limits.
    assert_eq!(
        (due(until), schedule::next_due(&subscriptions, until)),
        (1, Some(until))
    );
}

#[test]
fn mid_work_429_resumes_at_the_interrupted_page_on_manual_retry() {
    let c = Collection::new();
    let result = c.run(2, |server| {
        server.accept("42_p0.png").reply(200, &png(0));
        server.accept("42_p1.png").reply(429, b"");
    });
    assert_eq!(result, Err(SourceError::RateLimited));
    assert_eq!(c.coverage(2), Coverage::Known { missing: vec![1] });
    let store = &c.fixture.store;
    let interrupted = store.get(&c.subscription.id).unwrap();
    assert_eq!(interrupted.last_checked_at, None);
    assert_eq!(interrupted.last_error, Some(SourceError::RateLimited));
    assert_eq!(
        store.backoff(PIXIV).unwrap(),
        Some((NOW + schedule::backoff_ms(0), 1))
    );

    // Move the persisted deadline to the current tick without sleeping.
    store.set_backoff(PIXIV, NOW, 1).unwrap();
    let report = c
        .run(2, |server| server.accept("42_p1.png").reply(200, &png(1)))
        .unwrap();
    assert_eq!((report.collected, report.failed), (1, 0));
    assert_eq!(c.coverage(2), Coverage::Known { missing: vec![] });
    assert_eq!(store.backoff(PIXIV).unwrap(), None);
    let finished = store.get(&c.subscription.id).unwrap();
    assert_eq!(finished.last_checked_at, Some(NOW));
    assert_eq!(finished.last_error, None);
}

#[test]
#[ignore = "BUG: a late 502 consumes a retry and marks a cancelled check complete"]
fn disabling_subscriptions_during_a_502_does_not_consume_a_retry() {
    let c = Collection::new();
    let result = c.run(1, |server| {
        let pending = server.accept("42_p0.png");
        c.fixture.account.set_enabled(false);
        c.fixture.cancel.store(true, Ordering::SeqCst);
        pending.reply(502, b"busy");
    });
    let saved = c.fixture.store.get(&c.subscription.id).unwrap();
    let db = rusqlite::Connection::open(c.fixture.dir.path().join("subscriptions.db")).unwrap();
    let attempts: u32 = db
        .query_row(
            "SELECT COALESCE(SUM(attempts), 0) FROM failed_work",
            [],
            |row| row.get(0),
        )
        .unwrap();
    assert_eq!(
        (result, saved.last_checked_at, attempts),
        (Err(SourceError::Cancelled), None, 0)
    );
}

#[test]
#[ignore = "BUG: the last page is imported even after its subscription has been removed"]
fn unsubscribing_before_the_last_response_prevents_import() {
    let c = Collection::new();
    let result = c.run(1, |server| {
        let pending = server.accept("42_p0.png");
        c.fixture.store.remove(&c.subscription.id).unwrap();
        pending.reply(200, &png(0));
    });
    assert_eq!(
        (result, c.coverage(1)),
        (
            Err(SourceError::Cancelled),
            Coverage::Known { missing: vec![0] }
        )
    );
}

#[test]
fn logout_or_switching_off_and_back_on_invalidates_a_pending_success() {
    for logout in [false, true] {
        let f = Fixture::new();
        let server = Server::new();
        thread::scope(|scope| {
            let task = scope.spawn(|| f.source().download(&server.url("old.png")));
            let pending = server.accept("old.png");
            if logout {
                f.account.log_out().unwrap();
                assert_eq!(f.account.request_epoch(), Err(SourceError::LoginRequired));
            } else {
                f.account.set_enabled(false);
                f.account.set_enabled(true);
                assert_ne!(f.account.request_epoch().unwrap(), f.epoch);
            }
            pending.reply(200, &png(3));
            assert_eq!(task.join().unwrap(), Err(SourceError::Cancelled));
        });
    }
}

#[test]
fn thirty_two_readers_share_one_download_even_if_one_waiter_cancels() {
    static BODY: std::sync::LazyLock<Vec<u8>> = std::sync::LazyLock::new(|| png(4));
    let (origin, connections) = test_server::keep_alive(&BODY, 1);
    let f = Fixture::new();
    let registry = flights::Flights::default();
    let epoch = f.epoch;
    let key = move || (Arc::from("c/42.png"), epoch, 0);
    let join = |stop: &AtomicBool| {
        registry.run(
            key(),
            || stop.load(Ordering::SeqCst),
            || panic!("duplicate download"),
        )
    };
    let cancelled = AtomicBool::new(false);
    let (entered, started) = mpsc::channel();
    let (release, resume) = mpsc::channel();
    thread::scope(|scope| {
        let registry = &registry;
        let leader = scope.spawn(move || {
            registry.run(
                key(),
                || false,
                || {
                    entered.send(()).unwrap();
                    resume.recv_timeout(TIMEOUT).unwrap();
                    let bytes = f.source().download(&format!("{origin}c/42.png"))?;
                    Ok(Image {
                        mime: mime(&bytes),
                        bytes,
                    })
                },
            )
        });
        started.recv_timeout(TIMEOUT).unwrap();
        let one = scope.spawn(|| join(&cancelled));
        let others: Vec<_> = (0..30)
            .map(|_| scope.spawn(|| join(&AtomicBool::new(false))))
            .collect();
        registry.wait_for_readers(31);
        cancelled.store(true, Ordering::SeqCst);
        assert_eq!(one.join().unwrap(), Err(SourceError::Cancelled));
        release.send(()).unwrap();
        let expected = leader.join().unwrap().unwrap();
        assert_eq!(expected.bytes, *BODY);
        assert_eq!(expected.mime, "image/png");
        for task in others {
            assert_eq!(task.join().unwrap().unwrap(), expected);
        }
    });
    assert_eq!(connections.load(Ordering::SeqCst), 1);
}

#[test]
fn purge_splits_a_live_miss_from_a_fresh_hit_for_the_same_path() {
    let f = Fixture::new();
    // A miss reaches the clock in admission after joining a flight. Active
    // backoff keeps every miss offline, including while purge.pending exists.
    f.store.set_backoff(PIXIV, NOW + 1, 1).unwrap();
    let images = PixivImages::new(f.pacers.clone(), f.cache());
    let path = "c/purge.png";
    let key = format!("{IMAGE_HOST}{path}");
    let read = || images.get(path, &AtomicBool::new(false), &f.requests, f.epoch);
    let (entered, started) = mpsc::channel();
    let (release, resume) = mpsc::channel();
    thread::scope(|scope| {
        let old = scope.spawn(move || {
            BEFORE_NOW.set(Some(Box::new(move || {
                entered.send(()).unwrap();
                resume.recv_timeout(TIMEOUT).unwrap();
            })));
            read()
        });
        started.recv_timeout(TIMEOUT).unwrap();
        images.prepare_cache_purge().unwrap();
        f.cache().put(&key, &png(5)).unwrap();
        images.finish_cache_purge().unwrap();
        assert_eq!(f.cache().get(&key), None);
        f.cache().put(&key, &png(6)).unwrap();
        // Joining the old flight here would block behind the clock hook.
        assert_eq!(read().unwrap().bytes, png(6));
        release.send(()).unwrap();
        assert_eq!(old.join().unwrap(), Err(SourceError::RateLimited));
    });
    assert_eq!(read().unwrap().bytes, png(6));
}
