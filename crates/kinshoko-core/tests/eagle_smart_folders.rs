//! Eagle 4.0 metadata enters through the existing Eagle import and the gated conversion.

#[path = "eagle_smart_folders/reimport.rs"]
mod reimport;

use kinshoko_core::library::{
    EagleSmartFolderRuleLoss as Loss, EagleSmartFolderRuleReason as Why, ImportSource, SmartFolder,
};
use kinshoko_core::search::TermInput;
use kinshoko_core::tag_catalog::TagCatalog;
use kinshoko_core::workspace::{Workspace, WorkspaceQuery, WorkspaceScope};
use kinshoko_core::{DeviceLibraries, Library};
use serde_json::{Value, json};
use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};

fn sample(root: &Path) -> PathBuf {
    let input =
        Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/eagle-4.0-smart-folders");
    let output = root.join("eagle.library");
    fs::create_dir_all(output.join("images")).unwrap();
    fs::copy(input.join("metadata.json"), output.join("metadata.json")).unwrap();
    for (index, entry) in fs::read_dir(input.join("images")).unwrap().enumerate() {
        let entry = entry.unwrap();
        let dir = output.join("images").join(entry.file_name());
        fs::create_dir(&dir).unwrap();
        let metadata = fs::read(entry.path().join("metadata.json")).unwrap();
        let mut item: Value = serde_json::from_slice(&metadata).unwrap();
        let name = item["name"].as_str().unwrap();
        let ext = item["ext"].as_str().unwrap();
        let original = dir.join(format!("{name}.{ext}"));
        image::RgbImage::from_pixel(5, 5, image::Rgb([(index * 30) as u8, 0, 0]))
            .save(&original)
            .unwrap();
        // The repository sample has metadata only. Eagle checks the byte size
        // of the original, so the temporary copy records the synthetic size.
        item["size"] = json!(fs::metadata(original).unwrap().len());
        fs::write(dir.join("metadata.json"), item.to_string()).unwrap();
    }
    output
}

fn import(library: &Library, root: &Path) {
    let outcome = library
        .import(ImportSource {
            paths: vec![root.to_owned()],
        })
        .wait();
    assert_eq!(outcome.items.len(), 8);
    assert!(
        outcome
            .items
            .iter()
            .all(|item| item.outcome.image_id().is_some()),
        "{outcome:?}"
    );
}

#[test]
fn an_existing_eagle_library_converts_only_when_enabled() {
    let dir = tempfile::tempdir().unwrap();
    let path = sample(dir.path());
    let mut device = DeviceLibraries::open(dir.path()).unwrap();
    let library = device
        .create(&dir.path().join("library"), "Fixture")
        .unwrap();
    import(&library, &path);
    let before = library.tag_definition_dependencies().unwrap().len();
    assert!(library.smart_folders().unwrap().is_empty());
    assert!(
        library
            .convert_eagle_smart_folders(false)
            .unwrap()
            .is_empty()
    );
    assert!(library.smart_folders().unwrap().is_empty());
    assert_eq!(library.tag_definition_dependencies().unwrap().len(), before);
    let reports = library.convert_eagle_smart_folders(true).unwrap();
    assert_eq!(reports.len(), 44);
    let folders = library.smart_folders().unwrap();
    assert_eq!(folders.len(), 44);
    assert_eq!(library.convert_eagle_smart_folders(true).unwrap(), reports);
    assert_eq!(library.smart_folders().unwrap(), folders);
}

const ALL: &[&str] = &[
    "blue-square",
    "child-only",
    "gray-wide",
    "green-portrait",
    "plain",
    "purple-tall",
    "red-landscape",
    "yellow-small",
];
const RECENT: &[&str] = &[
    "child-only",
    "gray-wide",
    "green-portrait",
    "plain",
    "purple-tall",
    "yellow-small",
];

#[test]
fn real_eagle_rules_and_reports_match_the_conversion_table() {
    use Why::*;
    let dir = tempfile::tempdir().unwrap();
    let mut device = DeviceLibraries::open(dir.path()).unwrap();
    let library = device
        .create(&dir.path().join("library"), "Fixture")
        .unwrap();
    import(&library, &sample(dir.path()));
    let reports = library.convert_eagle_smart_folders(true).unwrap();
    let folders: BTreeMap<_, _> = library
        .smart_folders()
        .unwrap()
        .into_iter()
        .map(|folder| (folder.name.clone(), folder))
        .collect();
    let known_names: BTreeMap<_, _> = library
        .eagle_sources()
        .unwrap()
        .into_iter()
        .flat_map(|source| source.bindings)
        .map(|binding| {
            let raw: Value = serde_json::from_str(&binding.raw_item_json).unwrap();
            (binding.image_id, raw["name"].as_str().unwrap().to_owned())
        })
        .collect();
    let mut workspace = Workspace::open(dir.path()).unwrap();
    let mut catalog = TagCatalog::open(dir.path()).unwrap();
    // “添加-最近” asserts the relative term below. Its live members depend on today's date.
    type Case = (
        &'static str,
        Option<&'static [&'static str]>,
        &'static [Why],
    );
    let cases: &[Case] = &[
        (
            "标签-任一",
            Some(&["blue-square", "purple-tall", "red-landscape"]),
            &[],
        ),
        ("标签-全部", Some(&["blue-square"]), &[]),
        ("标签-相等", Some(ALL), &[UnsupportedRule]),
        ("标签-都不含", Some(&ALL[..7]), &[]),
        ("标签-为空", Some(ALL), &[UnsupportedRule]),
        ("标签-有内容", Some(ALL), &[UnsupportedRule]),
        ("作者-某甲", Some(&["blue-square", "green-portrait"]), &[]),
        ("分级-R18", Some(&["yellow-small"]), &[]),
        (
            "文件夹-任一-角色",
            Some(&["blue-square", "child-only", "purple-tall"]),
            &[IncludesDescendants],
        ),
        (
            "文件夹-任一-女",
            Some(&["blue-square", "child-only"]),
            &[IncludesDescendants],
        ),
        (
            "文件夹-全部",
            Some(&["yellow-small"]),
            &[IncludesDescendants],
        ),
        ("文件夹-相等", Some(ALL), &[UnsupportedRule]),
        (
            "文件夹-都不含",
            Some(&[
                "blue-square",
                "child-only",
                "gray-wide",
                "plain",
                "purple-tall",
                "red-landscape",
            ]),
            &[IncludesDescendants],
        ),
        ("文件夹-为空", Some(ALL), &[UnsupportedRule]),
        ("文件夹-有内容", Some(ALL), &[UnsupportedRule]),
        ("文件夹名-包含", Some(ALL), &[UnsupportedRule]),
        ("网址-包含", Some(&["blue-square", "green-portrait"]), &[]),
        (
            "网址-开头",
            Some(&["blue-square", "green-portrait"]),
            &[SubstringInsteadOfPrefix],
        ),
        ("网址-其他方法", Some(ALL), &[UnsupportedRule; 6]),
        (
            "备注-包含",
            Some(&["blue-square", "yellow-small"]),
            &[SearchesOtherFields],
        ),
        ("名称-包含", Some(&["blue-square"]), &[SearchesOtherFields]),
        ("名称-正则", Some(ALL), &[UnsupportedRule]),
        (
            "添加-早于",
            Some(&["blue-square", "red-landscape"]),
            &[UsesCreationTime],
        ),
        ("添加-晚于", Some(RECENT), &[UsesCreationTime]),
        ("添加-之间", Some(RECENT), &[UsesCreationTime]),
        ("添加-当天", Some(RECENT), &[UsesCreationTime]),
        ("添加-最近", None, &[UsesCreationTime]),
        (
            "创建日期-早于",
            Some(&["blue-square", "red-landscape"]),
            &[],
        ),
        ("修改日期-晚于", Some(ALL), &[UnsupportedRule]),
        ("评分-五星", Some(ALL), &[UnsupportedRule]),
        ("评分-不是无", Some(ALL), &[UnsupportedRule]),
        ("评分-包含", Some(ALL), &[UnsupportedRule]),
        ("格式", Some(ALL), &[UnsupportedRule; 2]),
        ("尺寸", Some(ALL), &[UnsupportedRule; 3]),
        ("形状", Some(ALL), &[UnsupportedRule; 2]),
        ("颜色", Some(ALL), &[UnsupportedRule; 2]),
        (
            "取反组",
            Some(&[
                "child-only",
                "gray-wide",
                "plain",
                "purple-tall",
                "red-landscape",
                "yellow-small",
            ]),
            &[],
        ),
        (
            "组合-且或非",
            Some(&["blue-square"]),
            &[UnsupportedRule, UnsupportedRule, IncludesDescendants],
        ),
        ("默认规则未改", Some(&[]), &[]),
        ("蓝发作品", Some(&["blue-square", "purple-tall"]), &[]),
        (
            "蓝发-五星",
            Some(&["blue-square", "purple-tall"]),
            &[UnsupportedRule],
        ),
        ("蓝发-五星-pixiv", Some(&["blue-square"]), &[]),
        ("分组A", Some(ALL), &[]),
        ("分组A-作者某乙", Some(&["red-landscape"]), &[]),
    ];
    assert_eq!(reports.len(), cases.len());
    for &(name, members, reasons) in cases {
        let folder = &folders[name];
        assert!(folder.query.exact);
        let report = reports
            .iter()
            .find(|entry| entry.smart_folder_id == folder.id)
            .unwrap();
        assert_eq!(
            report
                .issues
                .iter()
                .map(|issue| issue.reason)
                .collect::<Vec<_>>(),
            reasons,
            "{name}"
        );
        for issue in &report.issues {
            let expected = if issue.reason == UnsupportedRule {
                Loss::Unsupported
            } else {
                Loss::ChangedScope
            };
            assert_eq!(issue.loss, expected, "{name}");
        }
        if let Some(expected) = members {
            let result = workspace
                .browse(
                    &device,
                    &mut catalog,
                    &WorkspaceQuery {
                        scope: WorkspaceScope::SmartFolder {
                            library_id: library.info().id,
                            id: folder.id.clone(),
                        },
                        conditions: Default::default(),
                        limit: 20,
                        cursor: None,
                        known_placeholders: vec![],
                        stack_sets: false,
                        ..Default::default()
                    },
                    false,
                )
                .unwrap();
            let mut names: Vec<_> = result
                .cards
                .iter()
                .map(|card| known_names[&card.image_id].as_str())
                .collect();
            names.sort_unstable();
            assert_eq!(names, expected, "{name}");
            println!("{name}\t{}\t{reasons:?}", names.join(","));
        }
    }
    for (child, parent) in [
        ("蓝发-五星", "蓝发作品"),
        ("蓝发-五星-pixiv", "蓝发-五星"),
        ("分组A-作者某乙", "分组A"),
    ] {
        assert_eq!(
            folders[child].parent_id.as_deref(),
            Some(folders[parent].id.as_str())
        );
    }
    for (name, (after, before, within_days)) in [
        ("添加-最近", (None, None, Some(7))),
        (
            "添加-当天",
            (Some(1797091200000), Some(1797177600000), None),
        ),
        (
            "添加-之间",
            (Some(1796054400000), Some(1798732800000), None),
        ),
        ("创建日期-早于", (None, Some(1609516800000), None)),
    ] {
        assert_eq!(
            folders[name].query.conditions[0].any,
            [TermInput::Collected {
                after,
                before,
                within_days
            }]
        );
    }
    let issues = |name| {
        &reports
            .iter()
            .find(|entry| entry.name == name)
            .unwrap()
            .issues
    };
    assert_eq!(issues("尺寸")[0].raw["value"], json!([500, 0]));
    assert_eq!(issues("尺寸")[2].raw["unit"], "kb");
    assert_eq!(issues("形状")[1].raw["width"], 16);
    assert_eq!(issues("形状")[1].raw["height"], 9);
    assert_eq!(issues("颜色")[1].raw["value"], "#0087EF");
    assert!(issues("添加-当天")[0].raw.get("import").is_none());
    assert!(issues("添加-当天")[0].raw.get("$$hashKey").is_none());
}

fn snapshot(library: &Library) -> BTreeMap<String, SmartFolder> {
    library
        .smart_folders()
        .unwrap()
        .into_iter()
        .map(|folder| (folder.name.clone(), folder))
        .collect()
}

#[test]
fn group_logic_and_unknown_rule_values_survive_older_or_extended_metadata() {
    let dir = tempfile::tempdir().unwrap();
    let path = sample(dir.path());
    let meta_path = path.join("metadata.json");
    let mut metadata: Value = serde_json::from_slice(&fs::read(&meta_path).unwrap()).unwrap();
    let rule = |property, method, value: Value| json!({"property": property, "method": method, "value": value});
    let folder = |id, join, flag, rules| json!({"id": id, "name": id, "conditions": [{"match": join, "boolean": flag, "rules": rules}]});
    let blue = rule("tags", "union", json!(["蓝发"]));
    let red = rule("tags", "union", json!(["红发"]));
    metadata["smartFolders"] = json!([
        folder(
            "and-inside-or",
            "OR",
            "TRUE",
            vec![
                rule("tags", "intersection", json!(["蓝发", "artist:某甲"])),
                red.clone()
            ]
        ),
        folder("negated-or", "OR", "FALSE", vec![blue.clone(), red.clone()]),
        folder("negated-and", "AND", "FALSE", vec![blue, red]),
        folder(
            "identity",
            "OR",
            "TRUE",
            vec![rule("tags", "identity", json!(["蓝发", "红发"]))]
        ),
        folder(
            "future-rules",
            "OR",
            "TRUE",
            vec![
                rule("comments", "contain", json!("example")),
                json!({"property": "duration", "method": ">=", "value": [30, 0], "unit": "seconds"}),
                rule("bpm", "between", json!([100, 180])),
                rule("tags", "regexp", json!("^blue")),
                rule("folders", "union", json!(["not-in-this-source"])),
            ]
        ),
    ]);
    fs::write(&meta_path, metadata.to_string()).unwrap();
    let mut device = DeviceLibraries::open(dir.path()).unwrap();
    let library = device
        .create(&dir.path().join("library"), "Fixture")
        .unwrap();
    import(&library, &path);
    let reports = library.convert_eagle_smart_folders(true).unwrap();
    let mut workspace = Workspace::open(dir.path()).unwrap();
    let mut catalog = TagCatalog::open(dir.path()).unwrap();
    let counts = workspace
        .smart_folder_counts(&device, &mut catalog, &library.info().id, false)
        .unwrap();
    for (name, expected, reasons) in [
        ("and-inside-or", 2, &[][..]),
        ("negated-or", 5, &[]),
        (
            "negated-and",
            8,
            &[Why::UnsupportedGroup, Why::UnsupportedGroup],
        ),
        ("identity", 5, &[]),
        (
            "future-rules",
            8,
            &[
                Why::UnsupportedRule,
                Why::UnsupportedRule,
                Why::UnsupportedRule,
                Why::UnsupportedRule,
                Why::MissingFolder,
            ],
        ),
    ] {
        let report = reports.iter().find(|item| item.name == name).unwrap();
        assert_eq!(
            counts
                .iter()
                .find(|count| count.id == report.smart_folder_id)
                .unwrap()
                .count,
            expected,
            "{name}"
        );
        assert_eq!(
            report
                .issues
                .iter()
                .map(|issue| issue.reason)
                .collect::<Vec<_>>(),
            reasons,
            "{name}"
        );
    }
    assert_eq!(
        reports
            .iter()
            .find(|item| item.name == "future-rules")
            .unwrap()
            .issues[1]
            .raw["unit"],
        "seconds"
    );
}
