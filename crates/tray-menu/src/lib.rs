//! The tray icon's right-click menu: one short-lived native window, drawn with Direct2D in software and
//! typeset with the app's own fonts. Nothing of it stays in memory once it closes, and it never starts a WebView.
//!
//! The shell says what the menu holds ([`Menu`]) and which icon was clicked; this crate owns how it looks,
//! where it opens, the keyboard, the screen reader tree and the motion. Domain rules stay with the shell.

#[cfg_attr(not(windows), expect(dead_code))]
mod icons;
#[cfg_attr(not(windows), expect(dead_code))]
mod layout;
#[cfg(windows)]
#[allow(unsafe_code)]
mod windows;

pub use layout::Edge;

/// Screen rectangle in physical pixels.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct Rect {
    pub left: i32,
    pub top: i32,
    pub right: i32,
    pub bottom: i32,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Icon {
    /// The app's keyhole bookmark.
    Mark,
    /// Take a screenshot, the same as the button in the main window.
    Scan,
    Pin,
    /// Pins slide to the screen edge, and back.
    Tuck,
    Untuck,
    Inbox,
    /// An arrow out of a door.
    Exit,
}

/// A number after the label. `fresh` marks something new since the artist last looked.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Count {
    pub value: u32,
    pub fresh: bool,
}

#[derive(Clone, Debug)]
pub struct Item<A> {
    pub action: A,
    pub icon: Option<Icon>,
    pub label: String,
    pub count: Option<Count>,
    /// The current shortcut, as the artist reads it.
    pub keys: Option<String>,
    pub enabled: bool,
}

/// What the menu holds, by role rather than by order: the layout decides which end faces the taskbar.
#[derive(Clone, Debug)]
pub struct Menu<A> {
    /// Opens the main window.
    pub open: Item<A>,
    /// The last row of the block that is about the app itself, a shade quieter.
    pub quit: Item<A>,
    /// Places to go inside the app. Often empty.
    pub places: Vec<Item<A>>,
    /// What the artist does on the desktop, in reading order. This block faces the taskbar.
    pub tools: Vec<Item<A>>,
}

/// Who keeps track of the open window, so that the app can close it when it shuts down.
pub trait Owner {
    /// The window exists and is about to show. `false` keeps it from showing.
    /// `WM_CANCELMODE` or `WM_CLOSE` posted to `window` closes the menu without a choice.
    fn opening(&self, window: isize) -> bool;
    /// The window is about to be destroyed.
    fn closing(&self);
}

/// Nobody has to close it from outside.
impl Owner for () {
    fn opening(&self, _: isize) -> bool {
        true
    }
    fn closing(&self) {}
}

/// Show the menu next to the tray icon `icon` and wait until it closes. Call it on a thread of its own, since it runs
/// a message loop, and open one menu at a time. The menu is off the screen before this returns, so a screenshot
/// taken next never shows it.
#[cfg(windows)]
pub fn popup<A: Copy>(menu: &Menu<A>, icon: Rect, owner: &impl Owner) -> Option<A> {
    windows::popup(menu, icon, owner)
}

/// Close the open menu, if any: a global shortcut did something and the menu's words may no longer be true.
#[cfg(windows)]
pub fn dismiss() {
    windows::dismiss();
}

#[cfg(not(windows))]
pub fn popup<A: Copy>(_: &Menu<A>, _: Rect, _: &impl Owner) -> Option<A> {
    None
}

#[cfg(not(windows))]
pub fn dismiss() {}
