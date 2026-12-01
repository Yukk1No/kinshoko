//! 参考组的跨库核对（#66）：成员可引用当前未激活的资料库；资料库不可用、图已删除时标出原因；
//! 安全模式下被封印的成员标记需要遮蔽。用临时目录里的真资料库，经 `kinshoko_core` 的对外接口。

#[path = "support/group_fixture.rs"]
mod group_fixture;
use group_fixture::GroupFixture;

use std::path::Path;

use image::RgbaImage;
use kinshoko_core::desktop::{Placement, SavedPin};
use kinshoko_core::library::{
    ContentRating, FactSource, ImageEdit, ImportOutcome, ImportSource, RatingFact, ReferenceLens,
};
use kinshoko_core::reference_groups::{
    DetachedLenses, GroupUsage, MemberState, ReferenceGroupUsage, ReferenceGroups, ReferenceSource,
    References, UnavailableReason, resolve,
};
use kinshoko_core::{Library, RegisteredLibrary};

fn import(library: &Library, dir: &Path, n: u8) -> Vec<String> {
    let paths: Vec<_> = (0..n)
        .map(|i| {
            let path = dir.join(format!("{i}.png"));
            std::fs::create_dir_all(dir).unwrap();
            RgbaImage::from_fn(6, 4, |x, y| image::Rgba([i, x as u8, y as u8, 255]))
                .save(&path)
                .unwrap();
            path
        })
        .collect();
    library
        .import(ImportSource { paths })
        .wait()
        .items
        .into_iter()
        .map(|item| match item.outcome {
            ImportOutcome::Imported { image_id } => image_id,
            other => panic!("未导入：{other:?}"),
        })
        .collect()
}

fn rate_explicit(library: &Library, id: &str) {
    library
        .replace_source_rating(
            &FactSource::model("test"),
            id,
            Some(RatingFact {
                rating: ContentRating::Explicit,
                score: Some(0.9),
            }),
        )
        .unwrap();
}

fn registered(library: &Library) -> RegisteredLibrary {
    RegisteredLibrary {
        id: library.info().id.clone(),
        name: library.info().name.clone(),
        root: library.info().root.clone(),
    }
}

fn pin(lens: &ReferenceLens, image_id: &str, x: i32) -> SavedPin {
    let image = lens.image(image_id).unwrap();
    SavedPin::reference(
        &format!("pin-{x}"),
        lens.library_id(),
        &image,
        None,
        Placement {
            x,
            ..Placement::default()
        },
    )
    .unwrap()
}

/// 两个资料库：A 是活动库，B 已关闭（未激活）。B 里第二张图被封印（露骨）。
struct Fixture {
    dir: tempfile::TempDir,
    a: Library,
    a_lens: ReferenceLens,
    a_images: Vec<String>,
    b: RegisteredLibrary,
    b_images: Vec<String>,
    registry: Vec<RegisteredLibrary>,
}

impl Fixture {
    fn new() -> Fixture {
        let dir = tempfile::tempdir().unwrap();
        let (b, b_images) = {
            let b = Library::create(&dir.path().join("lib-b"), "B").unwrap();
            b.set_safe_mode(false);
            let ids = import(&b, &dir.path().join("in-b"), 3);
            rate_explicit(&b, &ids[1]);
            (registered(&b), ids)
        };
        let a = Library::create(&dir.path().join("lib-a"), "A").unwrap();
        let a_images = import(&a, &dir.path().join("in-a"), 2);
        let a_lens = a.take_reference_lens().unwrap();
        let registry = vec![registered(&a), b.clone()];
        Fixture {
            dir,
            a,
            a_lens,
            a_images,
            b,
            b_images,
            registry,
        }
    }

    fn references<'a>(&'a self, detached: &'a DetachedLenses, safe_mode: bool) -> References<'a> {
        References {
            current: Some(self.a_lens.clone()),
            registry: &self.registry,
            detached,
            safe_mode,
        }
    }

    /// B 的一张图做成的钉图（经只读视角取尺寸）。
    fn b_pin(&self, detached: &DetachedLenses, index: usize, x: i32) -> SavedPin {
        let lens = self.references(detached, false).lens(&self.b.id).unwrap();
        pin(&lens, &self.b_images[index], x)
    }
}

#[test]
fn a_group_resolves_members_from_the_active_and_an_inactive_library() {
    let f = Fixture::new();
    let detached = DetachedLenses::default();
    let groups = ReferenceGroups::open(&f.dir.path().join("groups")).unwrap();
    let group = groups
        .save_group(
            "跨库",
            &mut [
                pin(&f.a_lens, &f.a_images[0], 0),
                f.b_pin(&detached, 0, 100),
            ],
        )
        .unwrap();
    assert_eq!(
        group.library_ids(),
        vec![f.a.info().id.clone(), f.b.id.clone()]
    );

    let refs = f.references(&detached, true);
    let status = resolve(&group, &refs);
    assert_eq!(status.len(), 2);
    for s in &status {
        assert_eq!(s.state, MemberState::Available { sealed: false }, "{s:?}");
    }
    // 未激活的库也能取到显示用的文件。
    let b_lens = refs.lens(&f.b.id).unwrap();
    let file = b_lens.display(&f.b_images[0]).unwrap();
    assert!(file.path.is_file());
    let scaled = b_lens.display_scaled(&f.b_images[0], 3).unwrap();
    assert!(scaled.path.is_file());
}

#[test]
fn an_inactive_library_can_still_be_opened_as_the_active_one() {
    let f = Fixture::new();
    let detached = DetachedLenses::default();
    let refs = f.references(&detached, true);
    refs.lens(&f.b.id).unwrap().image(&f.b_images[0]).unwrap();
    let b = Library::open(&f.b.root).expect("只读视角不妨碍正常打开");
    b.set_safe_mode(false);
    b.edit(
        &[f.b_images[0].clone()],
        &[ImageEdit::SetNote {
            text: "改过".into(),
        }],
    )
    .unwrap();
    // 只读视角照常读到。
    assert!(refs.lens(&f.b.id).unwrap().image(&f.b_images[0]).is_ok());
}

#[test]
fn sealed_members_in_an_inactive_library_follow_the_safe_mode_setting() {
    let f = Fixture::new();
    let detached = DetachedLenses::default();
    let groups = ReferenceGroups::open(&f.dir.path().join("groups")).unwrap();
    let group = groups
        .save_group(
            "组",
            &mut [f.b_pin(&detached, 1, 0), f.b_pin(&detached, 0, 50)],
        )
        .unwrap();

    let on = resolve(&group, &f.references(&detached, true));
    assert_eq!(on[0].state, MemberState::Available { sealed: true });
    assert_eq!(on[1].state, MemberState::Available { sealed: false });

    let off = resolve(&group, &f.references(&detached, false));
    assert_eq!(off[0].state, MemberState::Available { sealed: false });
}

#[test]
fn sealed_members_in_the_active_library_are_marked_through_its_reference_lens() {
    let f = Fixture::new();
    f.a.set_safe_mode(false);
    rate_explicit(&f.a, &f.a_images[1]);
    let detached = DetachedLenses::default();
    let groups = ReferenceGroups::open(&f.dir.path().join("groups")).unwrap();
    let group = groups
        .save_group("组", &mut [pin(&f.a_lens, &f.a_images[1], 0)])
        .unwrap();
    f.a.set_safe_mode(true);
    let status = resolve(&group, &f.references(&detached, true));
    assert_eq!(status[0].state, MemberState::Available { sealed: true });
}

#[test]
fn unavailable_members_keep_their_layout_and_say_why() {
    let f = Fixture::new();
    let detached = DetachedLenses::default();
    let groups = ReferenceGroups::open(&f.dir.path().join("groups")).unwrap();
    let mut stranger = pin(&f.a_lens, &f.a_images[0], 30);
    stranger.content = match stranger.content {
        kinshoko_core::desktop::PinContent::Reference {
            image_id,
            source_width,
            source_height,
            ..
        } => kinshoko_core::desktop::PinContent::Reference {
            library_id: "not-registered".into(),
            image_id,
            source_width,
            source_height,
        },
        other => other,
    };
    let group = groups
        .save_group(
            "组",
            &mut [
                f.b_pin(&detached, 0, 10),
                stranger,
                pin(&f.a_lens, &f.a_images[0], 20),
                pin(&f.a_lens, &f.a_images[1], 40),
            ],
        )
        .unwrap();
    detached.clear();

    // B 所在的移动盘拔掉了（目录不在了）。
    std::fs::rename(&f.b.root, f.dir.path().join("elsewhere")).unwrap();
    // A 的第二张图原文件丢了。
    std::fs::remove_file(f.a_lens.original_path(&f.a_images[1]).unwrap()).unwrap();

    let status = resolve(&group, &f.references(&detached, true));
    let reasons: Vec<_> = status
        .iter()
        .map(|s| match &s.state {
            MemberState::Unavailable { reason } => Some(reason.clone()),
            MemberState::Available { .. } => None,
        })
        .collect();
    assert!(matches!(
        reasons[0],
        Some(UnavailableReason::LibraryMissing { .. })
    ));
    assert_eq!(reasons[1], Some(UnavailableReason::LibraryNotRegistered));
    assert_eq!(reasons[2], None);
    assert_eq!(reasons[3], Some(UnavailableReason::OriginalMissing));

    // 成员与布局原样保留，照样能摆到桌面上（钉图显示原因）。
    let again = groups.get(&group.id).unwrap();
    assert_eq!(again, group);
    assert_eq!(again.members.len(), 4);
    assert_eq!(again.members[0].placement.x, 10);

    // 移动盘接回后就能用：打不开的不缓存。
    std::fs::rename(f.dir.path().join("elsewhere"), &f.b.root).unwrap();
    let status = resolve(&group, &f.references(&detached, true));
    assert_eq!(status[0].state, MemberState::Available { sealed: false });
}

#[test]
fn a_member_whose_image_is_gone_from_the_library_is_marked_missing() {
    let f = Fixture::new();
    let detached = DetachedLenses::default();
    let refs = f.references(&detached, true);
    assert_eq!(
        refs.image(&f.a.info().id, "no-such-image").unwrap_err(),
        UnavailableReason::ImageMissing
    );
    assert_eq!(
        refs.image(&f.b.id, "no-such-image").unwrap_err(),
        UnavailableReason::ImageMissing
    );
}

#[test]
fn members_in_the_trash_stay_usable() {
    let f = Fixture::new();
    let detached = DetachedLenses::default();
    f.a.edit(&[f.a_images[0].clone()], &[ImageEdit::Delete])
        .unwrap();
    let refs = f.references(&detached, true);
    assert!(refs.image(&f.a.info().id, &f.a_images[0]).is_ok());
}

#[test]
fn a_library_registered_at_a_place_now_holding_another_library_is_unavailable() {
    let f = Fixture::new();
    let detached = DetachedLenses::default();
    let mut registry = f.registry.clone();
    registry[1].root = f.a.info().root.clone();
    let refs = References {
        current: None,
        registry: &registry,
        detached: &detached,
        safe_mode: true,
    };
    assert!(matches!(
        refs.image(&f.b.id, &f.b_images[0]),
        Err(UnavailableReason::LibraryMissing { .. })
    ));
}

#[test]
fn permanent_delete_preview_finds_the_groups_using_the_images() {
    let f = Fixture::new();
    let detached = DetachedLenses::default();
    let groups = ReferenceGroups::open(&f.dir.path().join("groups")).unwrap();
    let face = groups
        .save_group(
            "脸",
            &mut [
                pin(&f.a_lens, &f.a_images[0], 0),
                pin(&f.a_lens, &f.a_images[0], 10),
                f.b_pin(&detached, 0, 0),
            ],
        )
        .unwrap();
    groups
        .save_group("手", &mut [pin(&f.a_lens, &f.a_images[1], 0)])
        .unwrap();

    let a = f.a.info().id.clone();
    let used = groups
        .groups_using(&a, &[f.a_images[0].clone(), "other".into()])
        .unwrap();
    assert_eq!(
        used,
        vec![GroupUsage {
            group_id: face.id.clone(),
            name: "脸".into(),
            image_ids: vec![f.a_images[0].clone()],
        }]
    );
    // B 里同样 id 的图不算（按资料库＋参考图）。
    assert!(
        groups
            .groups_using(&f.b.id, &[f.a_images[0].clone()])
            .unwrap()
            .is_empty()
    );
}

/// 永久删除（#67）接上生产实现：预览列出用到这张图的参考组；删除后参考组文件不变，
/// 成员与布局都在，被删的图标为“已从资料库中删除”，其他成员照常可用。
#[test]
fn permanently_deleted_members_stay_in_place_and_are_marked_missing() {
    let f = Fixture::new();
    let detached = DetachedLenses::default();
    let groups = ReferenceGroups::open(&f.dir.path().join("groups")).unwrap();
    let face = groups
        .save_group(
            "脸",
            &mut [
                pin(&f.a_lens, &f.a_images[0], 0),
                pin(&f.a_lens, &f.a_images[1], 40),
                f.b_pin(&detached, 0, 80),
            ],
        )
        .unwrap();
    let doomed = vec![f.a_images[0].clone()];
    f.a.edit(&doomed, &[ImageEdit::Delete]).unwrap();

    let preview = f.a.preview_permanent_delete(&doomed, &groups).unwrap();
    assert_eq!(
        preview.groups,
        vec![GroupUsage {
            group_id: face.id.clone(),
            name: "脸".into(),
            image_ids: doomed.clone(),
        }]
    );
    f.a.permanent_delete(&doomed, &preview.token, &groups)
        .unwrap();

    assert_eq!(groups.get(&face.id).unwrap(), face);
    let states: Vec<_> = resolve(&face, &f.references(&detached, true))
        .into_iter()
        .map(|m| m.state)
        .collect();
    assert!(matches!(
        &states[0],
        MemberState::Unavailable {
            reason: UnavailableReason::ImageMissing,
            ..
        }
    ));
    assert_eq!(states[1], MemberState::Available { sealed: false });
    assert_eq!(states[2], MemberState::Available { sealed: false });
    // 摆到桌面上时布局原样：被删的成员也还在原位。
    assert_eq!(face.members.len(), 3);
}

#[test]
fn permanent_delete_refuses_when_a_group_file_cannot_be_checked() {
    let f = Fixture::new();
    let dir = f.dir.path().join("groups");
    let groups = ReferenceGroups::open(&dir).unwrap();
    let doomed = vec![f.a_images[0].clone()];
    f.a.edit(&doomed, &[ImageEdit::Delete]).unwrap();
    std::fs::write(dir.join("broken.json"), b"{").unwrap();
    assert!(matches!(
        f.a.preview_permanent_delete(&doomed, &groups),
        Err(kinshoko_core::library::Error::ReferenceGroups(_))
    ));
}

#[test]
fn reference_authorization_uses_the_current_mode_instead_of_an_active_lens_cache() {
    let f = Fixture::new();
    f.a.set_safe_mode(false);
    rate_explicit(&f.a, &f.a_images[1]);
    let detached = DetachedLenses::default();
    let safe_references = f.references(&detached, true);
    // A delayed read action has restored the shared library cache to the former off value.
    // Authorization carries the current on value and must still seal this real source.
    assert!(!f.a_lens.image(&f.a_images[1]).unwrap().sealed);
    assert!(
        safe_references
            .image(&f.a.info().id, &f.a_images[1])
            .unwrap()
            .sealed
    );
    assert!(
        !f.a_lens.image(&f.a_images[1]).unwrap().sealed,
        "authorization must not mutate the shared cache"
    );
    f.a.set_safe_mode(true);
    assert!(
        !f.references(&detached, false)
            .image(&f.a.info().id, &f.a_images[1])
            .unwrap()
            .sealed
    );
}

#[test]
fn withdrawing_registration_revokes_a_retained_active_reference_lens() {
    let f = Fixture::new();
    let detached = DetachedLenses::default();
    let registry = vec![f.b.clone()];
    let references = References {
        current: Some(f.a_lens.clone()),
        registry: &registry,
        detached: &detached,
        safe_mode: false,
    };
    assert_eq!(
        references
            .image(&f.a.info().id, &f.a_images[0])
            .unwrap_err(),
        UnavailableReason::LibraryNotRegistered
    );
}

/// 参考组详情交给界面的成员状态（#861）：能否显示、遮蔽标记、不能显示的原因与资料库的嵌套原因，
/// JSON 不变。取图的地方换成按图给结果的替身，原因逐类都有。
#[test]
fn member_states_keep_their_json_for_the_interface() {
    struct Stub;
    impl ReferenceSource for Stub {
        fn lens(&self, _: &str) -> Result<ReferenceLens, UnavailableReason> {
            Err(UnavailableReason::LibraryNotRegistered)
        }

        fn image(
            &self,
            _: &str,
            image_id: &str,
        ) -> Result<kinshoko_core::library::ReferenceImage, UnavailableReason> {
            let image = |sealed| kinshoko_core::library::ReferenceImage {
                id: image_id.into(),
                width: 6,
                height: 4,
                sealed,
            };
            match image_id {
                "shown" => Ok(image(false)),
                "sealed" => Ok(image(true)),
                "moved" => Err(UnavailableReason::LibraryMissing {
                    root: r"D:\refs".into(),
                }),
                "outdated" => Err(UnavailableReason::LibraryUnavailable {
                    cause: Box::new(kinshoko_core::library::Error::OutdatedLibrary.into()),
                }),
                "deleted" => Err(UnavailableReason::ImageMissing),
                "lost" => Err(UnavailableReason::OriginalMissing),
                _ => self.lens("").map(|_| image(false)),
            }
        }
    }

    let dir = tempfile::tempdir().unwrap();
    let groups = ReferenceGroups::open(dir.path()).unwrap();
    let ids = [
        "shown", "sealed", "moved", "outdated", "deleted", "lost", "stranger",
    ];
    let mut pins: Vec<SavedPin> = ids
        .iter()
        .enumerate()
        .map(|(x, id)| {
            let image = kinshoko_core::library::ReferenceImage {
                id: (*id).into(),
                width: 6,
                height: 4,
                sealed: false,
            };
            SavedPin::reference(
                &format!("pin-{x}"),
                "lib",
                &image,
                None,
                Placement::default(),
            )
            .unwrap()
        })
        .collect();
    let group = groups.save_group("组", &mut pins).unwrap();

    let view = groups.view(group, &Stub);
    let states: Vec<_> = serde_json::to_value(&view).unwrap()["members"]
        .as_array()
        .unwrap()
        .iter()
        .map(|m| (m["imageId"].clone(), m["state"].clone()))
        .collect();
    let expected: Vec<_> = [
        serde_json::json!({ "kind": "available", "sealed": false }),
        serde_json::json!({ "kind": "available", "sealed": true }),
        serde_json::json!({
            "kind": "unavailable",
            "reason": { "kind": "libraryMissing", "root": r"D:\refs" },
        }),
        serde_json::json!({
            "kind": "unavailable",
            "reason": { "kind": "libraryUnavailable", "cause": { "code": "outdatedLibrary" } },
        }),
        serde_json::json!({ "kind": "unavailable", "reason": { "kind": "imageMissing" } }),
        serde_json::json!({ "kind": "unavailable", "reason": { "kind": "originalMissing" } }),
        serde_json::json!({ "kind": "unavailable", "reason": { "kind": "libraryNotRegistered" } }),
    ]
    .into_iter()
    .zip(ids)
    .map(|(state, id)| (serde_json::json!(id), state))
    .collect();
    assert_eq!(states, expected);
}
