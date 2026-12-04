use super::{Store, StoreError, SubscriptionRead};
use crate::subscription::{
    Backlog, NewSubscription, Subscription, SubscriptionLibraryWrite, Target,
};

fn artist(user_id: &str, library: &str) -> NewSubscription {
    NewSubscription {
        target: Target::PixivArtist {
            user_id: user_id.into(),
        },
        name: user_id.into(),
        library_id: library.into(),
        include_explicit: true,
        include_manga: false,
        backlog: Backlog::NewOnly,
        private_backlog: None,
    }
}

fn read(subscription: &Subscription) -> SubscriptionRead {
    SubscriptionRead {
        id: subscription.id.clone(),
        library_id: subscription.library_id.clone(),
        include_explicit: subscription.include_explicit,
        include_manga: subscription.include_manga,
    }
}

fn change(subscription: &Subscription, to: &str) -> SubscriptionLibraryWrite {
    SubscriptionLibraryWrite {
        id: subscription.id.clone(),
        library_id: subscription.library_id.clone(),
        include_explicit: subscription.include_explicit,
        include_manga: subscription.include_manga,
        to_library_id: to.into(),
    }
}

#[test]
fn matching_writes_compare_before_writing_and_conflicts_are_atomic() {
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open(dir.path()).unwrap();
    let one = store.add(artist("10", "a"), 1).unwrap();
    let two = store.add(artist("20", "b"), 1).unwrap();

    let mut stale = read(&one);
    stale.include_manga = true;
    assert!(matches!(
        store.remove_matching(&stale),
        Err(StoreError::UnknownSubscription)
    ));
    assert!(store.exists(&one.id).unwrap());

    // 异质目标库在同一事务里改完。
    let changed = store
        .set_libraries_matching(&[change(&one, "x"), change(&two, "y")])
        .unwrap();
    assert_eq!(changed.len(), 2);
    let one = store.get(&one.id).unwrap();
    let two = store.get(&two.id).unwrap();
    assert_eq!(
        (one.library_id.as_str(), two.library_id.as_str()),
        ("x", "y")
    );

    // 任意一条期望过期，整批一条都不改：不会出现只回滚前一组的部分结果。
    let mut stale_two = change(&two, "b");
    stale_two.library_id = "z".into();
    assert!(matches!(
        store.set_libraries_matching(&[change(&one, "a"), stale_two]),
        Err(StoreError::UnknownSubscription)
    ));
    assert_eq!(store.get(&one.id).unwrap().library_id, "x");
    assert_eq!(store.get(&two.id).unwrap().library_id, "y");

    store.remove_matching(&read(&one)).unwrap();
    assert!(!store.exists(&one.id).unwrap());
}
