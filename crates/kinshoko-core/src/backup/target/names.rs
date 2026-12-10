//! 恢复出的图库叫什么。对话框的预览与恢复用同一套规则，所以“将新建”写的名字就是建出来的名字；
//! 文件夹名与名称相同（文件名里不能用的字符换成 `_`，太长时截短）。

use std::collections::HashSet;
use std::path::Path;

use serde::{Deserialize, Serialize};
use ts_rs::TS;

use crate::written_names::{chosen_library_dir, restored_library_dir, restored_library_name};

/// 要起名的一个图库：`name` 是备份里的原名，`chosen` 是画师改的名字（没改为 `None`）。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct NameRequest {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub chosen: Option<String>,
}

/// 起好的名字。`taken` 为真：画师改的名字和已有图库或这次的其他图库重名，改好以前不能恢复。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct PlannedName {
    pub id: String,
    pub name: String,
    pub taken: bool,
    #[serde(skip)]
    #[ts(skip)]
    pub(crate) folder: String,
}

/// 给这次要恢复的图库依次起名。默认名“X（恢复）”与已有图库（`existing`，本机登记的图库名）、
/// `into` 里已有的文件夹或排在前面的图库重名时，依次试“X（恢复 2）”“X（恢复 3）”……；画师改的
/// 名字重名时照用，标为 `taken`。比较不分大小写（Windows 的文件夹名不分）；`into` 还没选时只看名字。
pub fn plan_restore_names(
    lang: &str,
    into: Option<&Path>,
    existing: &[String],
    requests: &[NameRequest],
) -> Vec<PlannedName> {
    let key = |s: &str| s.trim().to_lowercase();
    let mut names: HashSet<String> = existing.iter().map(|n| key(n)).collect();
    let mut folders: HashSet<String> = HashSet::new();
    let mut planned = Vec::with_capacity(requests.len());
    for request in requests {
        let free = |name: &str, folder: &str| {
            !names.contains(&key(name))
                && !folders.contains(&key(folder))
                // 判断不了时当作空着，真正建文件夹时还会再查一次。
                && into.is_none_or(|into| !into.join(folder).try_exists().unwrap_or(false))
        };
        let chosen = request
            .chosen
            .as_deref()
            .map(str::trim)
            .filter(|c| !c.is_empty());
        let (name, folder, taken) = match chosen {
            Some(name) => {
                let folder = library_dir_name(&chosen_library_dir(name));
                let taken = !free(name, &folder);
                (name.to_owned(), folder, taken)
            }
            None => std::iter::once(None)
                .chain((2..).map(Some))
                .find_map(|n| {
                    let name = restored_library_name(lang, &request.name, n);
                    let folder = library_dir_name(&restored_library_dir(lang, &request.name, n));
                    free(&name, &folder).then_some((name, folder, false))
                })
                .expect("序号总能找到没用过的"),
        };
        names.insert(key(&name));
        folders.insert(key(&folder));
        planned.push(PlannedName {
            id: request.id.clone(),
            name,
            taken,
            folder,
        });
    }
    planned
}

/// 名称写成文件夹名：文件名里不能用的字符换成 `_`，去掉首尾空格与结尾的点，Windows 保留的设备名加 `_`。
pub(super) fn library_dir_name(name: &str) -> String {
    let clean: String = name
        .chars()
        .map(|c| match c {
            '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*' => '_',
            c if c.is_control() => '_',
            c => c,
        })
        .collect();
    crate::written_names::escape_reserved_name(clean.trim().trim_end_matches('.'))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::interface_lang::{EN, ZH_CN};

    fn request(id: &str, name: &str, chosen: Option<&str>) -> NameRequest {
        NameRequest {
            id: id.into(),
            name: name.into(),
            chosen: chosen.map(Into::into),
        }
    }

    fn names(planned: &[PlannedName]) -> Vec<(&str, bool)> {
        planned.iter().map(|p| (p.name.as_str(), p.taken)).collect()
    }

    #[test]
    fn a_default_name_takes_the_next_number_inside_the_brackets() {
        let existing = ["练习稿（恢复）".to_string(), "练习稿（恢复 2）".to_string()];
        let planned = plan_restore_names(
            ZH_CN,
            None,
            &existing,
            &[request("a", "练习稿", None), request("b", "场景", None)],
        );
        assert_eq!(
            names(&planned),
            [("练习稿（恢复 3）", false), ("场景（恢复）", false)]
        );
        assert_eq!(planned[0].folder, "练习稿（恢复 3）");
        let en = plan_restore_names(
            EN,
            None,
            &["Main (restored)".into()],
            &[request("a", "Main", None)],
        );
        assert_eq!(names(&en), [("Main (restored 2)", false)]);
    }

    #[test]
    fn libraries_in_one_restore_do_not_share_a_name() {
        let planned = plan_restore_names(
            ZH_CN,
            None,
            &[],
            &[request("a", "练习稿", None), request("b", "练习稿", None)],
        );
        assert_eq!(
            names(&planned),
            [("练习稿（恢复）", false), ("练习稿（恢复 2）", false)]
        );
    }

    #[test]
    fn a_folder_already_in_the_location_counts_as_taken() {
        let into = tempfile::tempdir().unwrap();
        std::fs::create_dir(into.path().join("练习稿（恢复）")).unwrap();
        let planned = plan_restore_names(
            ZH_CN,
            Some(into.path()),
            &[],
            &[
                request("a", "练习稿", None),
                request("b", "x", Some("练习稿（恢复）")),
            ],
        );
        assert_eq!(
            names(&planned),
            [("练习稿（恢复 2）", false), ("练习稿（恢复）", true)]
        );
    }

    #[test]
    fn a_chosen_name_that_is_taken_is_kept_and_flagged() {
        let planned = plan_restore_names(
            ZH_CN,
            None,
            &["场景参考".into()],
            &[
                request("a", "主库", Some(" 场景参考 ")),
                request("b", "旧库", Some("新名")),
                request("c", "另一个", Some("新名")),
                request("d", "主库", Some("  ")),
            ],
        );
        assert_eq!(
            names(&planned),
            [
                ("场景参考", true),
                ("新名", false),
                ("新名", true),
                ("主库（恢复）", false)
            ]
        );
        // 不分大小写。
        let planned = plan_restore_names(
            ZH_CN,
            None,
            &["Sketch".into()],
            &[request("a", "x", Some("sketch"))],
        );
        assert!(planned[0].taken);
    }
}
