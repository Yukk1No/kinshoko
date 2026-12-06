//! 没有变化时不重新同步（#335）：同步不按安全模式过滤，开着安全模式的可写句柄与不过滤的只读句柄
//! 轮流、只改视角、多个资料库轮流时都只核对一次；词表或目录真的变了时照常重新同步。

use super::*;
use crate::Library;
use crate::library::{
    ContentRating, ImageEdit, ImportSource, SafeModeScope, TagEdit, TagNamespace, TagRef,
};
use image::{Rgba, RgbaImage};

fn import(library: &Library, dir: &std::path::Path, name: &str, pixel: u8) -> String {
    let path = dir.join(format!("{name}.png"));
    RgbaImage::from_pixel(4, 3, Rgba([pixel, 2, 3, 255]))
        .save(&path)
        .unwrap();
    library
        .import(ImportSource { paths: vec![path] })
        .wait()
        .items[0]
        .outcome
        .image_id()
        .unwrap()
        .to_owned()
}

fn tag(library: &Library, image: &str, name: &str) {
    library
        .edit_tags(
            &[image.into()],
            &[TagEdit::Add {
                tag: TagRef::Named {
                    namespace: TagNamespace::General,
                    name: name.into(),
                    lang: "en".into(),
                },
            }],
        )
        .unwrap();
}

/// 一张公开的图带 `public`，一张 R18 的图只带 `sealed`；句柄开着安全模式。
fn library_with_sealed_tag(dir: &std::path::Path, name: &str) -> Library {
    let library = Library::create(&dir.join(name), name).unwrap();
    let public = import(&library, dir, &format!("{name}-public"), 1);
    let adult = import(&library, dir, &format!("{name}-adult"), 2);
    tag(&library, &public, "public");
    tag(&library, &adult, "sealed");
    library
        .edit(
            &[adult],
            &[ImageEdit::SetRating {
                rating: ContentRating::Explicit,
            }],
        )
        .unwrap();
    library.set_safe_mode(true);
    library
}

/// 图片墙那样的只读句柄：不过滤（见 `ImageGate`）。
fn unfiltered_reader(library: &Library) -> Library {
    let reader = Library::open_read_only(&library.info().root, &library.info().id).unwrap();
    reader.set_safe_mode(false);
    reader
}

fn mapped(inspection: &CatalogInspection, library: &Library) -> usize {
    inspection
        .mappings
        .iter()
        .filter(|m| m.library_id == library.info().id)
        .count()
}

#[test]
fn both_views_share_one_synchronization() {
    let dir = tempfile::tempdir().unwrap();
    let writable = library_with_sealed_tag(dir.path(), "a");
    assert_eq!(writable.vocabulary().unwrap().tags.len(), 1);
    let reader = unfiltered_reader(&writable);
    let mut catalog = TagCatalog::open(&dir.path().join("app")).unwrap();

    // 启动时的次序：装配（开着安全模式）、图片墙快照（不过滤）、查找（开着安全模式）。
    let first = catalog.synchronize(&writable).unwrap();
    assert_eq!(mapped(&first, &writable), 2);
    for library in [&reader, &writable, &reader, &writable] {
        assert_eq!(catalog.synchronize(library).unwrap(), first);
    }
    assert_eq!(catalog.full_synchronizations, 1);
}

#[test]
fn changing_only_the_view_does_not_resynchronize() {
    let dir = tempfile::tempdir().unwrap();
    let writable = library_with_sealed_tag(dir.path(), "a");
    let reader = unfiltered_reader(&writable);
    let mut catalog = TagCatalog::open(&dir.path().join("app")).unwrap();
    let first = catalog.synchronize(&reader).unwrap();

    // 只读句柄换视角不写数据库，词表修订号不动。
    reader.set_safe_mode(true);
    reader.set_safe_mode_scope(SafeModeScope::Explicit).unwrap();
    writable.set_safe_mode(false);
    assert_eq!(catalog.synchronize(&reader).unwrap(), first);
    assert_eq!(catalog.synchronize(&writable).unwrap(), first);
    assert_eq!(catalog.full_synchronizations, 1);

    // 可写句柄换范围会改变词表计数，但目录定义没有变动。
    writable
        .set_safe_mode_scope(SafeModeScope::Explicit)
        .unwrap();
    assert_eq!(catalog.synchronize(&writable).unwrap().tags, first.tags);
    assert_eq!(catalog.full_synchronizations, 1);
}

#[test]
fn vocabulary_change_resynchronizes() {
    let dir = tempfile::tempdir().unwrap();
    let writable = library_with_sealed_tag(dir.path(), "a");
    let reader = unfiltered_reader(&writable);
    let mut catalog = TagCatalog::open(&dir.path().join("app")).unwrap();
    catalog.synchronize(&reader).unwrap();

    let image = import(&writable, dir.path(), "later", 3);
    tag(&writable, &image, "later");
    // 另一个句柄读到同一个词表修订号，看到同一次变化。
    let after = catalog.synchronize(&reader).unwrap();
    assert_eq!(mapped(&after, &writable), 3);
    assert_eq!(catalog.synchronize(&writable).unwrap(), after);
    assert_eq!(catalog.full_synchronizations, 2);
}

#[test]
fn rating_and_membership_change_counts_without_remapping_existing_tags() {
    let dir = tempfile::tempdir().unwrap();
    let lib = Library::create(&dir.path().join("lib"), "A").unwrap();
    let id = import(&lib, dir.path(), "tile", 4);
    tag(&lib, &id, "tile");
    let mut catalog = TagCatalog::open(&dir.path().join("app")).unwrap();
    let first = catalog.synchronize(&lib).unwrap();
    let local = &first.mappings[0].local_tag_id;
    lib.edit(
        std::slice::from_ref(&id),
        &[ImageEdit::SetRating {
            rating: ContentRating::Explicit,
        }],
    )
    .unwrap();
    lib.set_safe_mode(true);
    assert!(lib.vocabulary().unwrap().tags.is_empty());
    lib.set_safe_mode(false);
    assert_eq!(catalog.search_vocabulary(&lib).unwrap().tags[0].count, 1);
    let db = rusqlite::Connection::open(lib.info().root.join("library.sqlite")).unwrap();
    db.execute(
        "DELETE FROM tag_decision WHERE image_id=?1 AND tag_id=?2",
        params![id, local],
    )
    .unwrap();
    assert_eq!(catalog.search_vocabulary(&lib).unwrap().tags[0].count, 0);
    assert_eq!(catalog.synchronize(&lib).unwrap(), first);
    assert_eq!(catalog.full_synchronizations, 1);
}

#[test]
fn catalog_change_resynchronizes() {
    let dir = tempfile::tempdir().unwrap();
    let library = library_with_sealed_tag(dir.path(), "a");
    let mut catalog = TagCatalog::open(&dir.path().join("app")).unwrap();
    let first = catalog.synchronize(&library).unwrap();
    let local = first.mappings[0].local_tag_id.clone();

    let corrected = catalog
        .correct(&library, &local, CatalogCorrection::Separate)
        .unwrap();
    assert!(corrected.revision > first.revision);
    assert_eq!(catalog.synchronize(&library).unwrap(), corrected);
    assert_eq!(catalog.full_synchronizations, 2);
    catalog.synchronize(&library).unwrap();
    assert_eq!(catalog.full_synchronizations, 2);
}

#[test]
fn libraries_in_turn_synchronize_once_each() {
    let dir = tempfile::tempdir().unwrap();
    let a = library_with_sealed_tag(dir.path(), "a");
    let b = library_with_sealed_tag(dir.path(), "b");
    let mut catalog = TagCatalog::open(&dir.path().join("app")).unwrap();
    catalog.synchronize(&a).unwrap();
    // b 的首次同步让目录修订号前进，a 的记录随之过期：再核对一次 a，之后都不变。
    catalog.synchronize(&b).unwrap();
    catalog.synchronize(&a).unwrap();
    for library in [&b, &a, &b] {
        catalog.synchronize(library).unwrap();
    }
    assert_eq!(catalog.full_synchronizations, 3);
}

#[test]
fn reopening_the_catalog_does_not_resynchronize() {
    let dir = tempfile::tempdir().unwrap();
    let library = library_with_sealed_tag(dir.path(), "a");
    let first = TagCatalog::open(&dir.path().join("app"))
        .unwrap()
        .synchronize(&library)
        .unwrap();

    // 重启应用：新打开的目录从数据库里读回上次同步（#337）。
    let mut reopened = TagCatalog::open(&dir.path().join("app")).unwrap();
    assert_eq!(reopened.synchronize(&library).unwrap(), first);
    assert_eq!(reopened.full_synchronizations, 0);

    // 重启前词表变了：照常重新同步。
    let image = import(&library, dir.path(), "later", 3);
    tag(&library, &image, "later");
    let mut reopened = TagCatalog::open(&dir.path().join("app")).unwrap();
    assert_eq!(
        mapped(&reopened.synchronize(&library).unwrap(), &library),
        3
    );
    assert_eq!(reopened.full_synchronizations, 1);
}

#[test]
fn a_record_from_another_program_version_resynchronizes() {
    let dir = tempfile::tempdir().unwrap();
    let library = library_with_sealed_tag(dir.path(), "a");
    let mut catalog = TagCatalog::open(&dir.path().join("app")).unwrap();
    catalog.synchronize(&library).unwrap();
    catalog
        .conn
        .execute(
            "UPDATE catalog_library_synchronized SET program='0.0.0'",
            [],
        )
        .unwrap();

    // 升级后同步规则可能变了：旧版本写下的记录不算数。
    let mut reopened = TagCatalog::open(&dir.path().join("app")).unwrap();
    reopened.synchronize(&library).unwrap();
    assert_eq!(reopened.full_synchronizations, 1);
    let mut reopened = TagCatalog::open(&dir.path().join("app")).unwrap();
    reopened.synchronize(&library).unwrap();
    assert_eq!(reopened.full_synchronizations, 0);
}

/// 读出的目录留在内存里（#147 S25）：本连接、别的连接写过都要重读，只换视角时不拿上一个视角的结果；
/// 什么都没改的重新核对不作废它。
#[test]
fn the_cached_catalog_follows_every_write() {
    let dir = tempfile::tempdir().unwrap();
    let a = library_with_sealed_tag(dir.path(), "a");
    let b = library_with_sealed_tag(dir.path(), "b");
    let mut catalog = TagCatalog::open(&dir.path().join("app")).unwrap();
    catalog.search_vocabulary(&a).unwrap();
    catalog.search_vocabulary(&b).unwrap();
    // b 的首次同步让 a 的记录过期：再核对一次 a，什么都没改，读出的目录仍是同一份。
    let before = catalog.shared_inspection().unwrap();
    catalog.search_vocabulary(&a).unwrap();
    assert_eq!(catalog.full_synchronizations, 3);
    assert!(std::sync::Arc::ptr_eq(
        &before,
        &catalog.shared_inspection().unwrap()
    ));

    let public = a.vocabulary().unwrap().tags[0].id.clone();
    let catalog_id = before
        .mappings
        .iter()
        .find(|m| m.library_id == a.info().id && m.local_tag_id == public)
        .unwrap()
        .catalog_id
        .clone();
    let has = |catalog: &mut TagCatalog, name: &str| {
        let vocabulary = catalog.search_vocabulary(&a).unwrap();
        assert_eq!(
            vocabulary,
            catalog
                .inspect()
                .unwrap()
                .search_vocabulary(&a.info().id, &a.vocabulary().unwrap())
        );
        vocabulary.tags[0].aliases.iter().any(|x| x.name == name)
    };
    assert!(!has(&mut catalog, "mine"));
    let mine = TagAlias {
        name: "mine".into(),
        lang: None,
    };
    catalog.add_alias(&catalog_id, &mine).unwrap();
    assert!(has(&mut catalog, "mine"));

    // 另一个连接（另一个程序实例）改了定义，目录修订号不动。
    let other =
        rusqlite::Connection::open(dir.path().join("app").join("tag-catalog.sqlite")).unwrap();
    let text: String = other
        .query_row(
            "SELECT definition FROM catalog_tag WHERE id=?1",
            [&catalog_id],
            |row| row.get(0),
        )
        .unwrap();
    let mut tag: CatalogTag = serde_json::from_str(&text).unwrap();
    tag.aliases.push(TagAlias {
        name: "outside".into(),
        lang: None,
    });
    other
        .execute(
            "UPDATE catalog_tag SET definition=?2 WHERE id=?1",
            params![catalog_id, serde_json::to_string(&tag).unwrap()],
        )
        .unwrap();
    assert!(has(&mut catalog, "outside"));
    let revision = catalog.inspect().unwrap().revision;
    other
        .execute("UPDATE catalog_revision SET value=value+100", [])
        .unwrap();
    assert_eq!(catalog.inspect().unwrap().revision, revision + 100);

    // 只换视角：资料库给的是另一份词表快照。
    a.set_safe_mode(false);
    assert_eq!(catalog.search_vocabulary(&a).unwrap().tags.len(), 2);
    a.set_safe_mode(true);
    assert_eq!(catalog.search_vocabulary(&a).unwrap().tags.len(), 1);
}
