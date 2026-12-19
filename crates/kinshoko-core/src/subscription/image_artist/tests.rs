use super::ImageArtistRequest;
use crate::subscription::{
    pixiv::{Artist, PixivWork},
    store::{Outcome, WorkKey},
};
use crate::{
    Library, WorkspaceSession,
    approx::BuiltinApproxTable,
    library::{ImageEdit, SafeMode, SafeModeScope, SubscriptionPage, TagTranslations},
    search::CatalogSearch,
    subscription::*,
};
use std::{io::Cursor, sync::Arc};
const SOURCE: SourceId = SourceId::Pixiv;

fn import(library: &Library, work_id: &str, page: u32, seed: u8) -> String {
    let mut bytes = Cursor::new(Vec::new());
    image::DynamicImage::ImageRgba8(image::RgbaImage::from_pixel(
        2,
        2,
        image::Rgba([seed, 0, 0, 255]),
    ))
    .write_to(&mut bytes, image::ImageFormat::Png)
    .unwrap();
    library
        .import_from_subscription(
            SubscriptionPage {
                source: SOURCE.as_str().into(),
                work_id: work_id.into(),
                page,
                original_name: format!("{work_id}_p{page}.png"),
                page_url: format!("https://www.pixiv.net/artworks/{work_id}"),
                author: Some("Old name".into()),
                tags: vec![],
                explicit: false,
                collected_at: 0,
            },
            bytes.get_ref(),
        )
        .unwrap()
}

fn add_library(session: &WorkspaceSession, temp: &tempfile::TempDir, name: &str) -> Arc<Library> {
    let library = session
        .with_libraries(|device| device.create(&temp.path().join(name), name))
        .unwrap();
    session.configure_library(&library);
    library
}
struct Fixture {
    store: Store,
    session: WorkspaceSession,
    a: Arc<Library>,
    id: String,
    dir: tempfile::TempDir,
}

impl Fixture {
    fn new() -> Self {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("device");
        let search = CatalogSearch::new(
            path.clone(),
            TagTranslations::default(),
            BuiltinApproxTable::bundled(),
        );
        let session = WorkspaceSession::new(
            path.clone(),
            SafeMode::new(false, SafeModeScope::Explicit),
            search,
        );
        let store = Store::open(&path).unwrap();
        let a = add_library(&session, &dir, "a");
        let id = import(&a, "42", 0, 1);
        Self {
            store,
            session,
            a,
            id,
            dir,
        }
    }
}

#[test]
fn detail_projects_one_work_and_keeps_the_links() {
    let f = Fixture::new();
    assert_eq!(import(&f.a, "42", 1, 1), f.id);
    let detail = f.a.image(&f.id).unwrap();
    assert_eq!(detail.pixiv_work_id.as_deref(), Some("42"));
    assert_eq!(detail.source_links, ["https://www.pixiv.net/artworks/42"]);
    assert_eq!(import(&f.a, "43", 0, 1), f.id);
    let detail = f.a.image(&f.id).unwrap();
    assert!(
        serde_json::to_value(detail)
            .unwrap()
            .get("pixivWorkId")
            .is_none()
    );
}

impl Fixture {
    fn resolve(
        &self,
        safe: bool,
        check: impl Fn() -> Result<(), SourceError>,
        fetch: impl FnOnce(&str) -> Result<Option<PixivWork>, SourceError>,
    ) -> Result<Option<Artist>, SourceError> {
        self.store
            .resolve_image_artist(
                &self.session,
                ImageArtistRequest {
                    library_id: &self.a.info().id,
                    image_id: &self.id,
                    expected_work_id: "42",
                    safe_mode: safe,
                },
                check,
                fetch,
            )
            .map(Result::unwrap)
    }
    fn subscribe(&self, target: Target) -> String {
        self.store
            .add(
                NewSubscription {
                    target,
                    name: "Name".into(),
                    library_id: "changed-destination".into(),
                    include_explicit: false,
                    include_manga: false,
                    backlog: Backlog::All,
                    private_backlog: None,
                },
                0,
            )
            .unwrap()
            .id
    }
    fn receipt(&self, lib: &str, id: &str, sub: Option<&str>, explicit: bool) {
        let key = WorkKey {
            library_id: lib,
            source: SOURCE,
            work_id: "42",
        };
        self.store.record_page(&key, 0, id, 0).unwrap();
        if let Some(sub) = sub {
            self.store
                .record_work(&key, sub, Outcome::Collected, explicit, 0)
                .unwrap();
        }
    }
}

fn target() -> Target {
    Target::PixivArtist {
        user_id: "9".into(),
    }
}

#[test]
fn unverified_page_keeps_work_identity_without_claiming_coverage() {
    let f = Fixture::new();
    let sub = f.subscribe(target());
    f.receipt(&f.a.info().id, &f.id, Some(&sub), false);
    f.store
        .conn()
        .execute("UPDATE received_page SET source_page_verified=0", [])
        .unwrap();
    let tags = f.a.image_tags(&f.id, "en").unwrap();
    let unseen = f.store.new_count(true).unwrap();
    let artist = f.resolve(false, || Ok(()), |_| panic!()).unwrap().unwrap();
    assert_eq!(tags, f.a.image_tags(&f.id, "en").unwrap());
    assert_eq!(unseen, f.store.new_count(true).unwrap());
    assert!(
        f.store
            .is_received(&WorkKey {
                library_id: &f.a.info().id,
                source: SOURCE,
                work_id: "42"
            })
            .unwrap()
    );
    assert_eq!(artist.user_id, "9");
    assert_eq!(artist.name, "Name");
    assert_eq!(
        f.store
            .collected(
                SOURCE,
                &[WorkPages {
                    work_id: "42".into(),
                    page_count: 2
                }],
                &[]
            )
            .unwrap()[0]
            .coverage,
        Coverage::Unverified
    );
}

fn work() -> PixivWork {
    PixivWork {
        id: "42".into(),
        kind: WorkKind::Illustration,
        title: String::new(),
        artist: Artist {
            user_id: "010".into(),
            name: " ".into(),
        },
        display_tags: None,
        tags: vec![],
        explicit: false,
        width: 1,
        height: 1,
        pages: vec![],
        page_count: 1,
        pages_complete: true,
        posted_at: 0,
        bookmarked: false,
        followed: false,
        page_url: String::new(),
    }
}

fn online(f: &Fixture) {
    let artist = f
        .resolve(
            false,
            || Ok(()),
            |id| {
                assert_eq!(id, "42");
                Ok(Some(work()))
            },
        )
        .unwrap()
        .unwrap();
    assert_eq!(artist.user_id, "10");
    assert_eq!(artist.name, "10");
}

#[test]
fn only_the_original_artist_subscription_can_resolve_offline() {
    for target in [
        None,
        Some(Target::PixivBookmarks),
        Some(Target::PixivRanking {
            period: RankingPeriod::Day,
            top: 10,
            explicit: false,
        }),
        Some(target()),
    ] {
        let f = Fixture::new();
        f.receipt(&f.a.info().id, &f.id, None, false);
        online(&f);
        let sub = target.clone().map(|t| f.subscribe(t)).unwrap_or_default();
        f.receipt(&f.a.info().id, &f.id, Some(&sub), false);
        if let Some(t @ Target::PixivArtist { .. }) = target {
            f.store.remove(&sub).unwrap();
            f.subscribe(t);
        }
        online(&f);
    }
}

#[test]
fn another_copy_and_moved_receipts_cannot_identify_the_old_source() {
    let f = Fixture::new();
    let b = add_library(&f.session, &f.dir, "b");
    let image = import(&b, "42", 0, 1);
    let sub = f.subscribe(target());
    f.receipt(&b.info().id, &image, Some(&sub), false);
    online(&f);
    let movement = MovedWork {
        subscription_id: sub,
        source: "pixiv".into(),
        work_id: "42".into(),
        from_library_id: b.info().id,
        to_library_id: f.a.info().id,
        pages: vec![MovedPage {
            page: 0,
            from_image_id: image,
            to_image_id: f.id.clone(),
            created: false,
            restored: false,
            layer_existed: true,
        }],
    };
    f.store.move_works(std::slice::from_ref(&movement)).unwrap();
    assert_eq!(
        f.resolve(false, || Ok(()), |_| panic!())
            .unwrap()
            .unwrap()
            .user_id,
        "9"
    );
    f.store.move_works(&[movement.reversed()]).unwrap();
    online(&f);
}

#[test]
fn reject_wrong_or_missing_identity_and_preserve_transport_errors() {
    let f = Fixture::new();
    for id in ["", "0", "18446744073709551616", "-1"] {
        let mut w = work();
        w.artist.user_id = id.into();
        assert!(
            f.resolve(false, || Ok(()), |_| Ok(Some(w)))
                .unwrap()
                .is_none()
        );
    }
    let mut w = work();
    w.id = "43".into();
    for response in [
        Ok(Some(w)),
        Ok(None),
        Err(SourceError::Status { status: 403 }),
        Err(SourceError::Status { status: 404 }),
    ] {
        assert!(f.resolve(false, || Ok(()), |_| response).unwrap().is_none());
    }
    for error in [
        SourceError::Network,
        SourceError::RateLimited,
        SourceError::LoginExpired,
    ] {
        assert_eq!(
            f.resolve(false, || Ok(()), |_| Err(error.clone())),
            Err(error)
        );
    }
}

fn toggle(f: &Fixture, on: bool) {
    f.session
        .visibility()
        .try_commit_safe_mode(|mode| mode.on = on, |_| Ok::<_, ()>(()))
        .unwrap();
}

#[test]
fn explicit_is_rejected_before_or_after_lookup() {
    let f = Fixture::new();
    toggle(&f, true);
    let mut w = work();
    w.explicit = true;
    assert!(
        f.resolve(true, || Ok(()), |_| Ok(Some(w)))
            .unwrap()
            .is_none()
    );
    f.receipt(&f.a.info().id, &f.id, Some(""), true);
    assert!(f.resolve(true, || Ok(()), |_| panic!()).unwrap().is_none());
}

#[test]
fn no_delivery_after_account_visibility_source_or_deletion_change() {
    for change in 0..4 {
        let f = Fixture::new();
        let epoch = std::cell::Cell::new(0);
        let result = f.resolve(
            false,
            || {
                if epoch.get() == 0 {
                    Ok(())
                } else {
                    Err(SourceError::Cancelled)
                }
            },
            |_| {
                match change {
                    0 => epoch.set(1),
                    1 => {
                        toggle(&f, true);
                        toggle(&f, false);
                    }
                    2 => {
                        import(&f.a, "43", 1, 1);
                    }
                    _ => {
                        f.a.edit(std::slice::from_ref(&f.id), &[ImageEdit::Delete])
                            .unwrap();
                    }
                }
                Ok(Some(work()))
            },
        );
        assert!(
            matches!(result, Ok(None) | Err(SourceError::Cancelled)),
            "{change}: {result:?}"
        );
        if change >= 2 {
            assert!(f.resolve(false, || Ok(()), |_| panic!()).unwrap().is_none());
        }
    }
}

#[test]
fn native_layer_without_url_and_external_link_without_native_layer() {
    let f = Fixture::new();
    let db = rusqlite::Connection::open(f.a.info().root.join(crate::library::DB_FILE)).unwrap();
    let sub = f.subscribe(target());
    f.receipt(&f.a.info().id, &f.id, Some(&sub), false);
    db.execute("UPDATE image_source SET url=NULL", []).unwrap();
    let detail = f.a.image(&f.id).unwrap();
    assert!(detail.source_links.is_empty());
    assert_eq!(detail.pixiv_work_id.as_deref(), Some("42"));
    assert_eq!(
        f.resolve(false, || Ok(()), |_| panic!())
            .unwrap()
            .unwrap()
            .user_id,
        "9"
    );
    db.execute("UPDATE image_source SET source='eagle',url='https://pixiv.net/member_illust.php?illust_id=42'",[]).unwrap();
    online(&f);
    db.execute("UPDATE image_source SET url=NULL", []).unwrap();
    assert!(f.resolve(false, || Ok(()), |_| panic!()).unwrap().is_none());
}

#[test]
fn changed_work_and_hidden_duplicate_never_request_details() {
    let f = Fixture::new();
    let result = f.store.resolve_image_artist(
        &f.session,
        ImageArtistRequest {
            library_id: &f.a.info().id,
            image_id: &f.id,
            expected_work_id: "41",
            safe_mode: false,
        },
        || Ok(()),
        |_| panic!(),
    );
    assert!(result.unwrap().unwrap().is_none());
    let b = add_library(&f.session, &f.dir, "b");
    let hidden = import(&b, "71", 0, 1);
    b.edit(
        &[hidden],
        &[ImageEdit::SetRating {
            rating: crate::library::ContentRating::Explicit,
        }],
    )
    .unwrap();
    toggle(&f, true);
    assert!(f.resolve(true, || Ok(()), |_| panic!()).unwrap().is_none());
}

#[test]
fn old_login_cannot_use_local_artist_or_start_a_lookup() {
    let f = Fixture::new();
    let denied = || Err(SourceError::Cancelled);
    assert_eq!(
        f.resolve(false, denied, |_| panic!()),
        Err(SourceError::Cancelled)
    );
    let sub = f.subscribe(target());
    f.receipt(&f.a.info().id, &f.id, Some(&sub), false);
    let checks = std::cell::Cell::new(0);
    assert_eq!(
        f.resolve(
            false,
            || if checks.replace(1) == 0 {
                Ok(())
            } else {
                denied()
            },
            |_| panic!()
        ),
        Err(SourceError::Cancelled)
    );
}
