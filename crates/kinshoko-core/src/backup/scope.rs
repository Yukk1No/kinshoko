//! 备份范围（#8 的 Q43）：默认本设备登记的全部资料库与参考组；按库缩小时一次算清关联参考组、
//! 完整外库与继续延伸的依赖，循环关联只走一遍。只看登记表与参考组引用了哪些库，不碰存储。

use std::collections::{BTreeSet, VecDeque};

use serde::{Deserialize, Serialize};
use ts_rs::TS;

use crate::RegisteredLibrary;
use crate::error_projection::StoredReason;
use crate::reference_groups::GroupSummary;

/// 画师选的备份范围。
#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize, TS)]
#[serde(tag = "kind", rename_all = "camelCase")]
#[ts(export)]
pub enum ScopeSelection {
    /// 本设备登记的全部资料库与全部参考组（默认）。
    #[default]
    All,
    /// 只备份这些资料库及引用它们的参考组。`include_linked` 为真时，参考组还引用的其他资料库
    /// 整库补选，并继续延伸；为假时不补选，列为未覆盖。
    #[serde(rename_all = "camelCase")]
    Libraries {
        ids: Vec<String>,
        include_linked: bool,
    },
}

/// 范围里的一个资料库或参考组。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct ScopeItem {
    pub id: String,
    pub name: String,
}

/// 范围是怎么算出来的，逐步说明。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(tag = "kind", rename_all = "camelCase")]
#[ts(export)]
pub enum ScopeStep {
    /// 参考组引用了范围里的资料库，一起带上。
    #[serde(rename_all = "camelCase")]
    LinkedGroup {
        library_id: String,
        group_id: String,
    },
    /// 带上的参考组还引用另一个资料库，整库补选。
    #[serde(rename_all = "camelCase")]
    AddedLibrary {
        group_id: String,
        library_id: String,
    },
}

/// 这次备份没覆盖的内容。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(tag = "kind", rename_all = "camelCase")]
#[ts(export)]
pub enum Uncovered {
    /// 参考组引用的资料库不在这次备份里。`library_name` 为 `None` 表示本设备没有登记这个库。
    #[serde(rename_all = "camelCase")]
    Library {
        group: ScopeItem,
        library_id: String,
        library_name: Option<String>,
    },
    /// 读不懂的参考组文件，无法备份。
    #[serde(rename_all = "camelCase")]
    UnreadableGroup {
        group: ScopeItem,
        /// 写进清单；旧版本写下的是中文句子。
        problem: StoredReason,
    },
}

/// 算好的备份范围。资料库按登记顺序，参考组按名称。
#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct BackupScope {
    pub libraries: Vec<ScopeItem>,
    pub groups: Vec<ScopeItem>,
    pub steps: Vec<ScopeStep>,
    pub uncovered: Vec<Uncovered>,
}

/// 按选择算出备份范围。
pub fn compute_scope(
    libraries: &[RegisteredLibrary],
    groups: &[GroupSummary],
    selection: &ScopeSelection,
) -> BackupScope {
    let registered = |id: &str| libraries.iter().find(|l| l.id == id);
    let item = |g: &GroupSummary| ScopeItem {
        id: g.id.clone(),
        name: g.name.clone(),
    };
    let mut readable: Vec<&GroupSummary> = Vec::new();
    let mut uncovered = Vec::new();
    for g in groups {
        match &g.problem {
            Some(problem) => uncovered.push(Uncovered::UnreadableGroup {
                group: item(g),
                problem: StoredReason::Code(problem.kind.clone()),
            }),
            None => readable.push(g),
        }
    }
    readable.sort_by(|a, b| a.name.cmp(&b.name).then(a.id.cmp(&b.id)));

    let mut chosen: BTreeSet<String> = BTreeSet::new();
    let mut taken: BTreeSet<String> = BTreeSet::new();
    let mut steps = Vec::new();
    match selection {
        ScopeSelection::All => {
            chosen.extend(libraries.iter().map(|l| l.id.clone()));
            taken.extend(readable.iter().map(|g| g.id.clone()));
        }
        ScopeSelection::Libraries {
            ids,
            include_linked,
        } => {
            let mut frontier: VecDeque<String> = VecDeque::new();
            for id in ids {
                if registered(id).is_some() && chosen.insert(id.clone()) {
                    frontier.push_back(id.clone());
                }
            }
            while let Some(lib) = frontier.pop_front() {
                for g in &readable {
                    if !g.library_ids.contains(&lib) || !taken.insert(g.id.clone()) {
                        continue;
                    }
                    steps.push(ScopeStep::LinkedGroup {
                        library_id: lib.clone(),
                        group_id: g.id.clone(),
                    });
                    if !include_linked {
                        continue;
                    }
                    for other in &g.library_ids {
                        if registered(other).is_some() && chosen.insert(other.clone()) {
                            steps.push(ScopeStep::AddedLibrary {
                                group_id: g.id.clone(),
                                library_id: other.clone(),
                            });
                            frontier.push_back(other.clone());
                        }
                    }
                }
            }
        }
    }

    for g in readable.iter().filter(|g| taken.contains(&g.id)) {
        for lib in &g.library_ids {
            if !chosen.contains(lib) {
                uncovered.push(Uncovered::Library {
                    group: item(g),
                    library_id: lib.clone(),
                    library_name: registered(lib).map(|l| l.name.clone()),
                });
            }
        }
    }

    BackupScope {
        libraries: libraries
            .iter()
            .filter(|l| chosen.contains(&l.id))
            .map(|l| ScopeItem {
                id: l.id.clone(),
                name: l.name.clone(),
            })
            .collect(),
        groups: readable
            .iter()
            .filter(|g| taken.contains(&g.id))
            .map(|g| item(g))
            .collect(),
        steps,
        uncovered,
    }
}

/// 同 [`compute_scope`]，但 `unusable` 里的资料库（本机打不开、画师也没勾）不因参考组关联被补选；
/// 引用它们的组照常备份，它们带着名字记在未覆盖里。
pub fn compute_scope_without(
    libraries: &[RegisteredLibrary],
    groups: &[GroupSummary],
    selection: &ScopeSelection,
    unusable: &BTreeSet<String>,
) -> BackupScope {
    let usable: Vec<RegisteredLibrary> = libraries
        .iter()
        .filter(|l| !unusable.contains(&l.id))
        .cloned()
        .collect();
    let mut scope = compute_scope(&usable, groups, selection);
    for item in &mut scope.uncovered {
        if let Uncovered::Library {
            library_id,
            library_name: name @ None,
            ..
        } = item
        {
            *name = libraries
                .iter()
                .find(|l| &l.id == library_id)
                .map(|l| l.name.clone());
        }
    }
    scope
}

#[cfg(test)]
mod backup_scope_tests {
    use super::*;
    use crate::error_projection::ErrorKind;
    use crate::reference_groups::GroupError;
    use serde_json::json;

    #[test]
    fn an_unusable_library_is_not_added_back_through_a_linked_group() {
        let lib = |id: &str, name: &str| RegisteredLibrary {
            id: id.into(),
            name: name.into(),
            root: id.into(),
        };
        let libraries = [lib("A", "能打开"), lib("B", "移动盘上的")];
        let groups = [GroupSummary {
            id: "g".into(),
            name: "跨库".into(),
            member_count: 2,
            library_ids: vec!["A".into(), "B".into()],
            created_at: 0,
            updated_at: 0,
            problem: None,
        }];
        let selection = ScopeSelection::Libraries {
            ids: vec!["A".into()],
            include_linked: true,
        };
        let scope = compute_scope_without(
            &libraries,
            &groups,
            &selection,
            &BTreeSet::from(["B".into()]),
        );
        let ids = |items: &[ScopeItem]| items.iter().map(|i| i.id.clone()).collect::<Vec<_>>();
        assert_eq!(ids(&scope.libraries), ["A"]);
        assert_eq!(ids(&scope.groups), ["g"]);
        assert_eq!(
            scope.uncovered,
            [Uncovered::Library {
                group: ScopeItem {
                    id: "g".into(),
                    name: "跨库".into(),
                },
                library_id: "B".into(),
                library_name: Some("移动盘上的".into()),
            }]
        );
    }

    #[test]
    fn backup_scope_stores_unreadable_group_codes_and_reads_legacy_text() {
        let groups = [GroupSummary {
            id: "g-bad".into(),
            name: "坏组".into(),
            member_count: 0,
            library_ids: Vec::new(),
            created_at: 0,
            updated_at: 0,
            problem: Some(crate::error_projection::Failure::project(
                GroupError::UnknownGroup,
            )),
        }];
        let scope = compute_scope(&[], &groups, &ScopeSelection::All);
        let [Uncovered::UnreadableGroup { group, problem }] = scope.uncovered.as_slice() else {
            panic!("unexpected uncovered: {:?}", scope.uncovered);
        };
        assert_eq!(group.id, "g-bad");
        assert_eq!(*problem, StoredReason::Code(ErrorKind::UnknownGroup));

        let saved = serde_json::to_value(&scope.uncovered[0]).unwrap();
        assert_eq!(
            saved["problem"],
            serde_json::to_value(ErrorKind::UnknownGroup).unwrap()
        );
        let reread: Uncovered = serde_json::from_value(saved).unwrap();
        assert_eq!(reread, scope.uncovered[0]);

        // 不上界面：旧版清单的兼容性固定样例
        let legacy_text = "参考组文件损坏";
        let legacy: Uncovered = serde_json::from_value(json!({
            "kind": "unreadableGroup",
            "group": { "id": "g-old", "name": "旧组" },
            "problem": legacy_text
        }))
        .unwrap();
        assert_eq!(
            legacy,
            Uncovered::UnreadableGroup {
                group: ScopeItem {
                    id: "g-old".into(),
                    name: "旧组".into(),
                },
                problem: StoredReason::Text(legacy_text.to_owned()),
            }
        );
    }
}
