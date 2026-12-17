//! 统一标签目录的默认名称按命名空间装载（ADR-0003 范围更新）：一般（含模型的元数据类别）、
//! 作品与角色都从内置翻译表取默认名称；外部名称相同、命名空间不同的条目互不套用。
//! 新版本打开旧目录时补上新增的默认名称，画师的名称偏好不受影响。

use std::collections::BTreeSet;

use kinshoko_core::Library;
use kinshoko_core::library::{
    FactSource, LocalizedName, SourceTag, TagNamespace, TagRef, TagTranslation, TagTranslations,
};
use kinshoko_core::tag_catalog::TagCatalog;

#[path = "support/library.rs"]
mod support_library;
use support_library::library_with_images;

const ZH: &str = "zh-CN";

fn entry(namespace: TagNamespace, external: &str, zh: &str) -> TagTranslation {
    TagTranslation {
        external: external.into(),
        namespace,
        names: [(ZH.to_owned(), zh.to_owned())].into(),
        aliases: vec![],
    }
}

fn model_tags(library: &Library, image_id: &str, tags: &[(TagNamespace, &str)]) {
    let tags: Vec<_> = tags
        .iter()
        .map(|(namespace, name)| SourceTag {
            tag: TagRef::External {
                namespace: *namespace,
                name: (*name).into(),
            },
            score: Some(0.9),
        })
        .collect();
    library
        .replace_source_tags(&FactSource::model("pixai-v1.0"), image_id, &tags)
        .unwrap();
}

/// 这张图在统一目录里的显示：（命名空间, 名称, 是否尚未翻译）。
fn shown(
    catalog: &mut TagCatalog,
    library: &Library,
    image_id: &str,
) -> BTreeSet<(TagNamespace, String, bool)> {
    catalog
        .image_tags(library, image_id, ZH)
        .unwrap()
        .image
        .tags
        .into_iter()
        .map(|t| (t.tag.namespace, t.tag.name, t.tag.untranslated))
        .collect()
}

fn set(rows: &[(TagNamespace, &str, bool)]) -> BTreeSet<(TagNamespace, String, bool)> {
    rows.iter()
        .map(|(n, s, u)| (*n, (*s).to_owned(), *u))
        .collect()
}

#[test]
fn opening_an_old_catalog_with_the_new_table_names_work_character_and_meta_tags_but_keeps_preferences()
 {
    use TagNamespace::{Character, General, Work};
    let dir = tempfile::tempdir().unwrap();
    let (library, ids) = library_with_images(dir.path(), 1);
    // 旧版本的表只有一般标签。
    let old = TagTranslations {
        entries: vec![entry(General, "blue_eyes", "蓝瞳")],
    };
    library.use_translations_for_new_tags(old.clone());
    let app = dir.path().join("app");
    let mut catalog = TagCatalog::open(&app).unwrap();
    catalog.install_name_defaults(old).unwrap();
    // 先登记再打标：之后进库的标签跟随统一目录的名称（本机现有资料库都是这样）。
    catalog.synchronize(&library).unwrap();
    model_tags(
        &library,
        &ids[0],
        &[
            (General, "blue_eyes"),
            (General, "highres"),
            (Work, "blue_archive"),
            (Character, "yoshimi_(blue_archive)"),
            (Character, "hatsune_miku"),
        ],
    );
    let snapshot = catalog.synchronize(&library).unwrap();
    assert_eq!(
        shown(&mut catalog, &library, &ids[0]),
        set(&[
            (General, "蓝瞳", false),
            (General, "highres", true),
            (Work, "blue archive", true),
            (Character, "yoshimi (blue archive)", true),
            (Character, "hatsune miku", true),
        ])
    );
    // 画师给初音起了自己的名字。
    let miku = snapshot
        .tags
        .iter()
        .find(|t| t.external.iter().any(|e| e.name == "hatsune_miku"))
        .unwrap()
        .id
        .clone();
    catalog
        .set_name_preference(
            &miku,
            &LocalizedName {
                lang: ZH.into(),
                name: "葱娘".into(),
            },
        )
        .unwrap();
    drop(catalog);

    // 新版本：表里有作品、角色与元数据，另有两条外部名称撞上别的命名空间的条目。
    let new = TagTranslations {
        entries: vec![
            entry(General, "blue_eyes", "蓝瞳"),
            entry(General, "highres", "高分辨率"),
            entry(Work, "blue_archive", "蔚蓝档案"),
            entry(Character, "yoshimi_(blue_archive)", "伊原木好美"),
            entry(Character, "hatsune_miku", "初音未来"),
            entry(Character, "highres", "不该出现的角色名"),
            entry(General, "blue_archive", "不该出现的一般名"),
        ],
    };
    let mut catalog = TagCatalog::open(&app).unwrap();
    catalog.install_name_defaults(new).unwrap();
    assert_eq!(
        shown(&mut catalog, &library, &ids[0]),
        set(&[
            (General, "蓝瞳", false),
            (General, "高分辨率", false),
            (Work, "蔚蓝档案", false),
            (Character, "伊原木好美", false),
            (Character, "葱娘", false),
        ])
    );
    let miku = catalog
        .inspect()
        .unwrap()
        .tags
        .into_iter()
        .find(|t| t.id == miku)
        .unwrap();
    assert_eq!(miku.default_names[0].name, "初音未来");
    assert_eq!(miku.name_preferences[0].name, "葱娘");
}

#[test]
fn a_library_only_takes_a_translation_from_the_same_namespace() {
    use TagNamespace::{Character, General};
    let dir = tempfile::tempdir().unwrap();
    let (library, ids) = library_with_images(dir.path(), 2);
    library.use_translations_for_new_tags(TagTranslations {
        entries: vec![entry(Character, "hatsune_miku", "初音未来")],
    });
    // 同一个外部名称以一般标签进库（比如别的来源这样标）：不拿角色的译名。
    model_tags(&library, &ids[0], &[(General, "hatsune_miku")]);
    let tags = library.image_tags(&ids[0], ZH).unwrap().tags;
    assert_eq!(tags[0].tag.name, "hatsune miku");
    assert!(tags[0].tag.untranslated);
}

#[test]
fn a_new_character_tag_gets_its_default_name_when_it_first_arrives() {
    use TagNamespace::Character;
    let dir = tempfile::tempdir().unwrap();
    let (library, ids) = library_with_images(dir.path(), 1);
    library.use_translations_for_new_tags(TagTranslations {
        entries: vec![entry(Character, "hatsune_miku", "初音未来")],
    });
    model_tags(&library, &ids[0], &[(Character, "hatsune_miku")]);
    let tags = library.image_tags(&ids[0], ZH).unwrap().tags;
    assert_eq!(tags[0].tag.name, "初音未来");
    assert!(!tags[0].tag.untranslated);
}
