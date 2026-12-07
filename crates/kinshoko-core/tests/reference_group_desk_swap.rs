//! 换位置改来源（#149）：桌面上显示这些成员的钉图换成新来源，重做时照样交给应用壳刷新。
//! 经 `kinshoko_core` 的对外接口，用临时目录里的真文件。

#[path = "support/desk.rs"]
mod desk;

use desk::TestDesk;
use kinshoko_core::desktop::{CollectedCapture, PinContent};

#[test]
fn a_retried_swap_still_hands_back_the_pins_it_already_converted() {
    let mut t = TestDesk::new();
    let pin = t.pin_reference("a", 10);
    let members = vec![pin.member.clone().expect("钉图是桌上那组的成员")];
    let old = CollectedCapture {
        library_id: "lib".into(),
        image_id: "img-a".into(),
    };
    let new = CollectedCapture {
        library_id: "另一个库".into(),
        image_id: "img-b".into(),
    };

    let first = t.desk.swap_library_source(&members, &old, &new).unwrap();
    assert_eq!(ids(&first.converted), std::slice::from_ref(&pin.id));
    assert!(matches!(
        &first.converted[0].content,
        PinContent::Reference { library_id, image_id, .. }
            if *library_id == new.library_id && *image_id == new.image_id
    ));

    // 上次改完来源后中途停下（例如截图历史写不进），窗口可能还没刷新：重做时仍交出那块钉图。
    let again = t.desk.swap_library_source(&members, &old, &new).unwrap();
    assert_eq!(ids(&again.converted), [pin.id]);
}

fn ids(pins: &[kinshoko_core::desktop::SavedPin]) -> Vec<String> {
    pins.iter().map(|p| p.id.clone()).collect()
}
