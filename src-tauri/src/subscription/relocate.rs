//! 改了收进的图库以后，把订阅留在旧库的图移过去（#461）。规则在
//! `kinshoko_core::subscription::relocate`。
//!
//! 锁的次序是先图库、后参考组（永久删除的预览就是这样拿的），所以这里不能拿着参考组的锁再开图库：
//! 先在参考组的锁里一次读好哪些旧图用在参考组里，放开锁，再去开图库移图。

use std::collections::{BTreeMap, HashSet};

use crate::blocking::command;
use crate::command_error::CommandError;
use kinshoko_core::library::{self, Library, SaveDestination};
use kinshoko_core::reference_groups::{GroupError, GroupUsage, ReferenceGroupUsage};
use kinshoko_core::subscription::relocate::{self, MoveReport, OldImages};
use kinshoko_core::subscription::{MovedWork, OldPage};
use tauri::AppHandle;

use super::{publish, require};

struct Opened(AppHandle);

impl relocate::Libraries for Opened {
    type Error = CommandError;
    fn with(
        &self,
        library_id: &str,
        f: &mut dyn FnMut(&Library) -> Result<(), library::Error>,
    ) -> Result<(), CommandError> {
        let destination = SaveDestination {
            library_id: library_id.to_owned(),
            folder_id: None,
        };
        crate::library::with_destination(&self.0, &destination, |library| Ok(f(library)?))
    }
}

/// 参考组用到的旧图（资料库，参考图），在参考组的锁里读好。
struct UsedInGroups(HashSet<(String, String)>);

impl ReferenceGroupUsage for UsedInGroups {
    fn groups_using(
        &self,
        library_id: &str,
        image_ids: &[String],
    ) -> Result<Vec<GroupUsage>, GroupError> {
        let used: Vec<String> = image_ids
            .iter()
            .filter(|id| self.0.contains(&(library_id.to_owned(), (*id).clone())))
            .cloned()
            .collect();
        Ok(if used.is_empty() {
            Vec::new()
        } else {
            vec![GroupUsage {
                group_id: String::new(),
                name: String::new(),
                image_ids: used,
            }]
        })
    }
}

fn used_in_groups<'a>(
    app: &AppHandle,
    pages: impl IntoIterator<Item = &'a OldPage>,
) -> Result<UsedInGroups, CommandError> {
    let mut by_library: BTreeMap<String, Vec<String>> = BTreeMap::new();
    for page in pages {
        by_library
            .entry(page.library_id.clone())
            .or_default()
            .push(page.image_id.clone());
    }
    crate::desktop::with_groups(app, |groups| {
        let mut used = HashSet::new();
        for (library_id, image_ids) in &by_library {
            for usage in groups.groups_using(library_id, image_ids)? {
                for image_id in usage.image_ids {
                    used.insert((library_id.clone(), image_id));
                }
            }
        }
        Ok(UsedInGroups(used))
    })
    .unwrap_or_else(|| Err(crate::library::groups_not_ready()))
}

/// 这几条订阅留在旧库的图：每条订阅每个旧库能移几张、留下几张。
#[tauri::command]
pub async fn subscription_old_images(
    app: AppHandle,
    ids: Vec<String>,
) -> Result<Vec<OldImages>, CommandError> {
    let store = require(&app)?.store.clone();
    command(move || {
        let groups = store.old_pages_each(&ids)?;
        let used = used_in_groups(&app, groups.iter().flatten())?;
        Ok(relocate::old_images_for_pages(
            &Opened(app.clone()),
            &used,
            groups,
        ))
    })
    .await
}

/// 把这几条订阅留在旧库、没整理过的图移到它们现在收进的图库。
#[tauri::command]
pub async fn subscription_move_old(
    app: AppHandle,
    ids: Vec<String>,
) -> Result<MoveReport, CommandError> {
    let store = require(&app)?.store.clone();
    let worker = app.clone();
    command(move || {
        let used = used_in_groups(&worker, &store.old_pages(&ids)?)?;
        let report = relocate::move_old(&store, &Opened(worker.clone()), &used, &ids)?;
        publish(&worker);
        Ok(report)
    })
    .await
}

/// 撤销 [`subscription_move_old`]。
#[tauri::command]
pub async fn subscription_undo_move(
    app: AppHandle,
    works: Vec<MovedWork>,
) -> Result<(), CommandError> {
    let store = require(&app)?.store.clone();
    let worker = app.clone();
    command(move || {
        relocate::undo_move(&store, &Opened(worker.clone()), &works)?;
        publish(&worker);
        Ok(())
    })
    .await
}
