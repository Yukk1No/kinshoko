use super::*;

#[test]
fn previews_count_pages_and_show_the_first_page_of_the_newest_works() {
    let f = Fixture::new();
    let mut works = vec![
        work("1", WorkKind::Illustration, false, 1),
        work("2", WorkKind::Illustration, true, 3),
        work("3", WorkKind::Illustration, false, 1),
    ];
    for (i, w) in works.iter_mut().enumerate() {
        w.posted_at += i as i64;
    }
    let mut source = FakeSource::with(works);
    f.check(&mut source).unwrap();

    let previews = f.store.previews(2).unwrap();
    assert_eq!(previews.len(), 1);
    let p = &previews[0];
    assert_eq!(p.subscription_id, f.subscription.id);
    assert_eq!(p.received, 5);
    assert!(p.last_received_at.is_some());
    assert_eq!(p.images.len(), 2);
    let recent = f.store.recent(10).unwrap();
    let first_page = |work: &str| {
        recent
            .iter()
            .find(|r| r.work_id == work && r.page == 0)
            .unwrap()
            .image_id
            .clone()
    };
    // 从新到旧：最后收的作品在前；作品 2 有三页，只带首页。
    let ids: Vec<_> = p.images.iter().map(|i| i.image_id.clone()).collect();
    let newest: Vec<_> = recent
        .iter()
        .filter(|r| r.page == 0)
        .take(2)
        .map(|r| first_page(&r.work_id))
        .collect();
    assert_eq!(ids, newest);
    assert!(
        p.images
            .iter()
            .all(|i| i.explicit == (i.image_id == first_page("2")))
    );
}
