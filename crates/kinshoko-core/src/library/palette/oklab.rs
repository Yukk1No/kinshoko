//! D65 下的 OKLab。亮度用 Ottosson 的 L_r（参考白为 1）：原来的 L 把近黑的一小段拉得很长，
//! 压缩噪点里的 #000000 与 #0a0a0a 会差得像两种颜色。
//! <https://bottosson.github.io/posts/colorpicker/#intermission---a-new-lightness-estimate-for-oklab>

use crate::fidelity::profiles::{srgb_eotf, srgb_oetf};

/// 定点单位：1.0 记作 10000。L_r 在 0～1，sRGB 内的 a、b 在 ±0.4 以内，都放得进 i16。
const FIXED: f32 = 10_000.0;

#[derive(Debug, Clone, Copy, PartialEq)]
pub(super) struct Oklab {
    pub l: f32,
    pub a: f32,
    pub b: f32,
}

impl Oklab {
    /// 线性 sRGB（D65）→ OKLab。
    pub fn from_linear([r, g, b]: [f32; 3]) -> Oklab {
        let l = (0.412_221_46 * r + 0.536_332_55 * g + 0.051_445_995 * b).cbrt();
        let m = (0.211_903_5 * r + 0.680_699_5 * g + 0.107_396_96 * b).cbrt();
        let s = (0.088_302_46 * r + 0.281_718_85 * g + 0.629_978_7 * b).cbrt();
        Oklab {
            l: toe(0.210_454_26 * l + 0.793_617_8 * m - 0.004_072_047 * s),
            a: 1.977_998_5 * l - 2.428_592_2 * m + 0.450_593_7 * s,
            b: 0.025_904_037 * l + 0.782_771_77 * m - 0.808_675_77 * s,
        }
    }

    pub fn from_rgb(rgb: [u8; 3]) -> Oklab {
        static LINEAR: std::sync::LazyLock<[f32; 256]> =
            std::sync::LazyLock::new(|| std::array::from_fn(|i| srgb_eotf(i as f32 / 255.0)));
        Oklab::from_linear(rgb.map(|v| LINEAR[usize::from(v)]))
    }

    pub fn chroma(self) -> f32 {
        self.a.hypot(self.b)
    }

    /// 四舍五入成定点的 `[l, a, b]`。
    pub fn fixed(self) -> [i16; 3] {
        [self.l, self.a, self.b].map(|v| (v * FIXED).round() as i16)
    }

    pub fn from_fixed(fixed: [i16; 3]) -> Oklab {
        let [l, a, b] = fixed.map(|v| f32::from(v) / FIXED);
        Oklab { l, a, b }
    }
}

/// 线性 sRGB → 编码值，0～255，不取整。
pub(super) fn encoded(linear: [f32; 3]) -> [f32; 3] {
    linear.map(|v| srgb_oetf(v) * 255.0)
}

/// L → L_r。
fn toe(l: f32) -> f32 {
    const K1: f32 = 0.206;
    const K2: f32 = 0.03;
    const K3: f32 = (1.0 + K1) / (1.0 + K2);
    let t = K3 * l - K1;
    0.5 * (t + (t * t + 4.0 * K2 * K3 * l).sqrt())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn known_colours_land_on_their_published_coordinates() {
        // CSS Color 4 的 sRGB 原色在 OKLab 里的坐标；这里的亮度再经过 L_r。
        for (rgb, l, a, b) in [
            ([255, 255, 255], 1.0, 0.0, 0.0),
            ([0, 0, 0], 0.0, 0.0, 0.0),
            ([255, 0, 0], 0.627_96, 0.224_86, 0.125_85),
            ([0, 255, 0], 0.866_44, -0.233_89, 0.179_5),
            ([0, 0, 255], 0.452_01, -0.032_46, -0.311_53),
        ] {
            let got = Oklab::from_rgb(rgb);
            let want = Oklab { l: toe(l), a, b };
            for (g, w) in [(got.l, want.l), (got.a, want.a), (got.b, want.b)] {
                assert!((g - w).abs() < 2e-4, "{rgb:?}: {got:?} vs {want:?}");
            }
        }
    }

    #[test]
    fn near_black_noise_stays_close_to_black() {
        assert!(Oklab::from_rgb([10; 3]).l < 0.06);
        assert!((toe(1.0) - 1.0).abs() < 1e-5);
    }

    #[test]
    fn fixed_greys_remain_neutral_and_strictly_ordered() {
        let mut previous = -1;
        for grey in 0..=255 {
            let lab = Oklab::from_rgb([grey; 3]);
            let [l, a, b] = lab.fixed();
            assert_eq!([a, b], [0, 0], "grey {grey}");
            assert!(l > previous, "grey {grey}");
            assert!((Oklab::from_fixed([l, a, b]).l - lab.l).abs() <= 0.000_050_1);
            previous = l;
        }
    }

    #[test]
    fn every_srgb_corner_fits_the_fixed_point_range() {
        for i in 0..8u8 {
            let rgb = [i & 1, i >> 1 & 1, i >> 2 & 1].map(|v| v * 255);
            let lab = Oklab::from_rgb(rgb);
            let back = Oklab::from_fixed(lab.fixed());
            assert!((back.l - lab.l).abs() < 1e-4);
            assert!((back.a - lab.a).abs() < 1e-4);
            assert!((back.b - lab.b).abs() < 1e-4);
        }
    }
}
