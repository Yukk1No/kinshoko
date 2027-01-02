//! Direct2D in software onto a premultiplied bitmap for `UpdateLayeredWindow`: no GPU device to create or keep.

use windows::Win32::Foundation::{HWND, POINT, RECT, SIZE};
use windows::Win32::Graphics::Direct2D::Common::*;
use windows::Win32::Graphics::Direct2D::*;
use windows::Win32::Graphics::DirectWrite::*;
use windows::Win32::Graphics::Dxgi::Common::DXGI_FORMAT_B8G8R8A8_UNORM;
use windows::Win32::Graphics::Gdi::*;
use windows::Win32::UI::WindowsAndMessaging::{ULW_ALPHA, UpdateLayeredWindow};
use windows::core::{Interface, Result, w};
use windows_numerics::{Matrix3x2, Vector2};

use super::palette::{Color, Drop as Layer, Palette};
use crate::icons::{self, Seg};
use crate::layout::{self, Area, Layout, Role, Widths};
use crate::{Icon, Menu};

static HAN: &[u8] = include_bytes!("../../assets/han-500.ttf");
static LATIN: &[u8] = include_bytes!("../../assets/latin-400.ttf");
static LATIN_BOLDER: &[u8] = include_bytes!("../../assets/latin-500.ttf");

const LABEL: f32 = 14.0;
const SMALL: f32 = 12.0;
const LINE: f32 = 20.0;
const BASELINE: f32 = 15.0;
const STROKE: f32 = 1.75;
const PILL: f32 = 18.0;
const PILL_PAD: f32 = 7.0;
/// Room around the panel for the shadow.
pub const SPILL: f32 = 40.0;
const GRAIN: f32 = 2.0;

fn v(x: f32, y: f32) -> Vector2 {
    Vector2 { X: x, Y: y }
}

/// A bitmap a layered window shows.
pub struct Surface {
    dc: HDC,
    bitmap: HBITMAP,
    old: HGDIOBJ,
    pub size: (i32, i32),
}

impl Surface {
    pub fn new(width: i32, height: i32) -> Result<Surface> {
        let info = BITMAPINFO {
            bmiHeader: BITMAPINFOHEADER {
                biSize: size_of::<BITMAPINFOHEADER>() as u32,
                biWidth: width,
                biHeight: -height,
                biPlanes: 1,
                biBitCount: 32,
                ..Default::default()
            },
            ..Default::default()
        };
        // SAFETY: a fresh memory DC owns the DIB until `Drop` puts the old bitmap back and frees both.
        unsafe {
            let dc = CreateCompatibleDC(None);
            if dc.is_invalid() {
                return Err(windows::core::Error::from_thread());
            }
            let mut bits = std::ptr::null_mut();
            let bitmap = CreateDIBSection(Some(dc), &info, DIB_RGB_COLORS, &mut bits, None, 0)
                .inspect_err(|_| {
                    let _ = DeleteDC(dc);
                })?;
            let old = SelectObject(dc, bitmap.into());
            if old.is_invalid() {
                let error = windows::core::Error::from_thread();
                let _ = DeleteObject(bitmap.into());
                let _ = DeleteDC(dc);
                return Err(error);
            }
            Ok(Surface {
                dc,
                bitmap,
                old,
                size: (width, height),
            })
        }
    }

    /// Put the bitmap on screen at `at` with overall opacity `alpha`.
    pub fn present(&self, window: HWND, at: (i32, i32), alpha: f32) -> Result<()> {
        let blend = BLENDFUNCTION {
            BlendOp: AC_SRC_OVER as u8,
            BlendFlags: 0,
            SourceConstantAlpha: (alpha.clamp(0.0, 1.0) * 255.0).round() as u8,
            AlphaFormat: AC_SRC_ALPHA as u8,
        };
        let at = POINT { x: at.0, y: at.1 };
        let size = SIZE {
            cx: self.size.0,
            cy: self.size.1,
        };
        let from = POINT::default();
        // SAFETY: every pointer is to a local that outlives the call, and `dc` holds a 32-bit bitmap of `size`.
        unsafe {
            let _ = GdiFlush();
            UpdateLayeredWindow(
                window,
                None,
                Some(&at),
                Some(&size),
                Some(self.dc),
                Some(&from),
                Default::default(),
                Some(&blend),
                ULW_ALPHA,
            )
        }
    }
}

impl Drop for Surface {
    fn drop(&mut self) {
        // SAFETY: both objects were created in `new` and are not used after this.
        unsafe {
            SelectObject(self.dc, self.old);
            let _ = DeleteObject(self.bitmap.into());
            let _ = DeleteDC(self.dc);
        }
    }
}

struct Texts {
    label: IDWriteTextLayout,
    count: Option<IDWriteTextLayout>,
    keys: Option<IDWriteTextLayout>,
    widths: Widths,
}

struct Shape {
    geometry: ID2D1PathGeometry,
    fill: bool,
    motion: icons::Motion,
}

/// What changes from frame to frame.
pub struct View<'a> {
    /// Per cell: how lit the row is, and how far its icon's one-off motion has run.
    pub heat: &'a [f32],
    pub clock: &'a [f32],
    pub pressed: Option<usize>,
    /// The row the keyboard is on; it gets the focus ring.
    pub ring: Option<usize>,
}

/// Fonts are read from the executable itself. If that fails (Windows 10 before 1703), system fonts take over.
struct Fonts {
    factory: IDWriteFactory,
    own: Option<(IDWriteFontCollection, RegisteredLoader)>,
}

struct RegisteredLoader(IDWriteFactory5, IDWriteInMemoryFontFileLoader);

impl Drop for RegisteredLoader {
    fn drop(&mut self) {
        // SAFETY: paired even when constructing the font set or collection failed.
        unsafe {
            let _ = self.0.UnregisterFontFileLoader(&self.1);
        }
    }
}

impl Fonts {
    fn load() -> Result<Fonts> {
        // SAFETY: plain COM calls; the font bytes are 'static.
        unsafe {
            // Isolated: the in-memory loader and its fonts go away with this factory.
            let factory: IDWriteFactory = DWriteCreateFactory(DWRITE_FACTORY_TYPE_ISOLATED)?;
            let own = (|| {
                let five: IDWriteFactory5 = factory.cast()?;
                let loader = five.CreateInMemoryFontFileLoader()?;
                five.RegisterFontFileLoader(&loader)?;
                let registration = RegisteredLoader(five, loader);
                let RegisteredLoader(five, loader) = &registration;
                let set = five.CreateFontSetBuilder()?;
                for bytes in [HAN, LATIN, LATIN_BOLDER] {
                    let file = loader.CreateInMemoryFontFileReference(
                        five,
                        bytes.as_ptr().cast(),
                        bytes.len() as u32,
                        None,
                    )?;
                    set.AddFontFile(&file)?;
                }
                let fonts = five.CreateFontCollectionFromFontSet(&set.CreateFontSet()?)?;
                Result::Ok((fonts.cast()?, registration))
            })()
            .ok();
            Ok(Fonts { factory, own })
        }
    }

    fn lay(
        &self,
        text: &str,
        size: f32,
        weight: DWRITE_FONT_WEIGHT,
    ) -> Result<(IDWriteTextLayout, f32)> {
        let wide: Vec<u16> = text.encode_utf16().collect();
        let (latin, han) = match self.own {
            Some(_) => (w!("Kinshoko Menu Latin"), w!("Kinshoko Menu Han")),
            None => (w!("Segoe UI"), w!("Microsoft YaHei UI")),
        };
        // SAFETY: plain COM calls; ranges stay within `wide`.
        unsafe {
            let format = self.factory.CreateTextFormat(
                latin,
                self.own.as_ref().map(|o| &o.0),
                weight,
                DWRITE_FONT_STYLE_NORMAL,
                DWRITE_FONT_STRETCH_NORMAL,
                size,
                w!("zh-CN"),
            )?;
            format.SetWordWrapping(DWRITE_WORD_WRAPPING_NO_WRAP)?;
            format.SetLineSpacing(DWRITE_LINE_SPACING_METHOD_UNIFORM, LINE, BASELINE)?;
            let layout = self
                .factory
                .CreateTextLayout(&wide, &format, 4096.0, LINE)?;
            let mut from = 0;
            for (i, c) in wide.iter().chain([&0]).enumerate() {
                // CJK punctuation, ideographs and full-width forms.
                if matches!(*c, 0x2e80..=0x9fff | 0xff00..=0xffef) {
                    continue;
                }
                if i > from {
                    let range = DWRITE_TEXT_RANGE {
                        startPosition: from as u32,
                        length: (i - from) as u32,
                    };
                    layout.SetFontFamilyName(han, range)?;
                }
                from = i + 1;
            }
            // Every digit equally wide, so F1, F3 and F4 stand in a straight column.
            let digits = self.factory.CreateTypography()?;
            digits.AddFontFeature(DWRITE_FONT_FEATURE {
                nameTag: DWRITE_FONT_FEATURE_TAG_TABULAR_FIGURES,
                parameter: 1,
            })?;
            layout.SetTypography(
                &digits,
                DWRITE_TEXT_RANGE {
                    startPosition: 0,
                    length: wide.len() as u32,
                },
            )?;
            let mut m = DWRITE_TEXT_METRICS::default();
            layout.GetMetrics(&mut m)?;
            Ok((layout, m.widthIncludingTrailingWhitespace))
        }
    }
}

pub struct Painter {
    target: ID2D1DCRenderTarget,
    round: ID2D1StrokeStyle,
    texts: Vec<(Role, Texts)>,
    shapes: Vec<(Role, f32, Vec<Shape>)>,
    palette: Palette,
    pub layout: Layout,
    pub scale: f32,
    pub panel: Surface,
    _fonts: Fonts,
}

impl Painter {
    pub fn new<A>(
        menu: &Menu<A>,
        palette: Palette,
        tools_last: bool,
        scale: f32,
    ) -> Result<Painter> {
        let fonts = Fonts::load()?;
        let mut texts = Vec::new();
        let roles = [Role::Open, Role::Quit]
            .into_iter()
            .chain((0..menu.places.len()).map(Role::Place))
            .chain((0..menu.tools.len()).map(Role::Tool));
        for role in roles {
            let item = role.item(menu);
            let (label, label_width) = fonts.lay(&item.label, LABEL, DWRITE_FONT_WEIGHT_MEDIUM)?;
            let count = match item.count {
                Some(c) if c.fresh => {
                    let (l, w) =
                        fonts.lay(&c.value.to_string(), SMALL, DWRITE_FONT_WEIGHT_MEDIUM)?;
                    Some((l, (w + 2.0 * PILL_PAD).max(PILL)))
                }
                Some(c) => {
                    Some(fonts.lay(&c.value.to_string(), 13.0, DWRITE_FONT_WEIGHT_NORMAL)?)
                }
                None => None,
            };
            let keys = item
                .keys
                .as_deref()
                .map(|k| fonts.lay(k, SMALL, DWRITE_FONT_WEIGHT_NORMAL))
                .transpose()?;
            let widths = Widths {
                label: label_width,
                count: count.as_ref().map_or(0.0, |c| c.1),
                keys: keys.as_ref().map_or(0.0, |k| k.1),
            };
            texts.push((
                role,
                Texts {
                    label,
                    count: count.map(|c| c.0),
                    keys: keys.map(|k| k.0),
                    widths,
                },
            ));
        }
        let layout = layout::arrange(menu, tools_last, |role| {
            texts
                .iter()
                .find(|t| t.0 == role)
                .map_or(Widths::default(), |t| t.1.widths)
        });
        let px = |d: f32| (d * scale).round() as i32;
        let panel = Surface::new(px(layout.width), px(layout.height))?;
        // SAFETY: plain COM calls with valid locals.
        unsafe {
            let factory: ID2D1Factory = D2D1CreateFactory(D2D1_FACTORY_TYPE_SINGLE_THREADED, None)?;
            let target = factory.CreateDCRenderTarget(&D2D1_RENDER_TARGET_PROPERTIES {
                r#type: D2D1_RENDER_TARGET_TYPE_SOFTWARE,
                pixelFormat: D2D1_PIXEL_FORMAT {
                    format: DXGI_FORMAT_B8G8R8A8_UNORM,
                    alphaMode: D2D1_ALPHA_MODE_PREMULTIPLIED,
                },
                dpiX: 96.0 * scale,
                dpiY: 96.0 * scale,
                ..Default::default()
            })?;
            target.SetTextAntialiasMode(D2D1_TEXT_ANTIALIAS_MODE_GRAYSCALE);
            let round = factory.CreateStrokeStyle(
                &D2D1_STROKE_STYLE_PROPERTIES {
                    startCap: D2D1_CAP_STYLE_ROUND,
                    endCap: D2D1_CAP_STYLE_ROUND,
                    dashCap: D2D1_CAP_STYLE_ROUND,
                    lineJoin: D2D1_LINE_JOIN_ROUND,
                    miterLimit: 10.0,
                    dashStyle: D2D1_DASH_STYLE_SOLID,
                    dashOffset: 0.0,
                },
                None,
            )?;
            let mut shapes = Vec::new();
            for (role, _) in &texts {
                if let Some(icon) = role.item(menu).icon {
                    let (grid, list) = outline(&factory, icon)?;
                    shapes.push((*role, grid, list));
                }
            }
            Ok(Painter {
                target,
                round,
                texts,
                shapes,
                palette,
                layout,
                scale,
                panel,
                _fonts: fonts,
            })
        }
    }

    fn snap(&self, d: f32) -> f32 {
        (d * self.scale).round() / self.scale
    }

    fn rect(&self, a: Area) -> D2D_RECT_F {
        D2D_RECT_F {
            left: self.snap(a.x),
            top: self.snap(a.y),
            right: self.snap(a.x + a.w),
            bottom: self.snap(a.y + a.h),
        }
    }

    /// The shadow under the panel, for its own click-through window.
    pub fn shadow(&self) -> Result<Option<Surface>> {
        let Some(layers) = &self.palette.shadow else {
            return Ok(None);
        };
        let px = |d: f32| (d * self.scale).round() as i32;
        let spill = px(SPILL);
        let surface = Surface::new(self.panel.size.0 + 2 * spill, self.panel.size.1 + 2 * spill)?;
        let cells = |d: f32| ((d + 2.0 * SPILL) / GRAIN).ceil() as usize;
        let (w, h) = (cells(self.layout.width), cells(self.layout.height));
        let pixels = shade(w, h, (self.layout.width, self.layout.height), layers);
        // SAFETY: the bitmap copies `pixels`, which holds `w * h` BGRA pixels; the target draws only between
        // BeginDraw and EndDraw.
        unsafe {
            self.target.BindDC(
                surface.dc,
                &RECT {
                    left: 0,
                    top: 0,
                    right: surface.size.0,
                    bottom: surface.size.1,
                },
            )?;
            let bitmap = self.target.CreateBitmap(
                D2D_SIZE_U {
                    width: w as u32,
                    height: h as u32,
                },
                Some(pixels.as_ptr().cast()),
                w as u32 * 4,
                &D2D1_BITMAP_PROPERTIES {
                    pixelFormat: D2D1_PIXEL_FORMAT {
                        format: DXGI_FORMAT_B8G8R8A8_UNORM,
                        alphaMode: D2D1_ALPHA_MODE_PREMULTIPLIED,
                    },
                    dpiX: 96.0,
                    dpiY: 96.0,
                },
            )?;
            self.target.BeginDraw();
            self.target.Clear(Some(&Color::default()));
            let all = D2D_RECT_F {
                left: 0.0,
                top: 0.0,
                right: w as f32 * GRAIN,
                bottom: h as f32 * GRAIN,
            };
            self.target.DrawBitmap(
                &bitmap,
                Some(&all),
                1.0,
                D2D1_BITMAP_INTERPOLATION_MODE_LINEAR,
                None,
            );
            self.target.EndDraw(None, None)?;
        }
        Ok(Some(surface))
    }

    pub fn frame(
        &self,
        view: &View,
        enabled: impl Fn(Role) -> bool,
        fresh: impl Fn(Role) -> bool,
    ) -> Result<()> {
        let (p, t) = (&self.palette, &self.target);
        let (pw, ph) = self.panel.size;
        // SAFETY: drawing happens between BeginDraw and EndDraw on a target bound to the panel's own DC.
        unsafe {
            t.BindDC(
                self.panel.dc,
                &RECT {
                    left: 0,
                    top: 0,
                    right: pw,
                    bottom: ph,
                },
            )?;
            let brush = t.CreateSolidColorBrush(&p.paper, None)?;
            t.BeginDraw();
            t.Clear(Some(&Color::default()));
            let ink = |c: Color| {
                brush.SetColor(&c);
                &brush
            };
            let (w, h) = (pw as f32 / self.scale, ph as f32 / self.scale);
            let hair = (self.scale.floor().max(1.0)) / self.scale;
            let whole = |inset: f32, r: f32| D2D1_ROUNDED_RECT {
                rect: D2D_RECT_F {
                    left: inset,
                    top: inset,
                    right: w - inset,
                    bottom: h - inset,
                },
                radiusX: r,
                radiusY: r,
            };
            t.FillRoundedRectangle(&whole(0.0, layout::RADIUS), ink(p.paper));
            t.DrawRoundedRectangle(
                &whole(hair / 2.0, layout::RADIUS - hair / 2.0),
                ink(p.edge),
                hair,
                None,
            );
            for y in &self.layout.dividers {
                let y = self.snap(y - hair / 2.0);
                let rule = D2D_RECT_F {
                    left: self.snap(layout::PAD + layout::ICON_LEFT),
                    top: y,
                    right: self.snap(w - layout::PAD - layout::KEYS_RIGHT),
                    bottom: y + hair,
                };
                t.FillRectangle(&rule, ink(p.rule));
            }
            for (i, cell) in self.layout.cells.iter().enumerate() {
                let on = enabled(cell.role);
                let heat = view.heat[i];
                let rect = self.rect(cell.area);
                let radius = layout::ROW_RADIUS;
                let back = D2D1_ROUNDED_RECT {
                    rect,
                    radiusX: radius,
                    radiusY: radius,
                };
                if heat > 0.0 && on {
                    let c = if view.pressed == Some(i) {
                        p.press
                    } else {
                        p.hover
                    };
                    t.FillRoundedRectangle(&back, ink(Color { a: c.a * heat, ..c }));
                }
                if view.ring == Some(i) {
                    let r = D2D1_ROUNDED_RECT {
                        rect: D2D_RECT_F {
                            left: rect.left + 1.0,
                            top: rect.top + 1.0,
                            right: rect.right - 1.0,
                            bottom: rect.bottom - 1.0,
                        },
                        radiusX: radius - 1.0,
                        radiusY: radius - 1.0,
                    };
                    t.DrawRoundedRectangle(&r, ink(p.ring), 2.0, None);
                }
                let tone =
                    |rest: Color, hot: Color| if on { mix(rest, hot, heat) } else { p.faint };
                let Some((_, texts)) = self.texts.iter().find(|x| x.0 == cell.role) else {
                    continue;
                };
                let a = cell.area;
                let middle = a.y + a.h / 2.0;
                // Digits, capitals and ideographs all centre about 0.36 em above the baseline.
                let text_y = |size: f32| self.snap(middle + size * 0.365) - BASELINE;
                let put = |x: f32, size: f32, l: &IDWriteTextLayout, c: Color| {
                    t.DrawTextLayout(
                        v(self.snap(x), text_y(size)),
                        l,
                        ink(c),
                        D2D1_DRAW_TEXT_OPTIONS_NONE,
                    );
                };
                if let Some((_, grid, parts)) = self.shapes.iter().find(|s| s.0 == cell.role) {
                    let side = if *grid == 32.0 {
                        layout::ICON + 6.0
                    } else {
                        layout::ICON
                    };
                    let k = side / grid;
                    let left = self.snap(a.x + layout::ICON_LEFT + (layout::ICON - side) / 2.0);
                    let top = self.snap(middle - side / 2.0);
                    let color = tone(
                        if cell.role == Role::Open {
                            p.ink
                        } else {
                            p.ink_2
                        },
                        p.accent,
                    );
                    for part in parts {
                        let (dx, dy) = part.motion.at(view.clock[i]);
                        t.SetTransform(&Matrix3x2 {
                            M11: k,
                            M12: 0.0,
                            M21: 0.0,
                            M22: k,
                            M31: left + dx * k,
                            M32: top + dy * k,
                        });
                        if part.fill {
                            t.FillGeometry(&part.geometry, ink(color), None);
                        } else {
                            t.DrawGeometry(&part.geometry, ink(color), STROKE, &self.round);
                        }
                    }
                    t.SetTransform(&Matrix3x2::identity());
                }
                let label_x = a.x + layout::LABEL_LEFT;
                // Quit stays a shade quieter than the rows the artist came for.
                let words = if cell.role == Role::Quit {
                    p.ink_2
                } else {
                    p.ink
                };
                put(label_x, LABEL, &texts.label, tone(words, p.hot_ink));
                if let Some(count) = &texts.count {
                    let x = label_x + texts.widths.label + layout::COUNT_GAP;
                    if fresh(cell.role) {
                        let pill = self.rect(Area {
                            x,
                            y: middle - PILL / 2.0,
                            w: texts.widths.count,
                            h: PILL,
                        });
                        let r = PILL / 2.0;
                        let pill = D2D1_ROUNDED_RECT {
                            rect: pill,
                            radiusX: r,
                            radiusY: r,
                        };
                        t.FillRoundedRectangle(&pill, ink(p.pill));
                        let mut m = DWRITE_TEXT_METRICS::default();
                        if let Err(error) = count.GetMetrics(&mut m) {
                            let _ = t.EndDraw(None, None);
                            return Err(error);
                        }
                        put(
                            x + (texts.widths.count - m.width) / 2.0,
                            SMALL,
                            count,
                            p.pill_ink,
                        );
                    } else {
                        put(x, 13.0, count, tone(p.ink_2, p.hot_ink));
                    }
                }
                if let Some(keys) = &texts.keys {
                    let span = texts.widths.key_span(a.w);
                    if span > 0.0 {
                        // Only compress an overflowing hint. Keep the baseline and right edge fixed.
                        t.SetTransform(&Matrix3x2 {
                            M11: span / texts.widths.keys,
                            M31: self.snap(a.x + a.w - layout::KEYS_RIGHT - span),
                            ..Matrix3x2::identity()
                        });
                        put(0.0, SMALL, keys, tone(p.ink_2, p.hot_ink));
                        t.SetTransform(&Matrix3x2::identity());
                    }
                }
            }
            t.EndDraw(None, None)
        }
    }
}

fn mix(a: Color, b: Color, k: f32) -> Color {
    let f = |a: f32, b: f32| a + (b - a) * k;
    Color {
        r: f(a.r, b.r),
        g: f(a.g, b.g),
        b: f(a.b, b.b),
        a: f(a.a, b.a),
    }
}

fn outline(factory: &ID2D1Factory, icon: Icon) -> Result<(f32, Vec<Shape>)> {
    let (grid, parts) = icons::parts(icon);
    let mut shapes = Vec::new();
    for part in parts {
        // SAFETY: each figure is begun before points are added and ended before the sink closes.
        let geometry = unsafe {
            let geometry = factory.CreatePathGeometry()?;
            let sink = geometry.Open()?;
            sink.SetFillMode(D2D1_FILL_MODE_ALTERNATE);
            let begin = if part.fill {
                D2D1_FIGURE_BEGIN_FILLED
            } else {
                D2D1_FIGURE_BEGIN_HOLLOW
            };
            let mut open = false;
            for seg in icons::segments(part.path) {
                match seg {
                    Seg::Move([x, y]) => {
                        if open {
                            sink.EndFigure(D2D1_FIGURE_END_OPEN);
                        }
                        sink.BeginFigure(v(x, y), begin);
                        open = true;
                    }
                    Seg::Line([x, y]) => sink.AddLine(v(x, y)),
                    Seg::Curve([a, b, c, d, e, f]) => sink.AddBezier(&D2D1_BEZIER_SEGMENT {
                        point1: v(a, b),
                        point2: v(c, d),
                        point3: v(e, f),
                    }),
                    Seg::Close => {
                        sink.EndFigure(D2D1_FIGURE_END_CLOSED);
                        open = false;
                    }
                }
            }
            if open {
                sink.EndFigure(D2D1_FIGURE_END_OPEN);
            }
            sink.Close()?;
            geometry
        };
        shapes.push(Shape {
            geometry,
            fill: part.fill,
            motion: part.motion,
        });
    }
    Ok((grid, shapes))
}

/// Premultiplied BGRA, one pixel per `GRAIN` DIPs: a shadow is soft enough to be stretched to any scale.
fn shade(w: usize, h: usize, panel: (f32, f32), layers: &[Layer; 2]) -> Vec<[u8; 4]> {
    let mut sum = vec![[0.0f32; 4]; w * h];
    for layer in layers {
        let (x0, y0) = (SPILL - layer.spread, SPILL - layer.spread + layer.y);
        let (x1, y1) = (
            SPILL + panel.0 + layer.spread,
            SPILL + panel.1 + layer.spread + layer.y,
        );
        let r = layout::RADIUS + layer.spread;
        let mut mask = vec![0.0f32; w * h];
        for (i, m) in mask.iter_mut().enumerate() {
            let (x, y) = (
                ((i % w) as f32 + 0.5) * GRAIN,
                ((i / w) as f32 + 0.5) * GRAIN,
            );
            // Signed distance to the rounded rectangle.
            let (qx, qy) = (
                (x - (x0 + x1) / 2.0).abs() - (x1 - x0) / 2.0 + r,
                (y - (y0 + y1) / 2.0).abs() - (y1 - y0) / 2.0 + r,
            );
            let d = qx.max(0.0).hypot(qy.max(0.0)) + qx.max(qy).min(0.0) - r;
            *m = (0.5 - d / GRAIN).clamp(0.0, 1.0);
        }
        // Three box blurs come close to a Gaussian with sigma = blur / 2.
        let radius = (layer.blur * 0.43 / GRAIN).round().max(1.0) as usize;
        for _ in 0..3 {
            blur(&mut mask, w, h, radius, true);
            blur(&mut mask, w, h, radius, false);
        }
        for (s, m) in sum.iter_mut().zip(&mask) {
            let a = m * layer.color.a;
            let keep = 1.0 - a;
            *s = [
                layer.color.b * a + s[0] * keep,
                layer.color.g * a + s[1] * keep,
                layer.color.r * a + s[2] * keep,
                a + s[3] * keep,
            ];
        }
    }
    sum.iter()
        .map(|s| s.map(|c| (c * 255.0).round() as u8))
        .collect()
}

fn blur(data: &mut [f32], w: usize, h: usize, r: usize, rows: bool) {
    let (lines, len, step, next) = if rows { (h, w, 1, w) } else { (w, h, w, 1) };
    let mut line = vec![0.0; len];
    for l in 0..lines {
        let at = |i: usize| l * next + i * step;
        for (i, v) in line.iter_mut().enumerate() {
            *v = data[at(i)];
        }
        let mut sum: f32 = line[..r.min(len)].iter().sum();
        for i in 0..len {
            sum += line.get(i + r).unwrap_or(&0.0);
            if i > r {
                sum -= line[i - r - 1];
            }
            data[at(i)] = sum / (2 * r + 1) as f32;
        }
    }
}
