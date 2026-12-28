//! 一张钉图两个槽的状态：哪个看得见、各自摆在哪、有没有等着换上的 `swap`。两个适配器共用；
//! 违反接口约定时返回 [`Misuse`]，Windows 适配器忽略那次调用，假实现直接 panic 让测试失败。

use kinshoko_core::desktop::ScreenRect;

/// 编排违反了 [`PinShell`](crate::PinShell) 的约定。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Misuse {
    /// 可见槽还没 `show` 就平移。
    NotShown,
    /// `translate` 改了可见槽的尺寸。
    Resized,
    /// 备用槽还没 `stage` 就 `swap`。
    NotStaged,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct Slots {
    visible: usize,
    rects: [Option<ScreenRect>; 2],
    key_areas: [Option<ScreenRect>; 2],
    frames: [Option<crate::Presented>; 2],
    shown: bool,
    staged: bool,
    /// 等合成器收下的 `swap`：适配器给的序号。
    pending: Option<u64>,
    committed: Option<u64>,
}

impl Slots {
    pub fn new() -> Slots {
        Slots {
            visible: 0,
            rects: [None, None],
            key_areas: [None, None],
            frames: [None, None],
            shown: false,
            staged: false,
            pending: None,
            committed: None,
        }
    }

    pub fn visible(&self) -> usize {
        self.visible
    }

    pub fn standby(&self) -> usize {
        1 - self.visible
    }

    /// 正在换窗时，另一张钉图要排在两个槽的下面，不能插在它们中间。
    #[cfg(any(windows, test))]
    pub fn back_slot(&self) -> usize {
        if self.staged {
            self.standby()
        } else {
            self.visible()
        }
    }

    /// 槽现在摆在哪（还没摆过为 None）。
    pub fn rect(&self, slot: usize) -> Option<ScreenRect> {
        self.rects[slot]
    }

    /// 看得见的窗口（还没显示为 None）。
    pub fn window(&self) -> Option<ScreenRect> {
        if self.shown {
            self.rects[self.visible]
        } else {
            None
        }
    }

    pub fn key_area(&self, click_through: bool) -> Option<ScreenRect> {
        if click_through {
            return None;
        }
        self.key_areas[self.visible]?.intersect(&self.window()?)
    }

    pub fn set_key_area(&mut self, slot: usize, area: Option<ScreenRect>) -> bool {
        let old = std::mem::replace(&mut self.key_areas[slot], area);
        slot == self.visible && self.shown && old != area
    }

    pub fn record_frame(&mut self, slot: usize, frame: crate::Presented) {
        self.frames[slot] = Some(frame);
    }

    pub fn presented(&self) -> Option<crate::Presented> {
        self.window()?;
        self.frames[self.visible]
    }

    pub fn pending(&self) -> Option<u64> {
        self.pending
    }

    pub fn committed(&self, ticket: u64) -> bool {
        self.committed == Some(ticket)
    }

    pub fn hide(&mut self) {
        self.cancel_swap();
        self.shown = false;
        self.key_areas = [None, None];
        self.frames = [None, None];
    }

    pub fn offscreen(&self) -> bool {
        !self.shown && self.rects[self.visible].is_some()
    }

    pub fn show(&mut self, rect: ScreenRect) {
        self.rects[self.visible] = Some(rect);
        self.shown = true;
    }

    pub fn translate(&mut self, rect: ScreenRect) -> Result<(), Misuse> {
        self.translate_with_area(rect, None)
    }

    pub fn translate_with_area(
        &mut self,
        rect: ScreenRect,
        area: Option<ScreenRect>,
    ) -> Result<(), Misuse> {
        let now = self.window().ok_or(Misuse::NotShown)?;
        if (now.width, now.height) != (rect.width, rect.height) {
            return Err(Misuse::Resized);
        }
        self.key_areas[self.visible] = area;
        self.rects[self.visible] = Some(rect);
        Ok(())
    }

    /// 摆备用槽；还没完成的 `swap` 作废。
    pub fn stage(&mut self, rect: ScreenRect) {
        self.frames[self.standby()] = None;
        self.key_areas[self.standby()] = None;
        self.rects[self.standby()] = Some(rect);
        self.staged = true;
        self.pending = None;
    }

    /// 作废还没完成的 `swap` 与摆好的备用槽（设备丢失换了 visual，旧的请求不能再换上）。
    pub fn cancel_swap(&mut self) {
        self.committed = None;
        self.rects[self.standby()] = None;
        self.frames[self.standby()] = None;
        self.key_areas[self.standby()] = None;
        self.pending = None;
        self.staged = false;
    }

    /// 记下要换窗，`ticket` 是适配器用来认“合成器收下了哪些”的序号。
    pub fn request_swap(&mut self, ticket: u64) -> Result<(), Misuse> {
        if !self.staged {
            return Err(Misuse::NotStaged);
        }
        self.pending = Some(ticket);
        Ok(())
    }

    /// 合成器已收下 `ticket` 对应的请求：换上，返回 `(换下的槽, 换上的槽)`。
    pub fn complete(&mut self, ticket: u64) -> Option<(usize, usize)> {
        let pending = self.pending?;
        if pending != ticket {
            return None;
        }
        self.pending = None;
        self.staged = false;
        self.committed = Some(ticket);
        let old = self.visible;
        self.visible = 1 - old;
        self.shown = true;
        Some((old, self.visible))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn rect(x: i32, y: i32, width: u32, height: u32) -> ScreenRect {
        ScreenRect {
            x,
            y,
            width,
            height,
        }
    }

    #[test]
    fn a_pin_opened_below_a_swap_stays_below_the_new_visible_slot() {
        let mut s = Slots::new();
        s.show(rect(0, 0, 100, 100));
        assert_eq!(s.back_slot(), 0);
        s.stage(rect(0, 0, 200, 200));
        assert_eq!(s.back_slot(), 1);
        s.request_swap(2).unwrap();
        assert_eq!(s.back_slot(), 1);
        s.complete(2).unwrap();
        assert_eq!(s.back_slot(), s.visible());
        s.stage(rect(0, 0, 300, 300));
        s.cancel_swap();
        assert_eq!(s.back_slot(), s.visible());
    }

    #[test]
    fn new_pin_has_no_window_until_shown() {
        let mut s = Slots::new();
        assert_eq!(s.window(), None);
        assert_eq!(s.translate(rect(0, 0, 10, 10)), Err(Misuse::NotShown));
        s.show(rect(5, 6, 10, 10));
        assert_eq!(s.visible(), 0);
        assert_eq!(s.window(), Some(rect(5, 6, 10, 10)));
    }

    #[test]
    fn translation_updates_only_visible_hits_and_rejects_resize_atomically() {
        let mut s = Slots::new();
        s.show(rect(0, 0, 10, 10));
        s.stage(rect(20, 20, 20, 20));
        let next = rect(22, 22, 5, 5);
        s.set_key_area(1, Some(next));
        s.request_swap(7).unwrap();
        let area = rect(-12, 6, 8, 8);
        s.translate_with_area(rect(-10, 5, 10, 10), Some(area))
            .unwrap();
        assert_eq!(s.key_area(false), Some(rect(-10, 6, 6, 8)));
        assert_eq!(s.key_area(true), None);
        assert_eq!(
            s.translate_with_area(rect(0, 0, 11, 10), None),
            Err(Misuse::Resized)
        );
        assert_eq!(s.key_area(false), Some(rect(-10, 6, 6, 8)));
        s.complete(7).unwrap();
        assert_eq!(s.key_area(false), Some(next));
    }

    #[test]
    fn translate_only_moves() {
        let mut s = Slots::new();
        s.show(rect(0, 0, 10, 10));
        assert_eq!(s.translate(rect(-40, 7, 10, 10)), Ok(()));
        assert_eq!(s.window(), Some(rect(-40, 7, 10, 10)));
        assert_eq!(s.translate(rect(0, 0, 11, 10)), Err(Misuse::Resized));
        assert_eq!(s.window(), Some(rect(-40, 7, 10, 10)));
    }

    #[test]
    fn swap_needs_a_staged_standby() {
        let mut s = Slots::new();
        s.show(rect(0, 0, 10, 10));
        assert_eq!(s.request_swap(1), Err(Misuse::NotStaged));
    }

    #[test]
    fn swap_takes_effect_when_its_ticket_is_composed() {
        let mut s = Slots::new();
        s.show(rect(0, 0, 10, 10));
        s.stage(rect(-5, -5, 20, 20));
        s.request_swap(3).unwrap();
        // 合成器收下的是更早的请求：还不换。
        assert_eq!(s.complete(2), None);
        assert_eq!(s.visible(), 0);
        assert_eq!(s.complete(3), Some((0, 1)));
        assert_eq!(s.visible(), 1);
        assert_eq!(s.window(), Some(rect(-5, -5, 20, 20)));
        assert_eq!(s.pending(), None);
        // 同一个序号再报一次不会再换。
        assert_eq!(s.complete(3), None);
    }

    #[test]
    fn staging_again_cancels_the_pending_swap() {
        let mut s = Slots::new();
        s.show(rect(0, 0, 10, 10));
        s.stage(rect(0, 0, 20, 20));
        s.request_swap(1).unwrap();
        s.stage(rect(0, 0, 30, 30));
        assert_eq!(s.complete(1), None);
        assert_eq!(s.visible(), 0);
        s.request_swap(2).unwrap();
        assert_eq!(s.complete(2), Some((0, 1)));
        assert_eq!(s.window(), Some(rect(0, 0, 30, 30)));
    }

    #[test]
    fn after_a_swap_the_old_slot_is_the_standby_and_must_be_staged_again() {
        let mut s = Slots::new();
        s.show(rect(0, 0, 10, 10));
        s.stage(rect(0, 0, 20, 20));
        s.request_swap(1).unwrap();
        s.complete(1);
        assert_eq!(s.standby(), 0);
        assert_eq!(s.request_swap(2), Err(Misuse::NotStaged));
        s.stage(rect(1, 1, 5, 5));
        assert_eq!(s.rect(0), Some(rect(1, 1, 5, 5)));
        s.request_swap(2).unwrap();
        assert_eq!(s.complete(2), Some((1, 0)));
    }

    #[test]
    fn shortcut_area_follows_composition_in_physical_pixels_across_monitors() {
        use kinshoko_core::desktop::pin_area;

        let mut s = Slots::new();
        let first = rect(-1920, -100, 1000, 600);
        let content = rect(-1920, -40, 450, 300);
        let area = pin_area(content);
        s.set_key_area(0, Some(area));
        assert_eq!(s.key_area(false), None);
        s.show(first);
        assert_eq!(s.key_area(false), Some(rect(-1920, -48, 458, 316)));
        assert_eq!(s.key_area(true), None);
        let second = rect(-400, -100, 900, 700);
        let next = pin_area(rect(-300, 0, 600, 400));
        s.stage(second);
        s.set_key_area(1, Some(next));
        s.request_swap(1).unwrap();
        assert_eq!(s.key_area(false), area.intersect(&first));
        s.complete(1);
        assert_eq!(s.key_area(false), Some(next));
        s.set_key_area(1, None);
        assert_eq!(s.key_area(false), None);
    }

    #[test]
    fn a_different_receipt_cannot_present_staged_pixels() {
        let mut s = Slots::new();
        s.stage(rect(0, 0, 20, 20));
        s.request_swap(7).unwrap();
        assert_eq!(s.complete(8), None);
        assert_eq!(s.pending(), Some(7));
    }

    #[test]
    fn cancelled_swap_never_completes() {
        let mut s = Slots::new();
        s.show(rect(0, 0, 10, 10));
        s.stage(rect(0, 0, 20, 20));
        s.request_swap(1).unwrap();
        s.cancel_swap();
        assert_eq!(s.complete(1), None);
        assert_eq!(s.visible(), 0);
        assert_eq!(s.request_swap(2), Err(Misuse::NotStaged));
    }

    #[test]
    fn translate_while_a_swap_is_pending_moves_the_old_visible_slot() {
        let mut s = Slots::new();
        s.show(rect(0, 0, 10, 10));
        s.stage(rect(0, 0, 20, 20));
        s.request_swap(1).unwrap();
        s.translate(rect(3, 3, 10, 10)).unwrap();
        assert_eq!(s.rect(0), Some(rect(3, 3, 10, 10)));
        assert_eq!(s.pending(), Some(1));
    }
}
