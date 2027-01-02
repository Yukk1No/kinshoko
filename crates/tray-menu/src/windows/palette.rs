//! Colours, copied by name from `src/styles/tokens.css`. Day and night follow the system's app theme, like the rest of
//! the interface; a high contrast theme supplies its own.

use windows::Win32::Graphics::Direct2D::Common::D2D1_COLOR_F;
use windows::Win32::Graphics::Gdi::{
    COLOR_GRAYTEXT, COLOR_HIGHLIGHT, COLOR_HIGHLIGHTTEXT, COLOR_MENU, COLOR_MENUTEXT, GetSysColor,
    SYS_COLOR_INDEX,
};
use windows::Win32::System::Registry::{HKEY_CURRENT_USER, RRF_RT_REG_DWORD, RegGetValueW};
use windows::Win32::UI::Accessibility::{HCF_HIGHCONTRASTON, HIGHCONTRASTW};
use windows::Win32::UI::WindowsAndMessaging::{
    SPI_GETHIGHCONTRAST, SYSTEM_PARAMETERS_INFO_UPDATE_FLAGS, SystemParametersInfoW,
};
use windows::core::w;

pub type Color = D2D1_COLOR_F;

const fn rgba(hex: u32, a: f32) -> Color {
    Color {
        r: ((hex >> 16) & 255) as f32 / 255.0,
        g: ((hex >> 8) & 255) as f32 / 255.0,
        b: (hex & 255) as f32 / 255.0,
        a,
    }
}

/// One layer of a shadow: offset down, blur, spread, as in CSS.
#[derive(Clone, Copy)]
pub struct Drop {
    pub y: f32,
    pub blur: f32,
    pub spread: f32,
    pub color: Color,
}

pub struct Palette {
    pub paper: Color,
    /// Light falling on the top edge; only visible at night, where the paper is darker than its surroundings.
    pub edge: Color,
    pub rule: Color,
    pub ink: Color,
    pub ink_2: Color,
    /// Label and icon of a row that cannot be used.
    pub faint: Color,
    pub hover: Color,
    pub press: Color,
    /// Label on a pointed-at row; differs from `ink` only in high contrast.
    pub hot_ink: Color,
    /// Icon on a pointed-at row.
    pub accent: Color,
    pub pill: Color,
    pub pill_ink: Color,
    pub ring: Color,
    pub shadow: Option<[Drop; 2]>,
}

const DAY: Palette = Palette {
    paper: rgba(0xfffdf8, 1.0),
    edge: rgba(0x2d2620, 0.10),
    rule: rgba(0x2d2620, 0.09),
    ink: rgba(0x2b2747, 1.0),
    ink_2: rgba(0x5b5773, 1.0),
    faint: rgba(0x2b2747, 0.46),
    hover: rgba(0xe0768f, 0.12),
    press: rgba(0xe0768f, 0.20),
    hot_ink: rgba(0x2b2747, 1.0),
    accent: rgba(0xa63a55, 1.0),
    pill: rgba(0xe0768f, 0.16),
    pill_ink: rgba(0xa63a55, 1.0),
    ring: rgba(0xc95373, 1.0),
    shadow: Some([
        Drop {
            y: 4.0,
            blur: 12.0,
            spread: -2.0,
            color: rgba(0x2b2747, 0.10),
        },
        Drop {
            y: 14.0,
            blur: 32.0,
            spread: -4.0,
            color: rgba(0x2b2747, 0.20),
        },
    ]),
};

const NIGHT: Palette = Palette {
    paper: rgba(0x252336, 1.0),
    edge: rgba(0xf4ecdc, 0.10),
    rule: rgba(0xf4ecdc, 0.08),
    ink: rgba(0xf4ecdc, 1.0),
    ink_2: rgba(0xc8c0b2, 1.0),
    faint: rgba(0xf4ecdc, 0.42),
    hover: rgba(0xe3b34f, 0.12),
    press: rgba(0xe3b34f, 0.20),
    hot_ink: rgba(0xf4ecdc, 1.0),
    accent: rgba(0xe9c26e, 1.0),
    pill: rgba(0xe3b34f, 0.16),
    pill_ink: rgba(0xe9c26e, 1.0),
    ring: rgba(0xe3b34f, 1.0),
    shadow: Some([
        Drop {
            y: 4.0,
            blur: 12.0,
            spread: -2.0,
            color: rgba(0x000000, 0.32),
        },
        Drop {
            y: 14.0,
            blur: 32.0,
            spread: -4.0,
            color: rgba(0x000000, 0.46),
        },
    ]),
};

pub fn current() -> Palette {
    if high_contrast() {
        return contrast();
    }
    if night() { NIGHT } else { DAY }
}

fn night() -> bool {
    let (mut value, mut size) = (1u32, 4u32);
    // SAFETY: `value` is a DWORD and `size` its length; RRF_RT_REG_DWORD rejects any other type.
    let read = unsafe {
        RegGetValueW(
            HKEY_CURRENT_USER,
            w!(r"Software\Microsoft\Windows\CurrentVersion\Themes\Personalize"),
            w!("AppsUseLightTheme"),
            RRF_RT_REG_DWORD,
            None,
            Some((&raw mut value).cast()),
            Some(&mut size),
        )
    };
    read.is_ok() && value == 0
}

fn high_contrast() -> bool {
    let size = size_of::<HIGHCONTRASTW>() as u32;
    let mut hc = HIGHCONTRASTW {
        cbSize: size,
        ..Default::default()
    };
    // SAFETY: `hc` is a correctly sized HIGHCONTRASTW.
    let read = unsafe {
        SystemParametersInfoW(
            SPI_GETHIGHCONTRAST,
            size,
            Some((&raw mut hc).cast()),
            SYSTEM_PARAMETERS_INFO_UPDATE_FLAGS(0),
        )
    };
    read.is_ok() && hc.dwFlags.contains(HCF_HIGHCONTRASTON)
}

fn contrast() -> Palette {
    let sys = |i: SYS_COLOR_INDEX| {
        // SAFETY: no pointers.
        let c = unsafe { GetSysColor(i) };
        rgba((c & 255) << 16 | (c & 0xff00) | (c >> 16) & 255, 1.0)
    };
    let (ink, hot, on_hot) = (
        sys(COLOR_MENUTEXT),
        sys(COLOR_HIGHLIGHT),
        sys(COLOR_HIGHLIGHTTEXT),
    );
    Palette {
        paper: sys(COLOR_MENU),
        edge: ink,
        rule: ink,
        ink,
        ink_2: ink,
        faint: sys(COLOR_GRAYTEXT),
        hover: hot,
        press: hot,
        hot_ink: on_hot,
        accent: on_hot,
        pill: hot,
        pill_ink: on_hot,
        ring: ink,
        shadow: None,
    }
}
