//! 亲手收进资料库（#461 第 3 步）：画师在应用内浏览里挑的作品，收整个作品或多页作品的某几页。
//!
//! 作者、作品标签、来源链接与成人分级同订阅收进来的图（同一个 [`Destination`]）；动图跳过。
//! 已收的页不再收，除非画师明确要求再收一次（例如图在资料库里被删掉了）。收过以后自动订阅把这个
//! 作品当作已收，不再收第二份。

use std::collections::BTreeSet;
use std::sync::atomic::{AtomicBool, Ordering};

use serde::{Deserialize, Serialize};
use ts_rs::TS;

use super::SourceId;
use super::check::{Destination, SourceError, Work, WorkKind, original_name};
use super::store::receipts::MAX_PAGES;
use super::store::{BY_HAND, Coverage, Outcome, Store, WorkKey, WorkPages};
use crate::library::SubscriptionPage;

/// 一次亲手收图的结果。
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct HandReport {
    /// 这次收进来的页。
    pub collected: u32,
    /// 之前已收、这次没再收的页。
    pub already: u32,
    /// 没收成的页（下载或导入失败），可以再试。
    pub failed: u32,
    /// 动图，不收。
    pub skipped: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, TS)]
#[serde(tag = "kind", rename_all = "camelCase")]
#[ts(export)]
pub enum CollectSelection {
    Missing,
    All { again: bool },
    Pages { pages: Vec<u32>, again: bool },
}

impl CollectSelection {
    /// A single page can be verified independently of a truncated page list.
    pub(super) fn single_page(&self) -> Option<u32> {
        match self {
            Self::Pages { pages, .. } if pages.len() == 1 => Some(pages[0]),
            _ => None,
        }
    }
}

/// 把 `work` 的 `pages`（为空时全部页）收进 `library_id`。`again` 为真时已收的页也重新下载导入
/// （资料库里有字节相同的图时只合并来源，不会多出一份）。`download` 取一页原图。
///
/// 频率限制、登录问题与取消让这次收图停下，已收的页留着；单页下载或导入失败只记进 `failed`。
#[allow(clippy::too_many_arguments)]
pub fn collect_by_hand(
    store: &Store,
    source: SourceId,
    library_id: &str,
    work: &Work,
    selection: &CollectSelection,
    download: &mut dyn FnMut(&str) -> Result<Vec<u8>, SourceError>,
    destination: &dyn Destination,
    now: &dyn Fn() -> i64,
    cancel: &AtomicBool,
) -> Result<HandReport, SourceError> {
    if work.id.is_empty() || !(1..=MAX_PAGES).contains(&work.page_count) {
        return Err(SourceError::Unsupported);
    }
    let detail;
    let work = if let Some(page) = selection.single_page()
        && work.kind != WorkKind::Animation
        && !work.verified_original(page)
    {
        if cancel.load(Ordering::SeqCst) {
            return Err(SourceError::Cancelled);
        }
        let read = store.work_detail.get().ok_or(SourceError::Unreadable)?;
        detail = read(&work.id)?
            .filter(|fresh| {
                fresh.id == work.id
                    && fresh.kind == work.kind
                    && (1..=MAX_PAGES).contains(&fresh.page_count)
                    && fresh.verified_original(page)
            })
            .ok_or(SourceError::Unreadable)?;
        &detail
    } else {
        work
    };
    let _claim = store.claim(source, &work.id);
    let key = WorkKey {
        library_id,
        source,
        work_id: &work.id,
    };
    let mut report = HandReport::default();
    if work.kind == WorkKind::Animation {
        store.record_work(
            &key,
            BY_HAND,
            Outcome::SkippedAnimation,
            work.explicit,
            now(),
        )?;
        report.skipped = true;
        return Ok(report);
    }
    if !work.pages_complete && selection.single_page().is_none() {
        return Err(SourceError::Unreadable);
    }
    let (wanted, again): (BTreeSet<_>, _) = match selection {
        CollectSelection::Missing => {
            let mut receipts = store.collected(
                source,
                &[WorkPages {
                    work_id: work.id.clone(),
                    page_count: work.page_count,
                }],
                &[],
            )?;
            let Coverage::Known { missing } = receipts.remove(0).coverage else {
                return Err(SourceError::Unsupported);
            };
            (missing.into_iter().collect(), false)
        }
        CollectSelection::All { again } => ((0..work.page_count).collect(), *again),
        CollectSelection::Pages { pages, again } => (
            pages
                .iter()
                .copied()
                .filter(|page| *page < work.page_count)
                .collect(),
            *again,
        ),
    };
    let done = store.received_pages(&key, work.page_count)?;
    for page in wanted {
        if done.contains(&page) && !again {
            report.already += 1;
            continue;
        }
        if cancel.load(Ordering::SeqCst) {
            return Err(SourceError::Cancelled);
        }
        let url = work.pages.get(page as usize).map_or("", String::as_str);
        // 这一页没有原图地址：页序照旧，算没收成。
        if url.is_empty() {
            report.failed += 1;
            continue;
        }
        let bytes = match download(url) {
            Ok(bytes) => bytes,
            Err(error) if error.stops_check() => return Err(error),
            Err(_) => {
                report.failed += 1;
                continue;
            }
        };
        let info = SubscriptionPage {
            source: source.as_str().to_owned(),
            work_id: work.id.clone(),
            page,
            original_name: original_name(&work.id, page, url),
            page_url: work.page_url.clone(),
            author: work.author.clone(),
            tags: work.tags.clone(),
            explicit: work.explicit,
            collected_at: work.posted_at,
        };
        let Ok(image_id) = destination.import(library_id, info, &bytes) else {
            report.failed += 1;
            continue;
        };
        store.record_page(&key, page, &image_id, now())?;
        // 订阅已收过这个作品时保留它的记录（只补页）。
        store.record_work(&key, BY_HAND, Outcome::Collected, work.explicit, now())?;
        report.collected += 1;
    }
    Ok(report)
}

#[cfg(test)]
mod tests {
    use std::cell::RefCell;

    use super::*;
    fn collected(store: &Store, id: &str, page_count: u32) -> Vec<u32> {
        store
            .collected(
                SourceId::Pixiv,
                &[WorkPages {
                    work_id: id.into(),
                    page_count,
                }],
                &[],
            )
            .unwrap()
            .remove(0)
            .libraries
            .into_iter()
            .flat_map(|lib| lib.pages)
            .collect()
    }

    /// 记下导入了什么；`fail` 里的页导入失败。
    #[derive(Default)]
    struct Shelf {
        imported: RefCell<Vec<(String, SubscriptionPage)>>,
        fail: Vec<u32>,
    }

    impl Destination for Shelf {
        fn import(
            &self,
            library_id: &str,
            page: SubscriptionPage,
            _bytes: &[u8],
        ) -> Result<String, String> {
            if self.fail.contains(&page.page) {
                return Err("坏图".into());
            }
            let id = format!("img-{}-{}", page.work_id, page.page);
            self.imported
                .borrow_mut()
                .push((library_id.to_owned(), page));
            Ok(id)
        }
    }

    fn work(id: &str, kind: WorkKind, pages: usize) -> Work {
        Work {
            id: id.into(),
            kind,
            explicit: true,
            author: Some("画师".into()),
            tags: vec!["オリジナル".into()],
            page_url: format!("https://www.pixiv.net/artworks/{id}"),
            page_count: pages as u32,
            pages_complete: true,
            pages: (0..pages)
                .map(|p| format!("https://i.pximg.net/img-original/img/{id}_p{p}.png"))
                .collect(),
            posted_at: 1000,
        }
    }

    fn run(
        store: &Store,
        shelf: &Shelf,
        work: &Work,
        pages: Option<&[u32]>,
        again: bool,
    ) -> Result<HandReport, SourceError> {
        collect_by_hand(
            store,
            SourceId::Pixiv,
            "lib",
            work,
            &match pages {
                Some(pages) => CollectSelection::Pages {
                    pages: pages.to_vec(),
                    again,
                },
                None => CollectSelection::All { again },
            },
            &mut |url| Ok(url.as_bytes().to_vec()),
            shelf,
            &|| 5,
            &AtomicBool::new(false),
        )
    }

    #[test]
    fn one_verified_original_is_collectable_without_the_other_pages() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(dir.path()).unwrap();
        let shelf = Shelf::default();
        let mut w = work("7", WorkKind::Manga, 4);
        w.pages_complete = false;
        w.pages.truncate(3);
        w.pages[1].clear();
        assert_eq!(
            run(&store, &shelf, &w, None, false),
            Err(SourceError::Unreadable)
        );
        assert_eq!(
            run(&store, &shelf, &w, Some(&[2]), false)
                .unwrap()
                .collected,
            1
        );
        assert_eq!(collected(&store, "7", 4), [2]);
        w.pages[1] = w.pages[2].clone();
        assert_eq!(
            run(&store, &shelf, &w, Some(&[1]), false),
            Err(SourceError::Unreadable)
        );
    }

    #[test]
    fn only_an_unverified_selected_page_reads_details_and_rechecks_the_mapping() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(dir.path()).unwrap();
        let shelf = Shelf::default();
        let mut w = work("7", WorkKind::Manga, 4);
        w.pages_complete = false;
        w.pages[1].clear();
        w.pages[2] = w.pages[0].clone();
        store.set_work_detail_reader(|id| {
            assert_eq!(id, "7");
            let mut detail = work(id, WorkKind::Manga, 4);
            detail.pages_complete = false;
            detail.pages[2] = detail.pages[0].clone();
            detail.pages[3].clear();
            Ok(Some(detail))
        });
        assert_eq!(
            run(&store, &shelf, &w, Some(&[3]), false)
                .unwrap()
                .collected,
            1
        );
        assert_eq!(
            run(&store, &shelf, &w, Some(&[1]), false)
                .unwrap()
                .collected,
            1
        );
        assert_eq!(
            run(&store, &shelf, &w, Some(&[2]), false),
            Err(SourceError::Unreadable)
        );
        assert_eq!(collected(&store, "7", 4), [1, 3]);
    }

    #[test]
    fn collects_the_chosen_pages_with_the_same_facts_as_subscriptions() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(dir.path()).unwrap();
        let shelf = Shelf::default();
        let w = work("7", WorkKind::Manga, 3);
        let report = run(&store, &shelf, &w, Some(&[2, 0, 9]), false).unwrap();
        assert_eq!(report.collected, 2);
        let imported = shelf.imported.borrow();
        let (library, first) = &imported[0];
        assert_eq!(library, "lib");
        assert_eq!(first.page, 0);
        assert_eq!(first.original_name, "7_p0.png");
        assert_eq!(first.author.as_deref(), Some("画师"));
        assert!(first.explicit);
        assert_eq!(first.source, "pixiv");
        assert_eq!(collected(&store, "7", 3), vec![0, 2]);
    }

    #[test]
    fn collected_pages_are_not_collected_again_unless_asked() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(dir.path()).unwrap();
        let shelf = Shelf::default();
        let w = work("7", WorkKind::Illustration, 2);
        run(&store, &shelf, &w, Some(&[0]), false).unwrap();
        let report = run(&store, &shelf, &w, None, false).unwrap();
        assert_eq!((report.collected, report.already), (1, 1));
        assert_eq!(shelf.imported.borrow().len(), 2);
        // 图在资料库里被删掉了：画师可以再收。
        let report = run(&store, &shelf, &w, Some(&[0]), true).unwrap();
        assert_eq!((report.collected, report.already), (1, 0));
    }

    #[test]
    fn animations_are_skipped_and_failures_reported() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(dir.path()).unwrap();
        let shelf = Shelf {
            fail: vec![1],
            ..Shelf::default()
        };
        let report = run(
            &store,
            &shelf,
            &work("1", WorkKind::Animation, 1),
            None,
            false,
        )
        .unwrap();
        assert!(report.skipped);
        assert!(collected(&store, "1", 1).is_empty());
        let report = run(
            &store,
            &shelf,
            &work("2", WorkKind::Illustration, 2),
            None,
            false,
        )
        .unwrap();
        assert_eq!((report.collected, report.failed), (1, 1));
        // 没有原图地址的页算没收成，后面的页还是原来的页号。
        let mut gap = work("3", WorkKind::Manga, 3);
        gap.pages[1].clear();
        let report = run(&store, &Shelf::default(), &gap, None, false).unwrap();
        assert_eq!((report.collected, report.failed), (2, 1));
        assert_eq!(collected(&store, "3", 3), vec![0, 2]);
    }

    #[test]
    fn hand_picked_works_are_not_new_and_stay_out_of_the_subscription_list() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(dir.path()).unwrap();
        run(
            &store,
            &Shelf::default(),
            &work("7", WorkKind::Illustration, 1),
            None,
            false,
        )
        .unwrap();
        assert_eq!(store.new_count(true).unwrap(), 0);
        assert!(store.recent(10).unwrap().is_empty());
        // 自动订阅把它当作已收。
        let key = WorkKey {
            library_id: "lib",
            source: SourceId::Pixiv,
            work_id: "7",
        };
        assert!(store.is_received(&key).unwrap());
    }

    #[test]
    fn rate_limits_stop_and_keep_what_was_collected() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(dir.path()).unwrap();
        let w = work("7", WorkKind::Manga, 3);
        let mut calls = 0;
        let result = collect_by_hand(
            &store,
            SourceId::Pixiv,
            "lib",
            &w,
            &CollectSelection::All { again: false },
            &mut |url| {
                calls += 1;
                if calls == 2 {
                    Err(SourceError::RateLimited)
                } else {
                    Ok(url.as_bytes().to_vec())
                }
            },
            &Shelf::default(),
            &|| 5,
            &AtomicBool::new(false),
        );
        assert_eq!(result, Err(SourceError::RateLimited));
        assert_eq!(collected(&store, "7", 3), vec![0]);
    }

    #[test]
    fn simultaneous_missing_requests_recompute_after_the_first_cross_library_write() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(dir.path()).unwrap();
        let work = work("7", WorkKind::Manga, 3);
        let key = WorkKey {
            library_id: "first",
            source: SourceId::Pixiv,
            work_id: &work.id,
        };
        store.record_page(&key, 0, "page-0", 1).unwrap();
        store.record_page(&key, 2, "page-2", 1).unwrap();
        let (entered, blocked) = std::sync::mpsc::channel();
        let (release, released) = std::sync::mpsc::channel();
        let store = &store;
        let work = &work;
        std::thread::scope(|scope| {
            let first = scope.spawn(move || {
                collect_by_hand(
                    store,
                    SourceId::Pixiv,
                    "second",
                    work,
                    &CollectSelection::Missing,
                    &mut |url| {
                        assert!(url.ends_with("_p1.png"));
                        entered.send(()).unwrap();
                        released.recv().unwrap();
                        Ok(url.as_bytes().to_vec())
                    },
                    &Shelf::default(),
                    &|| 2,
                    &AtomicBool::new(false),
                )
                .unwrap()
            });
            blocked.recv().unwrap();
            let second = scope.spawn(|| {
                collect_by_hand(
                    store,
                    SourceId::Pixiv,
                    "third",
                    work,
                    &CollectSelection::Missing,
                    &mut |_| panic!("the page was collected while this caller waited"),
                    &Shelf::default(),
                    &|| 3,
                    &AtomicBool::new(false),
                )
                .unwrap()
            });
            release.send(()).unwrap();
            assert_eq!(first.join().unwrap().collected, 1);
            assert_eq!(second.join().unwrap().collected, 0);
        });
    }
}
