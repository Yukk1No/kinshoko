//! 浏览分页游标（#77 S4）：游标核对资料库身份、查询与浏览视角，以及会影响结果集的修订号。
//! 结果集变了以后旧游标明确失效（`Error::CursorExpired`），调用方从第一页重读；
//! 结果集不变时连续分页完整、不重复。用临时目录里的真库，经 `Library` 的对外接口。

use kinshoko_core::Library;
use kinshoko_core::approx::BuiltinApproxTable;
use kinshoko_core::library::{
    BrowsePage, BrowseQuery, BrowseScope, ContentRating, Error, FactSource, ImageEdit, RatingFact,
    TagEdit, TagNamespace, TagRef,
};
use kinshoko_core::search::{ConditionInput, ConditionTree, Search, SearchInput, TermInput};

#[path = "support/library.rs"]
mod support_library;
use support_library::import_seeded;

const ZH: &str = "zh-CN";

fn rate(library: &Library, id: &str, rating: ContentRating) {
    library
        .replace_source_rating(
            &FactSource::model("test"),
            id,
            Some(RatingFact {
                rating,
                score: Some(0.9),
            }),
        )
        .unwrap();
}

fn tag(library: &Library, ids: &[&String], name: &str) {
    let ids: Vec<String> = ids.iter().map(|s| (*s).clone()).collect();
    library
        .edit_tags(
            &ids,
            &[TagEdit::Add {
                tag: TagRef::Named {
                    namespace: TagNamespace::General,
                    name: name.into(),
                    lang: ZH.into(),
                },
            }],
        )
        .unwrap();
}

fn query(scope: BrowseScope, conditions: ConditionTree, cursor: Option<String>) -> BrowseQuery {
    BrowseQuery {
        scope,
        conditions,
        cursor,
        limit: 1,
        thumbnail_px: 256,
    }
}

fn page(library: &Library, scope: BrowseScope, cursor: Option<String>) -> BrowsePage {
    library
        .browse(&query(scope, Default::default(), cursor))
        .unwrap()
}

fn ids(page: &BrowsePage) -> Vec<String> {
    page.cards.iter().map(|c| c.id.clone()).collect()
}

fn expired(result: Result<BrowsePage, Error>) -> bool {
    matches!(result, Err(Error::CursorExpired))
}

fn text(library: &Library, s: &str) -> ConditionTree {
    Search::new(
        &library.vocabulary().unwrap(),
        &BuiltinApproxTable::bundled(),
    )
    .resolve(
        &SearchInput {
            conditions: vec![ConditionInput {
                any: vec![TermInput::Text {
                    text: s.into(),
                    dismissed: Vec::new(),
                }],
                negate: false,
            }],
            exact: false,
        },
        ZH,
    )
}

/// 审查反例：安全模式下最新的图由露骨改为全年龄，旧游标若仍有效，这张新可见的图整次分页都看不到。
#[test]
fn browse_cursor_expires_when_visibility_revision_advances() {
    let dir = tempfile::tempdir().unwrap();
    let library = Library::create(&dir.path().join("lib"), "库").unwrap();
    library.set_safe_mode(false);
    let [one, two, three] =
        <[String; 3]>::try_from(import_seeded(&library, dir.path(), 0..3)).unwrap();
    rate(&library, &three, ContentRating::Explicit);
    library.set_safe_mode(true);

    let first = page(&library, BrowseScope::All, None);
    assert_eq!(ids(&first), std::slice::from_ref(&two));
    assert_eq!(first.total, 2);
    let cursor = first.next_cursor.clone().expect("还有下一页");
    let before = library.vocabulary_revision().unwrap();

    rate(&library, &three, ContentRating::General);
    assert!(library.vocabulary_revision().unwrap() > before);

    let stale = library.browse(&query(BrowseScope::All, Default::default(), Some(cursor)));
    assert!(expired(stale), "旧游标应失效");

    // 调用方从第一页重读，新可见的图在内。
    let mut seen = Vec::new();
    let mut cursor = None;
    loop {
        let p = page(&library, BrowseScope::All, cursor);
        assert_eq!(p.total, 3);
        seen.extend(ids(&p));
        cursor = p.next_cursor;
        if cursor.is_none() {
            break;
        }
    }
    assert_eq!(seen, [three, two, one]);
}

#[test]
fn stable_result_set_pages_through_completely_without_duplicates() {
    let dir = tempfile::tempdir().unwrap();
    let library = Library::create(&dir.path().join("lib"), "库").unwrap();
    library.set_safe_mode(false);
    let all = import_seeded(&library, dir.path(), 0..5);
    // 不改变结果集的写入（备注、无关打标、未跨过成人线的分级）不打断分页。
    let mut seen = Vec::new();
    let mut cursor = None;
    loop {
        let p = page(&library, BrowseScope::All, cursor);
        assert_eq!(p.total, 5);
        seen.extend(ids(&p));
        cursor = p.next_cursor;
        match seen.len() {
            1 => tag(&library, &[&all[0]], "无关"),
            2 => rate(&library, &all[1], ContentRating::Sensitive),
            _ => {}
        }
        if cursor.is_none() {
            break;
        }
    }
    let mut expected = all.clone();
    expected.reverse();
    assert_eq!(seen, expected);
}

#[test]
fn cursor_expires_when_safe_mode_switches() {
    let dir = tempfile::tempdir().unwrap();
    let library = Library::create(&dir.path().join("lib"), "库").unwrap();
    library.set_safe_mode(false);
    let all = import_seeded(&library, dir.path(), 0..3);
    rate(&library, &all[0], ContentRating::Explicit);

    let cursor = page(&library, BrowseScope::All, None).next_cursor.unwrap();
    library.set_safe_mode(true);
    let stale = library.browse(&query(BrowseScope::All, Default::default(), Some(cursor)));
    assert!(expired(stale), "安全模式切换后旧视角的游标应失效");
}

#[test]
fn cursor_only_continues_the_same_query_in_the_same_library() {
    let dir = tempfile::tempdir().unwrap();
    let library = Library::create(&dir.path().join("lib"), "库").unwrap();
    let other = Library::create(&dir.path().join("other"), "另一个库").unwrap();
    let all = import_seeded(&library, dir.path(), 0..3);
    import_seeded(&other, &dir.path().join("o"), 0..3);
    let folder = library.create_folder("参考", None).unwrap();
    library
        .edit(
            &all,
            &[ImageEdit::AddToFolder {
                folder_id: folder.clone(),
            }],
        )
        .unwrap();

    let cursor = page(&library, BrowseScope::All, None).next_cursor.unwrap();
    let elsewhere = other.browse(&query(
        BrowseScope::All,
        Default::default(),
        Some(cursor.clone()),
    ));
    assert!(expired(elsewhere), "另一个资料库不接受这个游标");
    let other_scope = library.browse(&query(
        BrowseScope::Folder { id: folder },
        Default::default(),
        Some(cursor.clone()),
    ));
    assert!(expired(other_scope), "另一个范围不接受这个游标");
    let other_conditions = library.browse(&query(
        BrowseScope::All,
        text(&library, "某某"),
        Some(cursor.clone()),
    ));
    assert!(expired(other_conditions), "另一组条件不接受这个游标");
    assert!(matches!(
        library.browse(&query(
            BrowseScope::All,
            Default::default(),
            Some("2".into())
        )),
        Err(Error::InvalidCursor)
    ));
    // 原查询仍能接着翻。
    assert_eq!(
        page(&library, BrowseScope::All, Some(cursor)).cards.len(),
        1
    );
}

/// 较新的图放进正在浏览的文件夹：它排在游标之前，旧游标接着翻会漏掉它。
#[test]
fn cursor_expires_when_an_image_joins_the_browsed_folder() {
    let dir = tempfile::tempdir().unwrap();
    let library = Library::create(&dir.path().join("lib"), "库").unwrap();
    let [one, two, three] =
        <[String; 3]>::try_from(import_seeded(&library, dir.path(), 0..3)).unwrap();
    let folder = library.create_folder("参考", None).unwrap();
    library
        .edit(
            &[one.clone(), two.clone()],
            &[ImageEdit::AddToFolder {
                folder_id: folder.clone(),
            }],
        )
        .unwrap();
    let scope = BrowseScope::Folder { id: folder.clone() };
    let first = page(&library, scope.clone(), None);
    assert_eq!(ids(&first), [two]);

    library
        .edit(&[three], &[ImageEdit::AddToFolder { folder_id: folder }])
        .unwrap();
    let stale = library.browse(&query(scope, Default::default(), first.next_cursor));
    assert!(expired(stale), "文件夹成员变化后旧游标应失效");
}

/// 查找条件下，备注变化让较新的图开始满足条件：旧游标失效。
#[test]
fn cursor_expires_when_a_note_change_alters_the_search_result() {
    let dir = tempfile::tempdir().unwrap();
    let library = Library::create(&dir.path().join("lib"), "库").unwrap();
    let [one, two, three] =
        <[String; 3]>::try_from(import_seeded(&library, dir.path(), 0..3)).unwrap();
    library
        .edit(
            &[one, two.clone()],
            &[ImageEdit::SetNote {
                text: "某某参考".into(),
            }],
        )
        .unwrap();
    let tree = text(&library, "某某");
    let first = library
        .browse(&query(BrowseScope::All, tree.clone(), None))
        .unwrap();
    assert_eq!(ids(&first), [two]);

    library
        .edit(
            &[three],
            &[ImageEdit::SetNote {
                text: "某某".into(),
            }],
        )
        .unwrap();
    let stale = library.browse(&query(BrowseScope::All, tree, first.next_cursor));
    assert!(expired(stale), "查找结果变化后旧游标应失效");
}

/// 会话里的两段式浏览（#364、#868）：两次取锁之间修订号变了得到游标过期，安全模式提交过得到
/// 视角失效；第一页过期时进可见性许可重试一次，后续页不重试。
mod two_lock_browse {
    use std::cell::Cell;
    use std::sync::Arc;

    use kinshoko_core::approx::BuiltinApproxTable;
    use kinshoko_core::error_projection::ErrorKind;
    use kinshoko_core::library::{Error, SafeMode, SafeModeScope, TagTranslations};
    use kinshoko_core::search::CatalogSearch;
    use kinshoko_core::session::WorkspaceLensError;
    use kinshoko_core::workspace::{
        ImageGate, PendingPage, WorkspacePage, WorkspaceQuery, WorkspaceScope,
    };
    use kinshoko_core::{Library, WorkspaceSession};

    use super::import_seeded;

    struct Fixture {
        _dir: tempfile::TempDir,
        session: WorkspaceSession,
    }

    impl Fixture {
        /// 安全模式开着，一个资料库里有三张图。
        fn new() -> Self {
            let dir = tempfile::tempdir().unwrap();
            let app = dir.path().join("app");
            let search = CatalogSearch::new(
                app.clone(),
                TagTranslations::default(),
                BuiltinApproxTable::bundled(),
            );
            let session =
                WorkspaceSession::new(app, SafeMode::new(true, SafeModeScope::Explicit), search);
            let root = dir.path().join("lib");
            let library: Arc<Library> = session
                .with_libraries(|device| device.create(&root, "库"))
                .unwrap();
            session.configure_library(&library);
            import_seeded(&library, dir.path(), 0..3);
            Self { _dir: dir, session }
        }

        /// 改统一标签目录：工作区修订号前进，不经发布门。
        fn change_revision(&self) {
            self.session
                .with_catalog(|catalog| catalog.create_group("新组", None))
                .unwrap();
        }

        /// 浏览一页；`between` 在两次取锁之间、读完占位图后调用，返回结果与它被调用的次数。
        fn browse(
            &self,
            cursor: Option<String>,
            mut between: impl FnMut(&Self, usize),
        ) -> (Result<WorkspacePage, WorkspaceLensError>, usize) {
            let calls = Cell::new(0);
            let page = self.session.browse(
                true,
                &query(cursor),
                |pending: &mut PendingPage, gate: &ImageGate| {
                    // 读占位图时不持登记表锁（更不持其后的锁）。
                    assert!(self.session.try_with_libraries(|_| ()).is_some());
                    pending.fill_placeholders(gate);
                    calls.set(calls.get() + 1);
                    between(self, calls.get());
                },
            );
            (page, calls.get())
        }
    }

    fn query(cursor: Option<String>) -> WorkspaceQuery {
        WorkspaceQuery {
            scope: WorkspaceScope::All,
            conditions: Default::default(),
            cursor,
            limit: 1,
            known_placeholders: Vec::new(),
            stack_sets: false,
        }
    }

    fn ids(page: &WorkspacePage) -> Vec<&str> {
        page.cards.iter().map(|card| card.id.as_str()).collect()
    }

    /// 与界面收到的错误代码和运行日志里的原文一致。
    fn assert_cursor_expired(page: Result<WorkspacePage, WorkspaceLensError>) {
        let error = page.unwrap_err();
        assert!(
            matches!(error, WorkspaceLensError::CursorExpired),
            "{error:?}"
        );
        assert_eq!(error.to_string(), Error::CursorExpired.to_string());
        assert_eq!(ErrorKind::from(error), ErrorKind::CursorExpired);
    }

    #[test]
    fn an_unchanged_browse_matches_the_one_lock_browse() {
        let f = Fixture::new();
        let (page, calls) = f.browse(None, |_, _| {});
        let page = page.unwrap();
        assert_eq!(calls, 1);
        let whole = f
            .session
            .with_lens(true, kinshoko_core::session::Hold::Read, |w, d, c| {
                w.browse(d, c, &query(None), true)
            })
            .unwrap();
        assert_eq!(ids(&page), ids(&whole));
        assert_eq!(
            (page.total, &page.next_cursor, &page.status.revision),
            (whole.total, &whole.next_cursor, &whole.status.revision)
        );
    }

    #[test]
    fn a_first_page_that_expires_once_is_browsed_again_inside_the_permit() {
        let f = Fixture::new();
        let (page, calls) = f.browse(None, |f, call| {
            // 第一次在许可外：别的线程能进发布门；重试时持着许可，导入等不到发布。
            let gate = f.session.tagging_publication_gate();
            let (entered, waiting) = std::sync::mpsc::channel();
            std::thread::spawn(move || {
                let _publication = gate.lock();
                // 重试时测试已不再等，接收端可能先放下。
                let _ = entered.send(());
            });
            let wait = std::time::Duration::from_millis(if call == 1 { 5000 } else { 200 });
            assert_eq!(waiting.recv_timeout(wait).is_ok(), call == 1);
            if call == 1 {
                f.change_revision();
            }
        });
        assert_eq!(page.unwrap().cards.len(), 1);
        assert_eq!(calls, 2);
    }

    #[test]
    fn a_first_page_that_keeps_expiring_is_retried_only_once() {
        let f = Fixture::new();
        let (page, calls) = f.browse(None, |f, _| f.change_revision());
        assert_cursor_expired(page);
        assert_eq!(calls, 2);
    }

    #[test]
    fn a_later_page_that_expires_between_the_locks_is_not_retried() {
        let f = Fixture::new();
        let cursor = f.browse(None, |_, _| {}).0.unwrap().next_cursor;
        assert!(cursor.is_some());
        let (page, calls) = f.browse(cursor, |f, _| f.change_revision());
        assert_cursor_expired(page);
        assert_eq!(calls, 1);
    }

    #[test]
    fn an_old_cursor_expires_before_any_placeholder_is_read() {
        let f = Fixture::new();
        let cursor = f.browse(None, |_, _| {}).0.unwrap().next_cursor;
        f.change_revision();
        let (page, calls) = f.browse(cursor, |_, _| {});
        assert_cursor_expired(page);
        assert_eq!(calls, 0);
    }

    #[test]
    fn a_safe_mode_commit_between_the_locks_discards_the_page() {
        let f = Fixture::new();
        // 设成同一值也作废视角：第二次取锁时开关仍对得上，靠最后的代次复核发现。
        let (page, calls) = f.browse(None, |f, _| {
            f.session
                .visibility()
                .try_commit_safe_mode(|_| {}, |_| Ok::<_, ()>(()))
                .unwrap();
        });
        assert!(
            matches!(page, Err(WorkspaceLensError::LensStale(_))),
            "{page:?}"
        );
        assert_eq!(calls, 1);
    }
}
