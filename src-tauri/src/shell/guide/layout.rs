// Physical desktop coordinates (left, top, width, height).
pub type Rect = [i32; 4];
// On first show only. Move up before shrinking, preserving the configured
// 480 logical pixel minimum. Subsequent user moves never resize main.
pub fn reserve(work: Rect, scale: f64, main: Rect) -> Rect {
    let [_, y, _, h] = work;
    let [left, top, width, height] = main;
    let [_, _, _, strip] = layout(work, scale, main, false);
    let free = h - strip - (8. * scale).round() as i32 - (10. * scale).round() as i32;
    let height = height.min(free.max((480. * scale).round() as i32));
    [left, top.min(y + free - height).max(y), width, height]
}

pub fn layout(
    [x, y, w, h]: Rect,
    scale: f64,
    [left, top, _, height]: Rect,
    maximized: bool,
) -> Rect {
    let px = |logical: f64| (logical * scale).round() as i32;
    let edge = px(8.).min(w / 2).min(h / 2);
    let width = px(640.).min(w - 2 * edge);
    let strip = px(if h < px(640.) { 62. } else { 108. }).min(h - 2 * edge);
    let x0 = if maximized {
        x + (w - width) / 2
    } else {
        left.clamp(x + edge, x + w - edge - width)
    };
    let y0 = (top + height + px(10.)).clamp(y + edge, y + h - edge - strip);
    [x0, y0, width, strip]
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn follows_main_in_physical_pixels_on_either_display() {
        for (scale, left, bottom, expected) in [
            (1.0, 40, 780, [40, 790, 640, 108]),
            (1.25, 50, 975, [50, 988, 800, 135]),
            (1.5, 60, 1170, [60, 1185, 960, 162]),
        ] {
            for origin in [0, -1920] {
                let mut want = expected;
                want[0] += origin;
                assert_eq!(
                    layout(
                        [origin, 0, 1920, 1400],
                        scale,
                        [origin + left, 20, 1200, bottom - 20],
                        false
                    ),
                    want
                );
            }
        }
    }
    #[test]
    fn dragged_low_or_maximized_keeps_the_strip_in_the_work_area() {
        let work = [-1280, 40, 1280, 960];
        assert_eq!(
            layout(work, 1.25, [-180, 400, 900, 550], false),
            [-810, 855, 800, 135]
        );
        assert_eq!(layout(work, 1.25, work, true), [-1040, 855, 800, 135]);
        assert_eq!(
            layout([0, 0, 600, 560], 1., [-90, -40, 800, 650], false),
            [8, 490, 584, 62]
        );
    }
    #[test]
    fn reserve_only_the_missing_room_and_respect_the_minimum() {
        let work = [0, 0, 1280, 760];
        assert_eq!(reserve(work, 1., [120, 70, 900, 650]), [120, 0, 900, 634]);
        assert_eq!(reserve(work, 1., [20, 200, 900, 500]), [20, 134, 900, 500]);
        assert_eq!(reserve(work, 1., [30, 20, 800, 500]), [30, 20, 800, 500]);
        assert_eq!(
            reserve([0, 0, 800, 540], 1., [0, 0, 800, 500]),
            [0, 0, 800, 480]
        );
    }
}
