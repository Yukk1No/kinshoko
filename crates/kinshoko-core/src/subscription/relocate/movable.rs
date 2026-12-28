//! 哪些作品能移：每条订阅（或一起移的几条）留在旧库的页、旧库里能移的图，定下能移的作品。

use std::collections::{BTreeMap, HashMap, HashSet};

use crate::library::{Library, MovableImage, ReceivedPageRef};
use crate::reference_groups::ReferenceGroupUsage;
use crate::subscription::store::{OldPage, Store, StoreError};

use super::{ImageAt, Libraries};

pub(super) type WorkKey = (String, String, String, String); // 订阅、库、来源、作品

pub(super) struct Plan<T> {
    pub(super) pages: Vec<OldPage>,
    pub(super) images: HashMap<ImageAt, T>,
    pub(super) movable: HashSet<WorkKey>,
}

pub(super) fn key(p: &OldPage) -> WorkKey {
    (
        p.subscription_id.clone(),
        p.library_id.clone(),
        p.source.clone(),
        p.work_id.clone(),
    )
}

/// 一份计划：`ids` 全部一起算（一起移时用）。
pub(super) fn plan<E>(
    store: &Store,
    libraries: &dyn Libraries<Error = E>,
    usage: &dyn ReferenceGroupUsage,
    ids: &[String],
) -> Result<Plan<MovableImage>, StoreError> {
    let pages = store.old_pages(ids)?;
    let mut each = plan_groups(libraries, vec![pages], |library, wanted| {
        wanted
            .iter()
            .map(|&(id, refs)| library.movable_image(id, refs, usage).ok().flatten())
            .collect()
    });
    Ok(each.pop().expect("one plan per group"))
}

/// 每组页各算一份计划。去旧库看图能不能移按库归拢：每个旧库只打开一次，看完所有组在这个库的图。
pub(super) fn plans<E>(
    libraries: &dyn Libraries<Error = E>,
    usage: &dyn ReferenceGroupUsage,
    groups: Vec<Vec<OldPage>>,
) -> Vec<Plan<()>> {
    plan_groups(libraries, groups, |library, wanted| {
        library.movable_flags(wanted, usage)
    })
}

fn plan_groups<E, T>(
    libraries: &dyn Libraries<Error = E>,
    groups: Vec<Vec<OldPage>>,
    read: impl Fn(&Library, &[(&str, &[ReceivedPageRef])]) -> Vec<Option<T>>,
) -> Vec<Plan<T>> {
    let refs: Vec<BTreeMap<ImageAt, Vec<ReceivedPageRef>>> =
        groups.iter().map(Vec::as_slice).map(page_refs).collect();
    // 旧库 → （第几组，图，指着它的页）。
    let mut by_library: BTreeMap<&str, Vec<_>> = BTreeMap::new();
    for (group, refs) in refs.iter().enumerate() {
        for ((library_id, image_id), pages) in refs {
            by_library.entry(library_id.as_str()).or_default().push((
                group,
                image_id.as_str(),
                pages.as_slice(),
            ));
        }
    }
    let mut images: Vec<HashMap<ImageAt, T>> = groups.iter().map(|_| HashMap::new()).collect();
    for (library_id, wanted) in by_library {
        // 旧库没打开：这些图留在原处，下次再看。
        let _ = libraries.with(library_id, &mut |library| {
            let requests: Vec<_> = wanted.iter().map(|&(_, id, pages)| (id, pages)).collect();
            for (&(group, image_id, _), found) in wanted.iter().zip(read(library, &requests)) {
                // 看不了的那张留在原处，同库别的图照看。
                if let Some(found) = found {
                    images[group].insert((library_id.to_owned(), image_id.to_owned()), found);
                }
            }
            Ok(())
        });
    }
    groups
        .into_iter()
        .zip(images)
        .map(|(pages, images)| settle(pages, images))
        .collect()
}

/// 每个旧库的每张图被哪些页指着。
fn page_refs(pages: &[OldPage]) -> BTreeMap<ImageAt, Vec<ReceivedPageRef>> {
    let mut by_image: BTreeMap<ImageAt, Vec<ReceivedPageRef>> = BTreeMap::new();
    for p in pages {
        let refs = by_image
            .entry((p.library_id.clone(), p.image_id.clone()))
            .or_default();
        let r = ReceivedPageRef {
            source: p.source.clone(),
            work_id: p.work_id.clone(),
            page: p.page,
        };
        if !refs.contains(&r) {
            refs.push(r);
        }
    }
    by_image
}

/// 定下哪些作品能移：`images` 是旧库里能移的图。
pub(super) fn settle<T>(pages: Vec<OldPage>, images: HashMap<ImageAt, T>) -> Plan<T> {
    let mut movable: HashSet<WorkKey> = pages.iter().map(key).collect();
    // 几条订阅把同一个作品收进了不同的旧库、现在又收进同一个库：只移第一份，别的留下。
    let mut first: HashMap<(String, String, String), WorkKey> = HashMap::new();
    for p in &pages {
        let at = (
            p.target_library_id.clone(),
            p.source.clone(),
            p.work_id.clone(),
        );
        let k = key(p);
        if first.entry(at).or_insert_with(|| k.clone()) != &k {
            movable.remove(&k);
        }
    }
    loop {
        let stuck: HashSet<(String, String)> = pages
            .iter()
            .filter(|p| {
                p.blocked
                    || !movable.contains(&key(p))
                    || !images.contains_key(&(p.library_id.clone(), p.image_id.clone()))
            })
            .map(|p| (p.library_id.clone(), p.image_id.clone()))
            .collect();
        let before = movable.len();
        for p in &pages {
            if p.blocked || stuck.contains(&(p.library_id.clone(), p.image_id.clone())) {
                movable.remove(&key(p));
            }
        }
        if movable.len() == before {
            break;
        }
    }
    Plan {
        pages,
        images,
        movable,
    }
}
