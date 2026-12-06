//! 画师目录：用脚本代替 pixiv、用临时 SQLite 核对同步、安全模式、竞态与订阅写入。

mod adapter;
mod interleavings;
mod races;
mod sync;
mod writes;

use std::collections::{HashMap, VecDeque};
use std::sync::mpsc::{Receiver, Sender, channel};
use std::sync::{Arc, Mutex};
use std::time::{Duration, SystemTime};

use serde_json::{Value, json};

use super::*;
use crate::library::SafeModeScope;
use crate::subscription::pace::Priority;
use crate::subscription::pixiv::{Account, Session};

pub(super) const T0: i64 = 1_700_000_000_000;
pub(super) const MINUTE: i64 = 60_000;

pub(super) fn first(visibility: &str) -> String {
    format!("/v1/user/following?user_id=1&restrict={visibility}")
}

pub(super) fn next(visibility: &str, offset: u32) -> String {
    format!(
        "https://app-api.pixiv.net/v1/user/following?user_id=1&restrict={visibility}&offset={offset}"
    )
}

/// 一页关注：每位画师带一个全年龄作品。
pub(super) fn page(ids: &[u64], next: Option<&str>) -> Value {
    let previews: Vec<Value> = ids
        .iter()
        .map(|id| {
            json!({
                "user": { "id": id, "name": format!("A{id}"),
                          "profile_image_urls": { "medium": format!("https://i.pximg.net/user-profile/{id}.jpg") } },
                "illusts": [work(id * 100, *id, json!(0))],
            })
        })
        .collect();
    json!({ "user_previews": previews, "next_url": next })
}

pub(super) fn work(id: u64, user: u64, x_restrict: Value) -> Value {
    json!({
        "id": id, "user": { "id": user }, "x_restrict": x_restrict,
        "image_urls": { "square_medium": format!("https://i.pximg.net/c/360x360/{id}.jpg") },
    })
}

/// 按路径依次给出回应的假 pixiv；可以在某个路径上停住，等测试放行。
#[derive(Default)]
pub(super) struct Script {
    responses: HashMap<String, VecDeque<Result<Value, SourceError>>>,
    pub(super) asked: Arc<Mutex<Vec<(String, Priority)>>>,
    gate: Option<(String, Sender<()>, Receiver<()>)>,
}

impl Script {
    pub(super) fn on(mut self, path: &str, response: Result<Value, SourceError>) -> Self {
        self.responses
            .entry(path.to_owned())
            .or_default()
            .push_back(response);
        self
    }

    /// 第一次请求 `path` 时先告诉测试（`entered`），等测试放行（`release`）再回应。
    pub(super) fn hold(mut self, path: &str) -> (Self, Receiver<()>, Sender<()>) {
        let (entered_tx, entered) = channel();
        let (release, release_rx) = channel();
        self.gate = Some((path.to_owned(), entered_tx, release_rx));
        (self, entered, release)
    }

    pub(super) fn paths(&self) -> Vec<String> {
        self.asked
            .lock()
            .unwrap()
            .iter()
            .map(|(path, _)| path.clone())
            .collect()
    }
}

impl FollowPages for Script {
    fn follow_page(&mut self, path: &str, priority: Priority) -> Result<Value, SourceError> {
        self.asked.lock().unwrap().push((path.to_owned(), priority));
        if self.gate.as_ref().is_some_and(|(held, ..)| held == path) {
            let (_, entered, release) = self.gate.take().unwrap();
            entered.send(()).unwrap();
            release.recv_timeout(Duration::from_secs(10)).unwrap();
        }
        self.responses
            .get_mut(path)
            .and_then(VecDeque::pop_front)
            .unwrap_or(Err(SourceError::Status { status: 404 }))
    }
}

pub(super) struct Harness {
    _dir: tempfile::TempDir,
    pub(super) store: Arc<Store>,
    pub(super) account: Arc<PixivAccount>,
    pub(super) directory: ArtistDirectory,
}

pub(super) fn session(user_id: &str) -> Session {
    Session {
        access_token: "token".into(),
        refresh_token: "refresh".into(),
        expires_at: SystemTime::now() + Duration::from_secs(600),
        account: Account {
            user_id: user_id.into(),
            name: "Name".into(),
            explicit_allowed: false,
            avatar: String::new(),
        },
    }
}

pub(super) fn harness() -> Harness {
    let dir = tempfile::tempdir().unwrap();
    let store = Arc::new(Store::open(dir.path()).unwrap());
    let account = Arc::new(PixivAccount::open(dir.path(), true));
    account.logged_in(session("1")).unwrap();
    let directory = ArtistDirectory::new(store.clone(), account.clone());
    Harness {
        _dir: dir,
        store,
        account,
        directory,
    }
}

#[test]
fn first_pages_keep_raw_ratings_and_belong_to_one_owner_view_and_feed() {
    use crate::subscription::pixiv::{Feed, WorksPage};

    let h = harness();
    let epoch = h.epoch();
    let feed = Feed::Artist {
        user_id: "9".into(),
        manga: true,
    };
    let page: WorksPage = serde_json::from_value(serde_json::json!({
        "works": [{
            "id": "8", "kind": "manga", "title": "", "artist": {"userId": "9", "name": ""},
            "tags": [], "explicit": true, "width": 1, "height": 1, "pages": [],
            "pageCount": 1, "pagesComplete": false, "postedAt": 0, "bookmarked": false,
            "followed": false, "pageUrl": ""
        }],
        "next": "cursor"
    }))
    .unwrap();
    let dir = &h.directory;
    dir.save_first_page(epoch, "1", true, &feed, &page).unwrap();
    let reopened = ArtistDirectory::new(
        Arc::new(Store::open(h._dir.path()).unwrap()),
        h.account.clone(),
    );
    assert_eq!(
        reopened.first_page(epoch, "1", true, &feed).unwrap(),
        Some(page.clone())
    );
    let illustrations = Feed::Artist {
        user_id: "9".into(),
        manga: false,
    };
    assert!(
        dir.first_page(epoch, "1", true, &illustrations)
            .unwrap()
            .is_none()
    );
    assert!(dir.first_page(epoch, "1", false, &feed).unwrap().is_none());
    assert!(
        dir.first_page(epoch, "1", true, &Feed::Following)
            .unwrap()
            .is_none()
    );
    h.account.logged_in(session("2")).unwrap();
    assert!(dir.save_first_page(epoch, "1", true, &feed, &page).is_err());
    assert!(dir.first_page(h.epoch(), "1", true, &feed).is_err());
    assert!(
        dir.first_page(h.epoch(), "2", true, &feed)
            .unwrap()
            .is_none()
    );
    dir.forget_others(None, &h._dir.path().join("forget"))
        .unwrap();
    assert_eq!(h.count("SELECT count(*) FROM pixiv_first_page"), 0);
}

pub(super) const SAFE: SafeMode = SafeMode {
    on: true,
    scope: SafeModeScope::Questionable,
};
pub(super) const OPEN: SafeMode = SafeMode {
    on: false,
    scope: SafeModeScope::Questionable,
};

impl Harness {
    pub(super) fn epoch(&self) -> RequestEpoch {
        self.account.request_epoch().unwrap()
    }

    pub(super) fn read(&self) -> ArtistDirectorySnapshot {
        self.directory.read(self.epoch(), OPEN).unwrap()
    }

    /// 按意图开始并读完一轮（同一个线程里）；没有新的一轮时返回 false。
    pub(super) fn sync(&self, intent: DirectoryIntent, now: i64, script: &mut Script) -> bool {
        let (_, run) = self.directory.start(self.epoch(), intent, now).unwrap();
        match run {
            Some(run) => {
                self.directory.synchronize(run, script, || now, || ());
                true
            }
            None => false,
        }
    }

    pub(super) fn count(&self, sql: &str) -> i64 {
        self.store.conn().query_row(sql, [], |r| r.get(0)).unwrap()
    }
}

/// 目录里的 (画师 ID, 关系)，按显示的先后。
pub(super) fn follows(snapshot: &ArtistDirectorySnapshot) -> Vec<(&str, FollowState)> {
    snapshot
        .rows
        .iter()
        .map(|row| (row.user_id.as_str(), row.follow))
        .collect()
}

pub(super) fn options(library_id: &str) -> ArtistOptions {
    ArtistOptions {
        name: "Artist".into(),
        library_id: library_id.into(),
        include_explicit: true,
        include_manga: false,
        backlog: Backlog::NewOnly,
    }
}
