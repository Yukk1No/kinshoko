//! 资料库写入效果表（#328 PR 1）：按现状固定每种写入提交后推送的事件序列，
//! 以及列表与词表修订号如何变化。后续统一写入入口时先靠这张表发现行为变化。

use std::path::{Path, PathBuf};

use kinshoko_core::Library;
use kinshoko_core::library::{
    ContentRating, Error, FactSource, ImageEdit, LibraryEvent, RatingFact, SourceTag, TagNamespace,
    TagRef, TaggingOutcome, TaggingResult,
};

#[path = "support/library.rs"]
mod support_library;
use support_library::{import_one, write_png};

const MODEL: &str = "effects-tagger";

struct Fixture {
    _dir: tempfile::TempDir,
    root: PathBuf,
    library: Library,
    id: String,
}

fn fixture() -> Fixture {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path().join("lib");
    let library = Library::create(&root, "库").unwrap();
    let image = write_png(&dir.path().join("in.png"), 4, 4, 1);
    let id = import_one(&library, &image);
    Fixture {
        _dir: dir,
        root,
        library,
        id,
    }
}

/// 列表与词表修订号。列表修订号没有单独的对外读口，这里直接读库文件；
/// 词表修订号同时也就是 `Library::vocabulary_revision()` 返回的值。
fn revisions(root: &Path) -> (i64, i64) {
    let conn = rusqlite::Connection::open(root.join("library.sqlite")).unwrap();
    conn.query_row(
        "SELECT (SELECT value FROM list_revision), (SELECT value FROM vocabulary_revision)",
        [],
        |row| Ok((row.get(0)?, row.get(1)?)),
    )
    .unwrap()
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum EventShape {
    List,
    Images,
    Vocabulary,
}

use EventShape::{Images, List, Vocabulary};

/// 把收到的事件折成种类序列，同时核对库 id、图片 id 与词表事件携带的新修订号。
fn shapes(
    events: &[LibraryEvent],
    library_id: &str,
    image_id: &str,
    vocabulary_revision: i64,
) -> Vec<EventShape> {
    events
        .iter()
        .map(|event| match event {
            LibraryEvent::ListStale { library_id: id } => {
                assert_eq!(id, library_id);
                List
            }
            LibraryEvent::ImagesChanged {
                library_id: id,
                image_ids,
            } => {
                assert_eq!(id, library_id);
                assert_eq!(image_ids.len(), 1);
                assert_eq!(image_ids[0], image_id);
                Images
            }
            LibraryEvent::VocabularyChanged {
                library_id: id,
                revision,
            } => {
                assert_eq!(id, library_id);
                assert_eq!(*revision, vocabulary_revision);
                Vocabulary
            }
            other => panic!("这个测试只写参考图，不应收到其他事件：{other:?}"),
        })
        .collect()
}

#[derive(Debug, Clone, Copy)]
enum WriteKind {
    EditNote,
    EditFolder,
    EditDelete,
    EditRestore,
    EditRatingWithinScope,
    EditRatingCrossingScope,
    EditRetryTagging,
    SourceRatingWithinScope,
    SourceRatingCrossingScope,
    TaggingWithinScope,
    TaggingCrossingScope,
}

struct WriteCase {
    kind: WriteKind,
    events: &'static [EventShape],
    list_delta: i64,
    vocabulary_delta: i64,
}

const LIST_IMAGES: &[EventShape] = &[List, Images];
const LIST_IMAGES_VOCABULARY: &[EventShape] = &[List, Images, Vocabulary];
const DUPLICATE_LIST_IMAGES_VOCABULARY: &[EventShape] = &[List, List, Images, Vocabulary];
const IMAGES_ONLY: &[EventShape] = &[Images];
const IMAGES_VOCABULARY: &[EventShape] = &[Images, Vocabulary];
const IMAGES_VOCABULARY_LIST: &[EventShape] = &[Images, Vocabulary, List];

/// 现状效果表。注意两行有意按当前行为固定，而不是按目标行为：
/// 人工分级跨范围时 `ListStale` 连续推两次；打标提交跨范围时 `ListStale` 排在最后。
const WRITE_EFFECTS: &[WriteCase] = &[
    WriteCase {
        kind: WriteKind::EditNote,
        events: LIST_IMAGES,
        list_delta: 1,
        vocabulary_delta: 0,
    },
    WriteCase {
        kind: WriteKind::EditFolder,
        events: LIST_IMAGES,
        list_delta: 1,
        vocabulary_delta: 0,
    },
    WriteCase {
        kind: WriteKind::EditDelete,
        events: LIST_IMAGES_VOCABULARY,
        list_delta: 1,
        vocabulary_delta: 1,
    },
    WriteCase {
        kind: WriteKind::EditRestore,
        events: LIST_IMAGES_VOCABULARY,
        list_delta: 1,
        vocabulary_delta: 1,
    },
    WriteCase {
        kind: WriteKind::EditRatingWithinScope,
        events: LIST_IMAGES,
        list_delta: 1,
        vocabulary_delta: 0,
    },
    WriteCase {
        kind: WriteKind::EditRatingCrossingScope,
        events: DUPLICATE_LIST_IMAGES_VOCABULARY,
        list_delta: 1,
        vocabulary_delta: 1,
    },
    WriteCase {
        kind: WriteKind::EditRetryTagging,
        events: LIST_IMAGES,
        list_delta: 0,
        vocabulary_delta: 0,
    },
    WriteCase {
        kind: WriteKind::SourceRatingWithinScope,
        events: IMAGES_ONLY,
        list_delta: 0,
        vocabulary_delta: 0,
    },
    WriteCase {
        kind: WriteKind::SourceRatingCrossingScope,
        events: LIST_IMAGES_VOCABULARY,
        list_delta: 1,
        vocabulary_delta: 1,
    },
    WriteCase {
        kind: WriteKind::TaggingWithinScope,
        events: IMAGES_VOCABULARY,
        list_delta: 0,
        vocabulary_delta: 1,
    },
    WriteCase {
        kind: WriteKind::TaggingCrossingScope,
        events: IMAGES_VOCABULARY_LIST,
        list_delta: 1,
        vocabulary_delta: 1,
    },
];

fn source() -> FactSource {
    FactSource::model(MODEL)
}

fn rating_fact(rating: ContentRating) -> RatingFact {
    RatingFact {
        rating,
        score: Some(0.8),
    }
}

fn tagging_result(rating: ContentRating) -> TaggingResult {
    TaggingResult {
        tags: vec![SourceTag {
            tag: TagRef::External {
                namespace: TagNamespace::General,
                name: "blue_eyes".into(),
            },
            score: Some(0.9),
        }],
        rating: Some(rating_fact(rating)),
    }
}

fn prepare(f: &Fixture, kind: WriteKind) -> Option<String> {
    match kind {
        WriteKind::EditFolder => Some(f.library.create_folder("参考", None).unwrap()),
        WriteKind::EditRestore => {
            f.library
                .edit(std::slice::from_ref(&f.id), &[ImageEdit::Delete])
                .unwrap();
            None
        }
        WriteKind::EditRetryTagging => {
            f.library
                .finish_tagging(
                    &source(),
                    &f.id,
                    TaggingOutcome::BadImage("无法解码".into()),
                )
                .unwrap();
            None
        }
        _ => None,
    }
}

fn perform(f: &Fixture, kind: WriteKind, folder: Option<String>) {
    let ids = std::slice::from_ref(&f.id);
    match kind {
        WriteKind::EditNote => {
            f.library
                .edit(
                    ids,
                    &[ImageEdit::SetNote {
                        text: "看手部结构".into(),
                    }],
                )
                .unwrap();
        }
        WriteKind::EditFolder => {
            f.library
                .edit(
                    ids,
                    &[ImageEdit::AddToFolder {
                        folder_id: folder.unwrap(),
                    }],
                )
                .unwrap();
        }
        WriteKind::EditDelete => {
            f.library.edit(ids, &[ImageEdit::Delete]).unwrap();
        }
        WriteKind::EditRestore => {
            f.library.edit(ids, &[ImageEdit::Restore]).unwrap();
        }
        WriteKind::EditRatingWithinScope => {
            f.library
                .edit(
                    ids,
                    &[ImageEdit::SetRating {
                        rating: ContentRating::General,
                    }],
                )
                .unwrap();
        }
        WriteKind::EditRatingCrossingScope => {
            f.library
                .edit(
                    ids,
                    &[ImageEdit::SetRating {
                        rating: ContentRating::Explicit,
                    }],
                )
                .unwrap();
        }
        WriteKind::EditRetryTagging => {
            f.library.edit(ids, &[ImageEdit::RetryTagging]).unwrap();
        }
        WriteKind::SourceRatingWithinScope => {
            f.library
                .replace_source_rating(&source(), &f.id, Some(rating_fact(ContentRating::General)))
                .unwrap();
        }
        WriteKind::SourceRatingCrossingScope => {
            f.library
                .replace_source_rating(&source(), &f.id, Some(rating_fact(ContentRating::Explicit)))
                .unwrap();
        }
        WriteKind::TaggingWithinScope => {
            f.library
                .commit_tagging_result(&source(), &f.id, &tagging_result(ContentRating::General))
                .unwrap();
        }
        WriteKind::TaggingCrossingScope => {
            f.library
                .commit_tagging_result(&source(), &f.id, &tagging_result(ContentRating::Explicit))
                .unwrap();
        }
    }
}

#[test]
fn committed_writes_match_the_current_effects_table() {
    for case in WRITE_EFFECTS {
        let f = fixture();
        let folder = prepare(&f, case.kind);
        let before = revisions(&f.root);
        assert_eq!(
            before.1,
            f.library.vocabulary_revision().unwrap(),
            "{:?}：直读与对外读口的词表修订号一致",
            case.kind
        );
        let events = f.library.events();

        perform(&f, case.kind, folder);

        let after = revisions(&f.root);
        assert_eq!(
            after.0 - before.0,
            case.list_delta,
            "{:?}：列表修订号变化",
            case.kind
        );
        assert_eq!(
            after.1 - before.1,
            case.vocabulary_delta,
            "{:?}：词表修订号变化",
            case.kind
        );
        let received: Vec<_> = events.try_iter().collect();
        assert_eq!(
            shapes(&received, &f.library.info().id, &f.id, after.1),
            case.events,
            "{:?}：提交后的事件序列",
            case.kind
        );
    }
}

#[test]
fn a_failed_edit_publishes_no_events_and_leaves_revisions_unchanged() {
    let f = fixture();
    let before = revisions(&f.root);
    let events = f.library.events();

    assert!(matches!(
        f.library
            .edit(&[f.id.clone(), "不存在".to_owned()], &[ImageEdit::Delete]),
        Err(Error::UnknownImage)
    ));

    assert_eq!(revisions(&f.root), before);
    let received: Vec<_> = events.try_iter().collect();
    assert!(received.is_empty(), "回滚后收到事件：{received:?}");
}

const COMMIT_CHILD: &str = "library_effects::child_commits_tagging_until_fault";
const ROOT_ENV: &str = "KINSHOKO_TEST_EFFECTS_ROOT";
const ID_ENV: &str = "KINSHOKO_TEST_EFFECTS_ID";

#[test]
#[ignore = "由故障注入的父测试按真实持久库子进程执行"]
fn child_commits_tagging_until_fault() {
    let root = PathBuf::from(std::env::var_os(ROOT_ENV).unwrap());
    let id = std::env::var(ID_ENV).unwrap();
    let library = Library::open(&root).unwrap();
    let events = library.events();

    let committed =
        library.commit_tagging_result(&source(), &id, &tagging_result(ContentRating::Explicit));

    assert!(committed.is_err(), "注入的存储失败要报给调用方");
    let received: Vec<_> = events.try_iter().collect();
    assert!(received.is_empty(), "回滚后收到事件：{received:?}");
}

#[test]
fn failed_tagging_commits_publish_no_events_and_leave_revisions_unchanged() {
    for point in [
        "tagging_commit_after_tags",
        "tagging_commit_after_rating",
        "tagging_commit_after_state",
    ] {
        let f = fixture();
        let before = revisions(&f.root);
        let root = f.root.clone();
        let id = f.id.clone();
        drop(f.library);

        let status = std::process::Command::new(std::env::current_exe().unwrap())
            .args([COMMIT_CHILD, "--exact", "--ignored", "--nocapture"])
            .env(ROOT_ENV, &root)
            .env(ID_ENV, &id)
            .env("KINSHOKO_FAULT", point)
            .env("KINSHOKO_FAULT_ACTION", "error")
            .status()
            .unwrap();
        assert!(status.success(), "{point}：子进程没有确认回滚效果");

        assert_eq!(
            revisions(&root),
            before,
            "{point}：回滚后列表或词表修订号变了"
        );
    }
}
