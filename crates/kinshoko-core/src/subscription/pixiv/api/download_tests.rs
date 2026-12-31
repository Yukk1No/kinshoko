use std::cell::RefCell;
use std::io::{BufRead, BufReader, Write};
use std::net::TcpListener;
use std::sync::atomic::Ordering;

use super::*;
use crate::library::SubscriptionPage;
use crate::subscription::pixiv::PixivAccount;
use crate::subscription::{
    Backlog, CheckReport, Destination, NewSubscription, Store, WorkKind, check,
};

// Only the listing is synthetic. The original goes through the real CDN client.
struct SinglePage {
    source: PixivSource,
    url: String,
}

impl Source for SinglePage {
    fn id(&self) -> SourceId {
        SourceId::Pixiv
    }

    fn works(
        &mut self,
        _: &Subscription,
        _: &mut dyn FnMut(&Work) -> bool,
    ) -> Result<Vec<Work>, SourceError> {
        Ok(vec![Work {
            id: "42".into(),
            kind: WorkKind::Illustration,
            explicit: false,
            author: None,
            tags: vec![],
            page_url: String::new(),
            page_count: 1,
            pages_complete: true,
            pages: vec![self.url.clone()],
            posted_at: 1,
        }])
    }

    fn download(&mut self, url: &str) -> Result<Vec<u8>, SourceError> {
        self.source.download(url)
    }
}

#[derive(Default)]
struct Imports(RefCell<Vec<String>>);

impl Destination for Imports {
    fn import(&self, library: &str, _: SubscriptionPage, _: &[u8]) -> Result<String, String> {
        self.0.borrow_mut().push(library.to_owned());
        Ok("image".into())
    }
}

struct Fixture {
    store: Arc<Store>,
    sub: Subscription,
    imports: Imports,
    dir: tempfile::TempDir,
}

impl Fixture {
    fn new() -> Self {
        let dir = tempfile::tempdir().unwrap();
        let store = Arc::new(Store::open(dir.path()).unwrap());
        let sub = store
            .add(
                NewSubscription {
                    target: Target::PixivArtist {
                        user_id: "1".into(),
                    },
                    name: "artist".into(),
                    library_id: "old".into(),
                    include_explicit: true,
                    include_manga: false,
                    backlog: Backlog::All,
                    private_backlog: None,
                },
                0,
            )
            .unwrap();
        Self {
            store,
            sub,
            imports: Imports::default(),
            dir,
        }
    }

    fn run(
        &self,
        status: u16,
        in_flight: impl FnOnce(&PixivAccount, &AtomicBool, &Store, &str) + Send + 'static,
    ) -> Result<CheckReport, SourceError> {
        let account = Arc::new(PixivAccount::for_image_test(self.dir.path()));
        let epoch = account.request_epoch().unwrap();
        let cancel = Arc::new(AtomicBool::new(false));
        let requests = Arc::new(PixivRequests::new(
            account.clone(),
            Arc::default(),
            self.store.clone(),
            || 10_000,
            Arc::new(|_| ()),
        ));
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let mut source = SinglePage {
            source: PixivSource::new(requests, epoch, cancel.clone(), Priority::Background),
            url: format!("http://{}/42_p0.jpg", listener.local_addr().unwrap()),
        };
        let store = self.store.clone();
        let id = self.sub.id.clone();
        let stop = cancel.clone();
        let (arrived, request) = std::sync::mpsc::channel();
        let server = std::thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            for line in BufReader::new(&stream).lines() {
                if line.unwrap().is_empty() {
                    break;
                }
            }
            arrived.send(()).unwrap();
            in_flight(&account, &stop, &store, &id);
            write!(
                stream,
                "HTTP/1.1 {status} Test\r\nContent-Length: 3\r\nConnection: close\r\n\r\nimg"
            )
            .unwrap();
        });
        let result = check(
            &self.store,
            &self.sub,
            &mut source,
            &self.imports,
            &|| 10_000,
            &cancel,
        );
        // A skipped download must fail the test instead of waiting forever on accept.
        request.try_recv().expect("original was never requested");
        server.join().unwrap();
        result
    }
}

#[test]
fn switching_off_during_a_502_does_not_fail_the_work_or_finish_the_check() {
    let f = Fixture::new();
    let result = f.run(502, |account, cancel, _, _| {
        account.set_enabled(false);
        cancel.store(true, Ordering::SeqCst);
    });
    assert_eq!(result, Err(SourceError::Cancelled));
    assert!(!f.store.has_failed(&f.sub.id).unwrap());
    let saved = f.store.get(&f.sub.id).unwrap();
    assert_eq!(saved.last_checked_at, None);
    assert_eq!(saved.last_failed_at, None);
}

#[test]
fn cancellation_alone_discards_success_but_preserves_source_backoff_on_429() {
    for status in [200, 429] {
        let f = Fixture::new();
        let result = f.run(status, |_, cancel, _, _| {
            cancel.store(true, Ordering::SeqCst);
        });
        assert_eq!(result, Err(SourceError::Cancelled));
        assert!(f.imports.0.borrow().is_empty());
        assert_eq!(
            f.store.backoff(SourceId::Pixiv).unwrap(),
            (status == 429).then_some((910_000, 1))
        );
    }
}

#[test]
fn unsubscribing_during_the_final_download_prevents_import() {
    let f = Fixture::new();
    let result = f.run(200, |_, _, store, id| store.remove(id).unwrap());
    assert_eq!(result, Err(SourceError::Cancelled));
    assert!(f.imports.0.borrow().is_empty());
}

#[test]
fn changing_libraries_during_download_finishes_the_work_in_the_old_library() {
    let f = Fixture::new();
    let result = f.run(200, |_, _, store, id| {
        store.set_library(&[id.to_owned()], "new").unwrap();
    });
    assert_eq!(result.unwrap().collected, 1);
    assert_eq!(*f.imports.0.borrow(), ["old"]);
}

#[test]
fn only_rate_limits_resume_as_soon_as_source_backoff_expires() {
    use crate::subscription::schedule;

    let f = Fixture::new();
    assert_eq!(f.run(429, |_, _, _, _| {}), Err(SourceError::RateLimited));
    let subs = f.store.list().unwrap();
    assert_eq!(subs[0].last_error, Some(SourceError::RateLimited));
    let due = |now| {
        schedule::due(&subs, now, |source| {
            f.store
                .backoff(source)
                .unwrap()
                .is_some_and(|(at, _)| now < at)
        })
    };
    assert!(due(909_999).is_empty());
    assert_eq!(due(910_000).len(), 1);
    assert_eq!(schedule::next_due(&subs, 910_000), Some(910_000));

    f.store
        .note_error(&f.sub.id, &SourceError::Network, 10_000)
        .unwrap();
    let subs = f.store.list().unwrap();
    assert!(schedule::due(&subs, 910_000, |_| false).is_empty());
    assert_eq!(schedule::next_due(&subs, 910_000), Some(1_810_000));
    assert_eq!(schedule::due(&subs, 1_810_000, |_| false).len(), 1);
}

#[test]
fn an_old_502_is_discarded_even_after_switching_back_on() {
    let f = Fixture::new();
    let result = f.run(502, |account, _, _, _| {
        account.set_enabled(false);
        account.set_enabled(true);
    });
    assert_eq!(result, Err(SourceError::Cancelled));
    assert!(!f.store.has_failed(&f.sub.id).unwrap());
}
