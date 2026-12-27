use std::cell::RefCell;

use super::movable::settle;
use super::*;
use crate::reference_groups::{GroupError, GroupUsage};

fn page(subscription: &str, library: &str, work: &str, image: &str) -> OldPage {
    OldPage {
        subscription_id: subscription.into(),
        library_id: library.into(),
        target_library_id: "new".into(),
        source: "pixiv".into(),
        work_id: work.into(),
        page: 0,
        image_id: image.into(),
        blocked: false,
    }
}

/// 旧库里这些页的图都能移。
fn all_movable(pages: &[OldPage]) -> HashMap<ImageAt, MovableImage> {
    pages
        .iter()
        .map(|p| {
            let image = MovableImage {
                image_id: p.image_id.clone(),
                sha256: String::new(),
                pages: Vec::new(),
            };
            ((p.library_id.clone(), p.image_id.clone()), image)
        })
        .collect()
}

fn counts(groups: Vec<Vec<OldPage>>) -> Vec<OldImages> {
    let mut out = Vec::new();
    let mut indices = HashMap::new();
    for pages in groups {
        let images = all_movable(&pages);
        count_old(&settle(pages, images), &mut out, &mut indices);
    }
    out
}

#[test]
fn each_subscription_counts_on_its_own() {
    // 两条订阅把同一个作品收进了不同的旧库，现在都收进 new。
    let a = page("a", "old-a", "1", "x");
    let b = page("b", "old-b", "1", "y");
    let each = counts(vec![vec![a.clone()], vec![b.clone()]]);
    assert_eq!(
        each.iter()
            .map(|o| (o.subscription_id.as_str(), o.movable, o.kept))
            .collect::<Vec<_>>(),
        [("a", 1, 0), ("b", 1, 0)]
    );
    // 并成一份计划时只有第一份能移：old_images 因此按订阅分组算。
    let merged = counts(vec![vec![a, b]]);
    assert_eq!(
        merged
            .iter()
            .map(|o| (o.subscription_id.as_str(), o.movable, o.kept))
            .collect::<Vec<_>>(),
        [("a", 1, 0), ("b", 0, 1)]
    );
}

/// 一个库都没打开；记下每次去开的是哪个库。
#[derive(Default)]
struct Closed(RefCell<Vec<String>>);

impl Libraries for Closed {
    type Error = ();
    fn with(
        &self,
        library_id: &str,
        _: &mut dyn FnMut(&Library) -> Result<(), library::Error>,
    ) -> Result<(), ()> {
        self.0.borrow_mut().push(library_id.to_owned());
        Err(())
    }
}

struct NoGroups;

impl ReferenceGroupUsage for NoGroups {
    fn groups_using(&self, _: &str, _: &[String]) -> Result<Vec<GroupUsage>, GroupError> {
        Ok(Vec::new())
    }
}

#[test]
fn each_old_library_is_opened_once_for_every_group() {
    let closed = Closed::default();
    let groups = vec![
        vec![
            page("a", "old-a", "1", "x"),
            page("a", "old-a", "2", "y"),
            page("a", "old-b", "3", "z"),
        ],
        vec![page("b", "old-a", "4", "w")],
    ];
    let made = plans(&closed, &NoGroups, groups);
    assert_eq!(*closed.0.borrow(), ["old-a", "old-b"]);
    // 库没打开：这些图都留下，每组的页照旧。
    assert!(made.iter().all(|p| p.movable.is_empty()));
    assert_eq!(
        made.iter().map(|p| p.pages.len()).collect::<Vec<_>>(),
        [3, 1]
    );
}
