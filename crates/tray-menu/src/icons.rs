//! Line icons on a 24 grid (the bookmark on 32), as absolute M / L / C / Z paths. Shapes come from the app itself:
//! Kubai Icons 0.31.1 (scan, pin, panel-right-close, panel-right-open, log-out), the rail's inbox tray
//! (`src/shell/RailIcons.tsx`), and the logo kit's keyhole bookmark. Each part may move a little while its row is pointed at.

use crate::Icon;

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Motion {
    Still,
    /// Goes there and comes back once, when the pointer arrives.
    Nudge(f32, f32),
}

impl Motion {
    /// Offset at `clock` (0 to 1) of the motion.
    pub fn at(self, clock: f32) -> (f32, f32) {
        match self {
            Motion::Still => (0.0, 0.0),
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

use Motion::{Nudge, Still};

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
        Icon::Scan => (
            24.0,
            const {
                &[
                    line("M3 9L3 7C3 4.791 4.791 3 7 3L9 3", Nudge(1.6, 1.6)),
                    line("M15 3L17 3C19.209 3 21 4.791 21 7L21 9", Nudge(-1.6, 1.6)),
                    line(
                        "M21 15L21 17C21 19.209 19.209 21 17 21L15 21",
                        Nudge(-1.6, -1.6),
                    ),
                    line("M9 21L7 21C4.791 21 3 19.209 3 17L3 15", Nudge(1.6, -1.6)),
                    line(
                        "M8 8.8C8 8.057 8 7.586 8.293 7.293C8.586 7 9.057 7 9.8 7L14.2 7C14.943 7 15.414 7 15.707 7.293C16 7.586 16 8.057 16 8.8L16 15.2C16 15.943 16 16.414 15.707 16.707C15.414 17 14.943 17 14.2 17L9.8 17C9.057 17 8.586 17 8.293 16.707C8 16.414 8 15.943 8 15.2Z",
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
        Icon::Exit => (
            24.0,
            const {
                &[
                    line(
                        "M11 3L7.5 3C5.567 3 4 4.567 4 6.5L4 17.5C4 19.433 5.567 21 7.5 21L11 21",
                        Still,
                    ),
                    line("M10 12L22 12M16.5 6.5L22 12L16.5 17.5", Nudge(1.6, 0.0)),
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
        Icon::Scan,
        Icon::Pin,
        Icon::Tuck,
        Icon::Untuck,
        Icon::Inbox,
        Icon::Exit,
    ] {
        for part in parts(icon).1 {
            assert!(matches!(segments(part.path)[0], Seg::Move(_)));
            for t in [0.0, 1.0] {
                let (x, y) = part.motion.at(t);
                assert!(
                    x.abs() < 1e-5 && y.abs() < 1e-5,
                    "{icon:?} ends where it began"
                );
            }
        }
    }
}
