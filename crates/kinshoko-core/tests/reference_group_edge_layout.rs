//! Real desk files and synthetic display coordinates. No desktop or library is required.

#[path = "support/desk.rs"]
mod desk;

use LayoutAction::{Left, Restore, Right};
use desk::{TestDesk, assert_matches};
use kinshoko_core::desktop::{Placement, Region, SavedPin, ScreenRect, pin_area};
use kinshoko_core::library::ReferenceImage;
use kinshoko_core::reference_groups::{LayoutAction, LayoutDisplay};

fn display() -> LayoutDisplay {
    let rect = ScreenRect {
        x: 0,
        y: 0,
        width: 1280,
        height: 800,
    };
    LayoutDisplay {
        id: "synthetic".into(),
        bounds: rect,
        work: rect,
        scale: 1.0,
    }
}

fn setup(n: i32) -> TestDesk {
    let mut t = TestDesk::new();
    for i in 0..n {
        let image = ReferenceImage {
            id: format!("img-{i}"),
            width: 480,
            height: 600,
            sealed: false,
        };
        let pin = SavedPin::reference(
            &format!("pin-{i}"),
            "lib",
            &image,
            None,
            Placement {
                x: 464 + 28 * i,
                y: 176 + 28 * i,
                scale: 0.8,
                ..Default::default()
            },
        )
        .unwrap();
        t.desk.pin(pin, &mut t.history).unwrap();
    }
    t
}

#[test]
fn both_edges_leave_the_canvas_free_and_restore_the_original_manual_layout_once() {
    for n in 2..=4 {
        let mut t = setup(n);
        let initial = t.desk.pins().to_vec();
        let group = t.desk_id();
        for side in [Right, Left] {
            let preview = t.desk.edge_layout(&group, &display()).unwrap();
            let expected = preview.targets(side).unwrap();
            for (i, pin) in expected.iter().enumerate() {
                let rect = pin.rect();
                assert!(display().work.contains(&rect));
                assert!(
                    expected[..i]
                        .iter()
                        .all(|p| p.rect().intersect(&rect).is_none())
                );
                assert!(if side == Right {
                    rect.x >= 960
                } else {
                    rect.x + rect.width as i32 <= 320
                });
                if n == 3 {
                    assert_eq!(rect.x, if side == Right { 1064 } else { 18 });
                    assert_eq!(rect.y, 18 + 258 * i as i32);
                    assert_eq!((rect.width, rect.height), (198, 248));
                }
            }
            assert!(
                t.desk
                    .commit_edge_layout(&preview, side, &display())
                    .unwrap()
            );
            assert_eq!(t.desk.pins(), expected);
            assert_matches(t.desk.pins(), &t.groups().get(&group).unwrap());
            assert!(
                !t.desk
                    .commit_edge_layout(&preview, side, &display())
                    .unwrap()
            );
        }
        let preview = t.desk.edge_layout(&group, &display()).unwrap();
        assert_eq!(preview.targets(Restore).unwrap(), initial);
        assert!(
            t.desk
                .commit_edge_layout(&preview, Restore, &display())
                .unwrap()
        );
        assert_eq!(t.desk.pins(), initial);
        assert!(
            t.desk
                .edge_layout(&group, &display())
                .unwrap()
                .targets(Restore)
                .is_none()
        );
    }
}

#[test]
fn edge_layout_keeps_window_edges_off_a_wide_canvas_without_resizing_every_pin() {
    // A 1536 × 864 canvas in a maximized editor at 106 DPI. Its center is
    // one pixel left of the work area's, even at an integral screen size.
    let canvas = ScreenRect {
        x: 511,
        y: 335,
        width: 1536,
        height: 864,
    };
    let d = LayoutDisplay {
        bounds: ScreenRect {
            x: 0,
            y: 0,
            width: 2560,
            height: 1440,
        },
        work: ScreenRect {
            x: 0,
            y: 0,
            width: 2560,
            height: 1387,
        },
        scale: 106.0 / 96.0,
        ..display()
    };
    let mut t = TestDesk::new();
    let crop = Region {
        x: 340,
        y: 650,
        width: 929,
        height: 663,
    };
    for (i, (width, height)) in [(1000, 1000), (1520, 1000), (920, 1220), (1536, 2048)]
        .into_iter()
        .enumerate()
    {
        let image = ReferenceImage {
            id: format!("image-{i}"),
            width,
            height,
            sealed: false,
        };
        let pin = SavedPin::reference(
            &format!("pin-{i}"),
            "lib",
            &image,
            (i == 3).then_some(crop),
            Placement {
                x: 400,
                y: 300,
                scale: 0.25,
                ..Placement::default()
            },
        )
        .unwrap();
        t.desk.pin(pin, &mut t.history).unwrap();
    }
    let offer = t.desk.edge_layout(&t.desk_id(), &d).unwrap();
    for side in [Left, Right] {
        let targets = offer.targets(side).unwrap();
        for pin in &targets {
            let frame = pin_area(pin.rect());
            assert!(d.work.contains(&frame));
            assert_eq!(frame.intersect(&canvas), None, "{side:?}: {frame:?}");
        }
        for (i, size) in [(0, (328, 328)), (2, (247, 328)), (3, (460, 328))] {
            assert_eq!(targets[i].window_size(), size);
        }
        assert_eq!(targets[3].crop, Some(crop));
    }
}

#[test]
fn edge_layout_contains_the_full_pin_in_the_outer_fifth_at_fractional_dpi() {
    let mut t = setup(2);
    let id = t.desk_id();
    for p in t.desk.pins().to_vec() {
        t.desk.edit(&p.id, |pin| {
            pin.placement.x = -1080;
            pin.placement.y = -704;
            pin.placement.rotation = 1;
        });
    }
    let original = t.desk.pins().to_vec();
    for scale in [1.0, 1.25, 1.5, 2.0] {
        let d = LayoutDisplay {
            bounds: ScreenRect {
                x: -1537,
                y: -906,
                width: 1537,
                height: 906,
            },
            work: ScreenRect {
                x: -1489,
                y: -891,
                width: 1489,
                height: 841,
            },
            scale,
            ..display()
        };
        for side in [Left, Right] {
            let offer = t.desk.edge_layout(&id, &d).unwrap();
            for pin in offer.targets(side).unwrap() {
                let slot = pin_area(pin.rect());
                assert!(d.work.contains(&slot));
                let w = d.work.width / 5;
                let x = if side == Left {
                    d.work.x
                } else {
                    d.work.x + (d.work.width - w) as i32
                };
                assert!(
                    ScreenRect {
                        x,
                        width: w,
                        ..d.work
                    }
                    .contains(&slot)
                );
                assert_eq!(pin.placement.rotation, 1);
            }
            assert!(t.desk.commit_edge_layout(&offer, side, &d).unwrap());
            let undo = t.desk.edge_layout(&id, &d).unwrap();
            assert!(t.desk.commit_edge_layout(&undo, Restore, &d).unwrap());
            assert_eq!(t.desk.pins(), original);
        }
    }
}

#[test]
fn edge_layout_never_enlarges_a_tiny_image_or_crop_to_the_manual_zoom_minimum() {
    let mut t = TestDesk::new();
    let image = ReferenceImage {
        id: "icon".into(),
        width: 16,
        height: 16,
        sealed: false,
    };
    let detail = Region {
        x: 2,
        y: 4,
        width: 12,
        height: 8,
    };
    for (id, crop) in [("whole", None), ("detail", Some(detail))] {
        let pin = SavedPin::reference(id, "lib", &image, crop, Placement::default()).unwrap();
        t.desk.pin(pin, &mut t.history).unwrap();
    }
    let preview = t.desk.edge_layout(&t.desk_id(), &display()).unwrap();
    for side in [Left, Right] {
        let targets = preview.targets(side).unwrap();
        assert_eq!(targets[0].window_size(), (16, 16));
        assert_eq!(targets[1].window_size(), (12, 8));
    }
}

#[test]
fn mixed_crops_turns_and_a_closed_member_survive_a_real_restart() {
    let mut t = setup(2);
    let cropped = t.pin_reference("detail", 50);
    let closed = t.pin_reference("later", 70);
    t.desk.close(&closed.id, &mut t.history);
    t.desk.edit(&cropped.id, |p| {
        p.placement.rotation = 1;
        p.placement.flip_h = true;
        p.opacity = 0.73;
    });
    let id = t.desk_id();
    let preview = t.desk.edge_layout(&id, &display()).unwrap();
    let planned = preview.targets(Left).unwrap();
    assert_eq!(planned[2].crop, cropped.crop);
    assert!(planned[2].placement.flip_h);
    assert_eq!(planned[2].placement.rotation, 1);
    assert_eq!(planned[2].opacity, 0.73);
    assert!(
        t.desk
            .commit_edge_layout(&preview, Left, &display())
            .unwrap()
    );
    let restored = t.restart();
    assert_eq!(id, t.desk_id());
    assert_eq!(restored.len(), 3);
    for (actual, expected) in restored.iter().zip(&planned) {
        assert_eq!(actual.member, expected.member);
        assert_eq!(actual.placement, expected.placement);
        assert_eq!(actual.crop, expected.crop);
        assert_eq!(actual.opacity, expected.opacity);
    }
    let last = &t.desk.group().unwrap().members[3];
    assert!(!last.pinned);
    assert_eq!(last.placement, closed.placement);
    assert!(
        t.desk
            .edge_layout(&id, &display())
            .unwrap()
            .targets(Restore)
            .is_none()
    );
    t.desk.repin_all(&id, &mut t.history).unwrap();
    assert_eq!(t.desk.pins()[3].placement, closed.placement);
}

#[test]
fn manual_stack_survives_close_repin_switch_and_restart_without_reordering_the_group() {
    let mut t = setup(4);
    let group = t.desk_id();
    let original = t.desk.group().unwrap().members.clone();
    let check_stack = |t: &TestDesk, expected: [usize; 4]| {
        let group = t.desk.group().unwrap();
        assert!(
            group
                .members
                .iter()
                .map(|m| &m.id)
                .eq(original.iter().map(|m| &m.id))
        );
        let mut above = std::collections::BTreeSet::new();
        for index in expected {
            let pin = t
                .desk
                .pins()
                .iter()
                .find(|p| p.member.as_ref().unwrap().member_id == original[index].id)
                .unwrap();
            assert_eq!(t.desk.pins_above(&pin.id).unwrap(), above);
            above.insert(pin.id.clone());
        }
    };
    check_stack(&t, [3, 2, 1, 0]);
    assert!(!t.desk.raise_pin("gone"));
    assert!(!t.desk.raise_pin("pin-3"));
    assert_eq!(t.desk.group().unwrap().members, original);
    t.desk
        .show_member(&group, &original[1].id, &mut t.history)
        .unwrap();
    assert!(t.desk.raise_pin("pin-0"));
    t.desk.edit("pin-0", |p| p.placement.y += 14);
    let expected = [0, 1, 3, 2];
    let manual = t.desk.pins().to_vec();
    check_stack(&t, expected);
    let offer = t.desk.edge_layout(&group, &display()).unwrap();
    assert!(
        t.desk
            .commit_edge_layout(&offer, Right, &display())
            .unwrap()
    );
    let offer = t.desk.edge_layout(&group, &display()).unwrap();
    assert!(
        t.desk
            .commit_edge_layout(&offer, Restore, &display())
            .unwrap()
    );
    assert_eq!(t.desk.pins(), manual);
    check_stack(&t, expected);
    t.desk.close("pin-1", &mut t.history).unwrap();
    t.desk.repin_all(&group, &mut t.history).unwrap();
    check_stack(&t, expected);
    for p in t.desk.pins().to_vec() {
        t.desk.close(&p.id, &mut t.history).unwrap();
    }
    assert!(t.restart().is_empty());
    t.desk.repin_all(&group, &mut t.history).unwrap();
    check_stack(&t, expected);
    t.desk.new_desk(&mut t.history).unwrap();
    t.desk.switch_to(&group, &mut t.history).unwrap();
    check_stack(&t, expected);
    t.restart();
    check_stack(&t, expected);
    for (actual, original) in t.desk.group().unwrap().members.iter().zip(&manual) {
        assert_eq!(actual.placement, original.placement);
        assert_eq!(actual.crop, original.crop);
    }
    let newest = t.pin_reference("fresh", 662);
    assert!(t.desk.pins_above(&newest.id).unwrap().is_empty());
}

#[test]
fn manual_edits_even_if_moved_back_and_membership_changes_expire_old_offers() {
    for change in 0..4 {
        let mut t = setup(3);
        let group = t.desk_id();
        let offer = t.desk.edge_layout(&group, &display()).unwrap();
        assert!(
            t.desk
                .commit_edge_layout(&offer, Right, &display())
                .unwrap()
        );
        let undo = t.desk.edge_layout(&group, &display()).unwrap();
        let id = t.desk.pins()[1].id.clone();
        match change {
            0 => {
                t.desk.edit(&id, |p| p.placement.x += 5);
                t.desk.edit(&id, |p| p.placement.x -= 5);
            }
            1 => {
                t.desk.close(&id, &mut t.history);
            }
            2 => {
                t.pin_reference("another", 180);
            }
            _ => {
                t.desk.new_desk(&mut t.history).unwrap();
                t.desk.switch_to(&group, &mut t.history).unwrap();
            }
        }
        let current = t.desk.pins().to_vec();
        assert!(
            !t.desk
                .commit_edge_layout(&undo, Restore, &display())
                .unwrap()
        );
        assert_eq!(current, t.desk.pins());
        assert!(
            t.desk
                .edge_layout(&group, &display())
                .unwrap()
                .targets(Restore)
                .is_none()
        );
    }
}

#[test]
fn removing_a_closed_member_expires_the_open_offer_and_undo() {
    let mut t = setup(3);
    let group = t.desk_id();
    let third = t.desk.pins()[2].id.clone();
    t.desk.close(&third, &mut t.history);
    let offer = t.desk.edge_layout(&group, &display()).unwrap();
    assert!(
        t.desk
            .commit_edge_layout(&offer, Right, &display())
            .unwrap()
    );
    let undo = t.desk.edge_layout(&group, &display()).unwrap();
    let arranged = t.desk.pins().to_vec();
    t.desk.prune_unpinned(&group).unwrap().unwrap();
    assert!(
        !t.desk
            .commit_edge_layout(&undo, Restore, &display())
            .unwrap()
    );
    assert_eq!(t.desk.pins(), arranged);
    assert!(
        t.desk
            .edge_layout(&group, &display())
            .unwrap()
            .targets(Restore)
            .is_none()
    );
}

#[test]
fn require_two_to_four_unlocked_pins_on_one_unchanged_display_and_group() {
    for n in [1, 5] {
        let t = setup(n);
        assert!(t.desk.edge_layout(&t.desk_id(), &display()).is_none());
    }
    let mut t = setup(3);
    let group = t.desk_id();
    assert!(t.desk.edge_layout("another group", &display()).is_none());
    let offer = t.desk.edge_layout(&group, &display()).unwrap();
    for change in 0..3 {
        let mut changed = display();
        match change {
            0 => changed.id = "other".into(),
            1 => changed.work.height -= 40,
            _ => changed.scale = 1.25,
        }
        assert!(!t.desk.commit_edge_layout(&offer, Right, &changed).unwrap());
    }
    let id = t.desk.pins()[0].id.clone();
    t.desk.edit(&id, |p| p.locked = true);
    assert!(t.desk.edge_layout(&group, &display()).is_none());
    t.desk.edit(&id, |p| {
        p.locked = false;
        p.placement.x = -1;
    });
    assert!(t.desk.edge_layout(&group, &display()).is_none());
}

#[test]
fn negative_origins_dpi_taskbar_and_small_work_areas_are_physical_pixels() {
    let mut t = setup(4);
    let mut d = display();
    d.bounds.x = -1280;
    d.bounds.y = -800;
    d.work.x = -1200;
    d.work.y = -748;
    d.work.width = 1200;
    d.work.height = 700;
    for p in t.desk.pins().to_vec() {
        t.desk.edit(&p.id, |p| {
            p.placement.x -= 1280;
            p.placement.y -= 800;
        });
    }
    let group = t.desk_id();
    let manual = t.desk.pins().to_vec();
    for (scale, inset) in [(1.25, 23), (2.0, 36)] {
        d.scale = scale;
        for side in [Left, Right] {
            let planned = t
                .desk
                .edge_layout(&group, &d)
                .unwrap()
                .targets(side)
                .unwrap();
            let first = planned[0].rect();
            assert_eq!(first.y, -748 + inset);
            match side {
                Left => assert_eq!(first.x, -1200 + inset),
                Right => assert_eq!(first.x + first.width as i32, -inset),
                Restore => unreachable!(),
            }
            assert!(planned.iter().all(|p| d.work.contains(&p.rect())));
            assert!(
                planned
                    .windows(2)
                    .all(|pair| pair[0].rect().intersect(&pair[1].rect()).is_none())
            );
        }
    }
    let offer = t.desk.edge_layout(&group, &d).unwrap();
    let preview = offer.preview("t".into());
    assert_eq!((preview.current[0].x, preview.current[0].y), (464, 176));
    assert_eq!((preview.left[0].x, preview.left[0].y), (116, 88));
    let public = serde_json::to_string(&preview).unwrap();
    for private in ["synthetic", "pin-0", "img-0", &t.desk_id()] {
        assert!(!public.contains(private));
    }
    assert!(t.desk.commit_edge_layout(&offer, Left, &d).unwrap());
    let undo = t.desk.edge_layout(&group, &d).unwrap();
    let mut rescaled = d.clone();
    rescaled.scale = 1.25;
    let changed = t.desk.edge_layout(&group, &rescaled).unwrap();
    assert!(changed.targets(Restore).is_none());
    assert!(
        !t.desk
            .commit_edge_layout(&undo, Restore, &rescaled)
            .unwrap()
    );
    assert_eq!(t.desk.pins(), undo.current());
    assert!(t.desk.commit_edge_layout(&undo, Restore, &d).unwrap());
    assert_eq!(t.desk.pins(), manual);
    assert_matches(t.desk.pins(), &t.groups().get(&group).unwrap());

    d.work.height = 80;
    assert!(t.desk.edge_layout(&t.desk_id(), &d).is_none());
}

#[test]
fn write_failure_leaves_existing_placements_and_no_phantom_undo() {
    let mut t = setup(3);
    t.desk.flush().unwrap();
    let group = t.desk_id();
    let initial = t.desk.pins().to_vec();
    let offer = t.desk.edge_layout(&group, &display()).unwrap();
    let file = t.group_file(&group);
    let backup = file.with_extension("bak");
    std::fs::rename(&file, &backup).unwrap();
    std::fs::create_dir(&file).unwrap();
    assert!(
        t.desk
            .commit_edge_layout(&offer, Right, &display())
            .is_err()
    );
    assert_eq!(t.desk.pins(), initial);
    assert_matches(&initial, t.desk.group().unwrap());
    assert!(
        t.desk
            .edge_layout(&group, &display())
            .unwrap()
            .targets(Restore)
            .is_none()
    );
    std::fs::remove_dir(&file).unwrap();
    std::fs::rename(backup, file).unwrap();
    assert_eq!(t.restart().len(), initial.len());
}
