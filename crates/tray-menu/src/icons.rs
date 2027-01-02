//! Line icons on a 24 grid (the bookmark on 32), as absolute M / L / C / Z paths. Shapes come from the app itself:
//! Kubai Icons 0.31.1 (pin, panel-right-close, panel-right-open, inbox tray of `src/shell/RailIcons.tsx`), the rail's
//! viewfinder, and the logo kit's keyhole bookmark. Each part may move a little while its row is pointed at.

use crate::Icon;

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Motion {
    Still,
    /// Goes there and stays while the row is lit.
    Hold(f32, f32),
    /// Goes there and comes back once.
    Nudge(f32, f32),
}

impl Motion {
    /// Offset when the row is lit by `heat` and its hover began `clock` ago, both 0 to 1.
    pub fn at(self, heat: f32, clock: f32) -> (f32, f32) {
        match self {
            Motion::Still => (0.0, 0.0),
            Motion::Hold(x, y) => (x * heat, y * heat),
            Motion::Nudge(x, y) => {
                let k = (clock * std::f32::consts::PI).sin();
                (x * k, y * k)
            }
        }
    }
}

#[derive(Clone, Copy, Debug)]
pub struct Part {
    pub path: &'static str,
    pub fill: bool,
    pub motion: Motion,
}

const fn line(path: &'static str, motion: Motion) -> Part {
    Part {
        path,
        fill: false,
        motion,
    }
}
const fn solid(path: &'static str, motion: Motion) -> Part {
    Part {
        path,
        fill: true,
        motion,
    }
}

use Motion::{Hold, Nudge, Still};

const PANEL: &str = "M2 9.85C2 7.435 2 5.904 2.952 4.952C3.904 4 5.435 4 7.85 4L16.15 4C18.565 4 20.096 4 21.048 4.952C22 5.904 22 7.435 22 9.85L22 14.15C22 16.565 22 18.096 21.048 19.048C20.096 20 18.565 20 16.15 20L7.85 20C5.435 20 3.904 20 2.952 19.048C2 18.096 2 16.565 2 14.15Z";
const DOOR: &str = "M15 5L15 19";

/// Grid size and parts.
pub fn parts(icon: Icon) -> (f32, &'static [Part]) {
    match icon {
        Icon::Mark => (
            32.0,
            const {
                &[solid(
                    "M12 6L20 6C21.105 6 22 6.895 22 8L22 27L16 22.5L10 27L10 8C10 6.895 10.895 6 12 6ZM14.8 15.75C13.498 15.182 12.773 13.778 13.063 12.388C13.354 10.997 14.579 10 16 10C17.421 10 18.646 10.997 18.937 12.388C19.227 13.778 18.502 15.182 17.2 15.75L18 19.5L14 19.5L14.8 15.75Z",
                    Still,
                )]
            },
        ),
        Icon::Viewfinder => (
            24.0,
            const {
                &[
                    line("M2 6.5L2 4C2 2.895 2.895 2 4 2L6.5 2", Hold(1.4, 1.4)),
                    line(
                        "M17.5 2L20 2C21.105 2 22 2.895 22 4L22 6.5",
                        Hold(-1.4, 1.4),
                    ),
                    line(
                        "M22 17.5L22 20C22 21.105 21.105 22 20 22L17.5 22",
                        Hold(-1.4, -1.4),
                    ),
                    line(
                        "M6.5 22L4 22C2.895 22 2 21.105 2 20L2 17.5",
                        Hold(1.4, -1.4),
                    ),
                    line(
                        "M8.15 15.85L11.45 12.55L13.65 14.75L15.3 13.1L16.95 14.75",
                        Still,
                    ),
                    solid(
                        "M13.43 9.25C13.43 8.521 14.021 7.93 14.75 7.93C15.479 7.93 16.07 8.521 16.07 9.25C16.07 9.979 15.479 10.57 14.75 10.57C14.021 10.57 13.43 9.979 13.43 9.25Z",
                        Still,
                    ),
                ]
            },
        ),
        Icon::Pin => (
            24.0,
            const {
                &[
                    line("M12 17L12 22", Nudge(0.0, -2.4)),
                    line(
                        "M7 4.25C7 3.321 7 2.732 7.366 2.366C7.732 2 8.321 2 9.25 2L14.75 2C15.679 2 16.268 2 16.634 2.366C17 2.732 17 3.321 17 4.25L17 5.65C17 6.207 17 6.561 16.78 6.78C16.561 7 16.207 7 15.65 7L15 7L15 11L19.429 14.543C19.524 14.619 19.763 14.811 19.882 15.057C20 15.303 20 15.61 20 15.732C20 15.943 20 16.414 19.707 16.707C19.414 17 18.943 17 18.732 17L5.268 17C5.057 17 4.586 17 4.293 16.707C4 16.414 4 15.943 4 15.732C4 15.61 4 15.303 4.118 15.057C4.237 14.811 4.476 14.619 4.571 14.543L9 11L9 7L8.35 7C7.793 7 7.439 7 7.22 6.78C7 6.561 7 6.207 7 5.65Z",
                        Nudge(0.0, -2.4),
                    ),
                ]
            },
        ),
        Icon::Tuck => (
            24.0,
            const {
                &[
                    line(PANEL, Still),
                    line(DOOR, Still),
                    line("M7 15L10 12L7 9", Nudge(2.0, 0.0)),
                ]
            },
        ),
        Icon::Untuck => (
            24.0,
            const {
                &[
                    line(PANEL, Still),
                    line(DOOR, Still),
                    line("M10 9L7 12L10 15", Nudge(-2.0, 0.0)),
                ]
            },
        ),
        Icon::Inbox => (
            24.0,
            const {
                &[
                    line(
                        "M5.45 5.11L2 12L2 18C2 19.105 2.895 20 4 20L20 20C21.105 20 22 19.105 22 18L22 12L18.55 5.11C18.212 4.43 17.519 4 16.76 4L7.24 4C6.481 4 5.788 4.43 5.45 5.11Z",
                        Still,
                    ),
                    line("M22 12L16 12L14 15L10 15L8 12L2 12", Nudge(0.0, 1.4)),
                ]
            },
        ),
    }
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Seg {
    Move([f32; 2]),
    Line([f32; 2]),
    Curve([f32; 6]),
    Close,
}

/// Reads the four commands the constants above use.
pub fn segments(path: &str) -> Vec<Seg> {
    let mut out = Vec::new();
    let starts: Vec<usize> = path
        .match_indices(|c: char| c.is_ascii_uppercase())
        .map(|(i, _)| i)
        .collect();
    for (n, &i) in starts.iter().enumerate() {
        let end = starts.get(n + 1).copied().unwrap_or(path.len());
        let v: Vec<f32> = path[i + 1..end]
            .split_whitespace()
            .filter_map(|s| s.parse().ok())
            .collect();
        out.push(match (&path[i..=i], v.as_slice()) {
            ("M", &[x, y]) => Seg::Move([x, y]),
            ("L", &[x, y]) => Seg::Line([x, y]),
            ("C", &[a, b, c, d, e, f]) => Seg::Curve([a, b, c, d, e, f]),
            ("Z", []) => Seg::Close,
            _ => unreachable!("icon path"),
        });
    }
    out
}

#[test]
fn every_icon_parses_and_rests_where_it_was_drawn() {
    for icon in [
        Icon::Mark,
        Icon::Viewfinder,
        Icon::Pin,
        Icon::Tuck,
        Icon::Untuck,
        Icon::Inbox,
    ] {
        for part in parts(icon).1 {
            assert!(matches!(segments(part.path)[0], Seg::Move(_)));
            assert_eq!(part.motion.at(0.0, 1.0).0.round(), 0.0);
        }
    }
    let (x, y) = Nudge(2.0, 0.0).at(1.0, 1.0);
    assert!(x.abs() < 1e-5 && y == 0.0, "a nudge ends where it began");
}
