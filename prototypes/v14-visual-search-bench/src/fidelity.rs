pub mod profiles {
    pub(crate) fn srgb_eotf(v: f32) -> f32 {
        if v <= 0.04045 {
            v / 12.92
        } else {
            ((v + 0.055) / 1.055).powf(2.4)
        }
    }

    pub(crate) fn srgb_oetf(l: f32) -> f32 {
        if l <= 0.003_130_8 {
            l * 12.92
        } else {
            1.055 * l.powf(1.0 / 2.4) - 0.055
        }
    }
}
pub mod render {
    pub struct ColourSample {
        pub points: image::Rgba32FImage,
        pub average: image::Rgba32FImage,
    }
}
