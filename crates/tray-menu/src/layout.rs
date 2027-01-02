//! Sizes and places, in DIPs (1 DIP is 1 px at 100%). Pure, so every taskbar edge is tested without Windows.

use crate::{Item, Menu, Rect};

pub const PAD: f32 = 6.0;
pub const ROW: f32 = 40.0;
/// The row with the app's name is a little taller: it is the menu's title as well as its first choice.
pub const TITLE: f32 = 44.0;
/// Space a divider takes, line included.
pub const DIVIDER: f32 = 13.0;
pub const RADIUS: f32 = 14.0;
pub const ROW_RADIUS: f32 = RADIUS - PAD;
pub const ICON: f32 = 20.0;
/// From a row's left edge to its icon, and from the icon to the label.
pub const ICON_LEFT: f32 = 12.0;
pub const LABEL_LEFT: f32 = ICON_LEFT + ICON + 12.0;
pub const KEYS_RIGHT: f32 = 14.0;
/// Least room between a label and its shortcut, so the two columns never read as one line of text.
const KEYS_GAP: f32 = 28.0;
pub const COUNT_GAP: f32 = 8.0;
/// The quit label ends on the same line as the shortcuts below it: `QUIT_PAD + QUIT_INSET == KEYS_RIGHT`.
pub const QUIT_PAD: f32 = 10.0;
pub const QUIT_INSET: f32 = 4.0;
const MIN_WIDTH: f32 = 264.0;
const MAX_WIDTH: f32 = 380.0;
/// Windows 11 flyouts float this far from the taskbar and the screen edge.
const FLOAT: f32 = 12.0;
/// An icon in the overflow flyout has no taskbar next to it; the menu sits closer.
const NEAR: f32 = 8.0;

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Area {
    pub x: f32,
    pub y: f32,
    pub w: f32,
    pub h: f32,
}

impl Area {
    pub fn holds(&self, x: f32, y: f32) -> bool {
        x >= self.x && x < self.x + self.w && y >= self.y && y < self.y + self.h
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Role {
    Open,
    Quit,
    Place(usize),
    Tool(usize),
}

impl Role {
    pub fn item<'a, A>(&self, menu: &'a Menu<A>) -> &'a Item<A> {
        match *self {
            Role::Open => &menu.open,
            Role::Quit => &menu.quit,
            Role::Place(i) => &menu.places[i],
            Role::Tool(i) => &menu.tools[i],
        }
    }
}

#[derive(Clone, Copy, Debug)]
pub struct Cell {
    pub role: Role,
    pub area: Area,
}

#[derive(Clone, Debug)]
pub struct Layout {
    pub width: f32,
    pub height: f32,
    /// In reading order, which is also the keyboard's and the screen reader's.
    pub cells: Vec<Cell>,
    /// Centre line of each divider.
    pub dividers: Vec<f32>,
}

/// Measured text widths of one item: label, count, shortcut. Missing parts are zero.
#[derive(Clone, Copy, Debug, Default)]
pub struct Widths {
    pub label: f32,
    pub count: f32,
    pub keys: f32,
}

/// `tools_last`: the taskbar is below (or beside) the menu, so the tools go to the bottom, where the pointer is.
pub fn arrange<A>(menu: &Menu<A>, tools_last: bool, measure: impl Fn(Role) -> Widths) -> Layout {
    let places = (0..menu.places.len()).map(Role::Place);
    let tools = (0..menu.tools.len()).map(Role::Tool);
    let row = |w: Widths| {
        let count = if w.count > 0.0 {
            COUNT_GAP + w.count
        } else {
            0.0
        };
        let keys = if w.keys > 0.0 { KEYS_GAP + w.keys } else { 0.0 };
        LABEL_LEFT + w.label + count + keys + KEYS_RIGHT
    };
    let quit = measure(Role::Quit).label + 2.0 * QUIT_PAD;
    let inner = places
        .clone()
        .chain(tools.clone())
        .map(|r| row(measure(r)))
        .chain([LABEL_LEFT + measure(Role::Open).label + KEYS_GAP + quit + QUIT_INSET])
        .fold(0.0, f32::max);
    let width = (inner + 2.0 * PAD).ceil().clamp(MIN_WIDTH, MAX_WIDTH);

    let mut y = PAD;
    let mut cells = Vec::new();
    let mut dividers = Vec::new();
    let line = |role, h: f32, y: &mut f32, cells: &mut Vec<Cell>| {
        cells.push(Cell {
            role,
            area: Area {
                x: PAD,
                y: *y,
                w: width - 2.0 * PAD,
                h,
            },
        });
        *y += h;
    };
    let title = |y: &mut f32, cells: &mut Vec<Cell>| {
        let (top, right) = (*y, width - PAD);
        line(Role::Open, TITLE, y, cells);
        cells.push(Cell {
            role: Role::Quit,
            area: Area {
                x: right - QUIT_INSET - quit,
                y: top + QUIT_INSET,
                w: quit,
                h: TITLE - 2.0 * QUIT_INSET,
            },
        });
    };
    if tools_last {
        title(&mut y, &mut cells);
        places.for_each(|r| line(r, ROW, &mut y, &mut cells));
        dividers.push(y + DIVIDER / 2.0);
        y += DIVIDER;
        tools.for_each(|r| line(r, ROW, &mut y, &mut cells));
    } else {
        tools.for_each(|r| line(r, ROW, &mut y, &mut cells));
        dividers.push(y + DIVIDER / 2.0);
        y += DIVIDER;
        places.for_each(|r| line(r, ROW, &mut y, &mut cells));
        title(&mut y, &mut cells);
    }
    Layout {
        width,
        height: y + PAD,
        cells,
        dividers,
    }
}

impl Layout {
    /// The quit button lies on top of the open row, so it is asked first.
    pub fn hit(&self, x: f32, y: f32) -> Option<usize> {
        let quit = self
            .cells
            .iter()
            .position(|c| c.role == Role::Quit && c.area.holds(x, y));
        quit.or_else(|| self.cells.iter().position(|c| c.area.holds(x, y)))
    }

    /// The cell a key press moves to. Rows that cannot be used are still visited, as in any Windows menu, so the
    /// reason in their label can be read out.
    pub fn step(&self, from: Option<usize>, key: Step) -> usize {
        let last = self.cells.len() - 1;
        match (key, from) {
            (Step::First, _) | (Step::Next, None) => 0,
            (Step::Last, _) | (Step::Back, None) => last,
            (Step::Next, Some(i)) => {
                if i == last {
                    0
                } else {
                    i + 1
                }
            }
            (Step::Back, Some(i)) => {
                if i == 0 {
                    last
                } else {
                    i - 1
                }
            }
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Step {
    Next,
    Back,
    First,
    Last,
}

/// The screen edge the tray icon belongs to.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Edge {
    Bottom,
    Top,
    Left,
    Right,
}

/// The taskbar takes its strip out of the work area. With auto-hide, or for an icon in the overflow flyout of a screen
/// without that strip, the nearest edge decides; the corner belongs to a horizontal taskbar.
pub fn edge(icon: Rect, screen: Rect, work: Rect) -> Edge {
    let strips = [
        (Edge::Bottom, screen.bottom - work.bottom),
        (Edge::Top, work.top - screen.top),
        (Edge::Left, work.left - screen.left),
        (Edge::Right, screen.right - work.right),
    ];
    let (x, y) = ((icon.left + icon.right) / 2, (icon.top + icon.bottom) / 2);
    let inside = |e| match e {
        Edge::Bottom => y >= work.bottom,
        Edge::Top => y < work.top,
        Edge::Left => x < work.left,
        Edge::Right => x >= work.right,
    };
    let strip = strips
        .iter()
        .find(|(e, s)| *s > 0 && inside(*e))
        .or_else(|| {
            strips
                .iter()
                .filter(|(_, s)| *s > 0)
                .max_by_key(|(_, s)| *s)
        });
    if let Some((e, _)) = strip {
        return *e;
    }
    [
        (Edge::Bottom, screen.bottom - y),
        (Edge::Top, y - screen.top),
        (Edge::Left, x - screen.left),
        (Edge::Right, screen.right - x),
    ]
    .into_iter()
    .min_by_key(|(_, d)| *d)
    .map_or(Edge::Bottom, |(e, _)| e)
}

/// Top-left corner of a `w` × `h` panel (physical pixels): centred on the icon, floating off the taskbar, and always
/// wholly inside the work area.
pub fn place(icon: Rect, work: Rect, edge: Edge, (w, h): (i32, i32), scale: f32) -> (i32, i32) {
    let gap = (FLOAT * scale).round() as i32;
    let near = (NEAR * scale).round() as i32;
    let (cx, cy) = ((icon.left + icon.right) / 2, (icon.top + icon.bottom) / 2);
    let (x, y) = match edge {
        Edge::Bottom => (cx - w / 2, (work.bottom - gap).min(icon.top - near) - h),
        Edge::Top => (cx - w / 2, (work.top + gap).max(icon.bottom + near)),
        Edge::Left => ((work.left + gap).max(icon.right + near), cy - h / 2),
        Edge::Right => ((work.right - gap).min(icon.left - near) - w, cy - h / 2),
    };
    let fit = |v: i32, lo: i32, hi: i32| v.min(hi).max(lo);
    (
        fit(x, work.left + gap, work.right - gap - w),
        fit(y, work.top + gap, work.bottom - gap - h),
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::Count;

    fn item(action: &'static str) -> Item<&'static str> {
        Item {
            action,
            icon: None,
            label: action.into(),
            count: None,
            keys: None,
            enabled: true,
        }
    }
    fn menu(news: bool) -> Menu<&'static str> {
        Menu {
            open: item("open"),
            quit: item("quit"),
            places: if news {
                vec![Item {
                    count: Some(Count {
                        value: 12,
                        fresh: true,
                    }),
                    ..item("news")
                }]
            } else {
                vec![]
            },
            tools: ["capture", "clipboard", "toggle"].map(item).into(),
        }
    }
    fn order(news: bool, tools_last: bool) -> Vec<&'static str> {
        let m = menu(news);
        arrange(&m, tools_last, |_| Widths::default())
            .cells
            .iter()
            .map(|c| c.role.item(&m).action)
            .collect()
    }
    fn rect(left: i32, top: i32, right: i32, bottom: i32) -> Rect {
        Rect {
            left,
            top,
            right,
            bottom,
        }
    }

    #[test]
    fn the_tools_face_the_taskbar_and_keep_their_reading_order() {
        assert_eq!(
            order(true, true),
            ["open", "quit", "news", "capture", "clipboard", "toggle"]
        );
        assert_eq!(
            order(true, false),
            ["capture", "clipboard", "toggle", "news", "open", "quit"]
        );
        assert_eq!(
            order(false, true),
            ["open", "quit", "capture", "clipboard", "toggle"]
        );
    }

    #[test]
    fn a_long_shortcut_widens_the_menu_up_to_a_limit() {
        let width = |keys| {
            let measure = |role| match role {
                Role::Quit => Widths {
                    label: 28.0,
                    ..Default::default()
                },
                _ => Widths {
                    label: 98.0,
                    count: 0.0,
                    keys,
                },
            };
            arrange(&menu(false), true, measure).width
        };
        assert_eq!(width(14.0), MIN_WIDTH);
        assert!(width(120.0) > MIN_WIDTH);
        assert_eq!(width(900.0), MAX_WIDTH);
    }

    #[test]
    fn quit_wins_over_the_row_it_lies_on() {
        let l = arrange(&menu(false), true, |_| Widths {
            label: 28.0,
            ..Default::default()
        });
        let quit = l.cells[1].area;
        assert_eq!(l.hit(quit.x + 1.0, quit.y + 1.0), Some(1));
        assert_eq!(l.hit(quit.x - 1.0, quit.y + 1.0), Some(0));
        assert_eq!(l.hit(quit.x + 1.0, l.dividers[0]), None);
    }

    #[test]
    fn arrows_wrap_and_start_at_the_matching_end() {
        let l = arrange(&menu(false), true, |_| Widths::default());
        assert_eq!(l.step(None, Step::Next), 0);
        assert_eq!(l.step(None, Step::Back), 4);
        assert_eq!(l.step(Some(4), Step::Next), 0);
        assert_eq!(l.step(Some(0), Step::Back), 4);
    }

    #[test]
    fn the_menu_floats_off_a_taskbar_on_any_edge() {
        let screen = rect(0, 0, 1920, 1080);
        let size = (264, 190);
        for (icon, work, side, at) in [
            (
                rect(1700, 1040, 1724, 1072),
                rect(0, 0, 1920, 1032),
                Edge::Bottom,
                (1580, 830),
            ),
            (
                rect(1700, 8, 1724, 40),
                rect(0, 48, 1920, 1080),
                Edge::Top,
                (1580, 60),
            ),
            (
                rect(8, 1000, 40, 1024),
                rect(48, 0, 1920, 1080),
                Edge::Left,
                (60, 878),
            ),
            (
                rect(1880, 1000, 1912, 1024),
                rect(0, 0, 1872, 1080),
                Edge::Right,
                (1596, 878),
            ),
        ] {
            assert_eq!(edge(icon, screen, work), side);
            assert_eq!(place(icon, work, side, size, 1.0), at, "{side:?}");
        }
    }

    #[test]
    fn corner_overflow_auto_hide_and_a_second_screen() {
        // A screen to the left with negative coordinates at 200%; the icon sits in the corner.
        let (screen, work) = (rect(-3840, 0, 0, 2160), rect(-3840, 0, 0, 2064));
        let icon = rect(-60, 2080, -12, 2144);
        assert_eq!(edge(icon, screen, work), Edge::Bottom);
        assert_eq!(
            place(icon, work, Edge::Bottom, (528, 380), 2.0),
            (-552, 1660)
        );
        // An icon in the overflow flyout: above the icon itself.
        let work = rect(0, 0, 1920, 1032);
        let icon = rect(1600, 940, 1640, 980);
        assert_eq!(edge(icon, rect(0, 0, 1920, 1080), work), Edge::Bottom);
        assert_eq!(
            place(icon, work, Edge::Bottom, (264, 190), 1.0),
            (1488, 742)
        );
        // Auto-hide leaves no strip.
        let all = rect(0, 0, 1920, 1080);
        assert_eq!(edge(rect(1700, 1040, 1724, 1072), all, all), Edge::Bottom);
        assert_eq!(
            place(
                rect(1700, 1040, 1724, 1072),
                all,
                Edge::Bottom,
                (264, 190),
                1.0
            ),
            (1580, 842)
        );
    }
}
