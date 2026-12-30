# H02 · 非常规媒体的导入、显示与视觉搜索

行号与复现命令固定在分支基线 `5d1b74ff9355a155434926949cacd26f593007a1`。以下 8 项均有有效文件或核心接口的对照结果。高表示无法导入、无法取得显示文件、大面积像素错误或整类来源漏检；中表示条件性显示失败、描述或路由错误。修复片段供后续改动使用。未改动产品代码。修复验证均为独立片段测试，未将全部建议集成进应用。

在仓库根目录运行下列命令，可在临时副本把文末的探针附加到现有 `fidelity` 测试。探针打印基线行为，测试进程成功只说明采样完成。第 6 项只验证钉图规划，未在 Windows GPU 上运行。

```bash
set -euo pipefail
d=$(mktemp -d)
git archive 5d1b74ff | tar -x -C "$d"
awk '/^<!-- h02-start -->/{p=1;next} /^<!-- h02-end -->/{exit} p && !/^```/' \
  docs/audit-2026-12-31/h02-weird-media-files.md >> "$d/crates/kinshoko-core/tests/fidelity.rs"
(cd "$d" && cargo test --locked -p kinshoko-core --test fidelity h02_media -- --nocapture)
```

## 1　高 · 32×16385 的 CMYK JPEG 在导入阶段被拒绝

**复现**　用 `jpeg_encoder::Encoder::new(&mut jpg, 90)` 把 `[20,60,80,0].repeat(32*h)` 按 `ColorType::Cmyk` 编码为 32×h。对照 h=16384 和 16385。两张都走 `Library::import`，另用 `render_sdr(&jpg, 16, DEFAULT_DOWNSCALE)` 排除输出格式的影响。

**实测**　16384 行导入成功，缩小结果为 16×8192。16385 行返回 `ReadFailed / ImportUndecodable`，独立缩小同样报 `Image height 16385 greater than height limit 16384`。仅约 52 万像素。

**证据**　`crates/kinshoko-core/src/fidelity/inspect.rs:275–281` 把四分量 JPEG 归为 CMYK。`crates/kinshoko-core/src/fidelity/render/decode.rs:24–25,251–260` 先用默认配置读头，再给正式解码器设置原图长边。锁定的 `zune-jpeg@0.5.15/src/decoder.rs:229–231` 使用 `zune-core@0.5.3/src/options/decoder.rs:718–722` 的 16384 上限，`zune-jpeg@0.5.15/src/headers.rs:215–220` 在第一次探测就返回错误。`crates/kinshoko-core/src/library/import/prepare.rs:304–327` 将外层解码错误作为导入失败返回，后面没有缩略图或色卡。

**修复**　替换 `decode.rs:251–257`，让两次读取共用已经检查过的尺寸。取长边兼容 EXIF 交换宽高，保留原有解码预算。

```rust
let side = inspection.width.max(inspection.height) as usize;
let opts = || DecoderOptions::default().set_max_width(side).set_max_height(side);
let mut probe = zune_jpeg::JpegDecoder::new_with_options(ZCursor::new(bytes), opts());
probe.decode_headers().map_err(|e| e.to_string())?;
let input = probe.input_colorspace().ok_or("JPEG 头缺少颜色空间")?;
let decoder_options = opts().jpeg_set_out_colorspace(input);
```

**片段验证**　用同一编码器的两份数据执行修正后的探测和解码，两次都得到 `32*h*4` 个 CMYK 字节。原宽输出还要处理第 2 项。

## 2　高 · 长图已经入库，图片墙与部分查看器缩放档却无法出图

**复现**　导入 64×20000、RGB8、无 ICC 的绿色 PNG。取 `thumbnail(id, 128)`、`render_sdr(&bytes, 48, DEFAULT_DOWNSCALE)`、`display_scaled(id, 56)` 和 `display(id)`。只改变输出宽度。

**实测**　导入成功。128 档缩略图与 56 宽的查看器请求均返回 `Undecodable("Format error encoding WebP:\nInvalid dimensions")`，直接调用 `render_sdr` 输出 48×15000 成功，1:1 返回 `Original`。

**证据**　`src/wall/Wall.tsx:184–185,436` 和 `src/wall/core/layout.ts:118–123` 把请求宽度与卡片限高分开。限高只影响排版。`crates/kinshoko-core/src/fidelity/mod.rs:18–28` 的最小档为 128，`crates/kinshoko-core/src/fidelity/render/mod.rs:99–105,426–439` 为该图选择 WebP，不放大时保留 64×20000。缩至 56 宽仍有 17500 高。`mod.rs:276–284,529–542` 将实际尺寸交给 `image-webp@0.2.4/src/encoder.rs:399–400`，任一边大于 16384 即拒绝。

`crates/kinshoko-core/src/library/import/prepare.rs:317–327` 对每个输出用 `Result::ok`，所以原图可以入库。冷读 `crates/kinshoko-core/src/library/thumbnail/derivative.rs:233–242` 用同一参数重试，只能得到 `Undecodable`。`src/viewer/useViewerSource.ts:55–61,77–91` 在精确来源失败后撤下替身；1:1 静态 SDR 走 `derivative.rs:95–104` 原图，避开编码。

**修复**　在 `render/mod.rs:278` 的 `finish` 闭包内、构造 `SdrDerivative` 前按最终尺寸覆盖容器。这样 `encode` 与 `mime()` 用同一个值，缓存回读也已按字节识别 PNG（`derivative.rs:176–188,257–265`）。

```rust
let container = if container == Container::WebP && w.max(h) > 16_384 {
    Container::Png16
} else {
    container
};
```

对 `crates/kinshoko-core/src/fidelity/render/stripes.rs:110–115`，给普通快速路径也加边长判断，防止窄图在分条编码时绕过上述修复。把 `(bounded && height > 16383)` 换成 `height > 16_383`，保留受限路径原阈值。普通路径无法规划的输出会交回 `render/mod.rs:206–225`。独立调用现有 `encode` 和上述容器选择逻辑，读回 48×15000 WebP、56×17500 PNG、64×20000 PNG，三者文件头均与 MIME 一致。集成时还应检查冷、热读。

## 3　高 · 局部首帧的透明留白在墙上变黑，色卡却只有绿色

**复现**　64×64 画布，首帧为 (16,16) 开始的 32×32 纯绿块，第二帧改蓝。GIF 不设透明索引。另一份用 RGB8 APNG，将红色默认图排除在动画外（`set_sep_def_img(true)`）。导入后读取 `colour`、`thumbnail(id,128)`、`display`，对原字节调用 `pin_colour::derivative`、`extract_palette` 和 `visual_search::sample`。

**实测**　两份都记为 `animated=true, alpha=false`。原字节解码后的左上角 alpha 为 0；缩略图该点为 `[0,0,0,255]`，中心为 `[0,255,0,255]`。画布 75% 变成不透明黑色，色卡仍只有 `[0,255,0]`，搜索采样返回 `None`。1:1 为 `SdrDerivative`，真实资料库钉图也会读取派生文件。这里的原字节钉图解码只是对照，未把它当作窗口截图。

**证据**　`crates/kinshoko-core/src/fidelity/inspect.rs:48,125,360–363,379–393` 只按 PNG 解码颜色类型或 GIF 透明索引判断。`image@0.25.10/src/codecs/gif.rs:203–212` 在帧外补零；`crates/kinshoko-core/src/fidelity/render/decode.rs:168–178` 取合成后的 APNG 首帧。`crates/kinshoko-core/src/fidelity/render/mod.rs:278–281,521–526,535–542` 却按描述只写 RGB。`crates/kinshoko-core/src/library/palette/mod.rs:180–196` 与 `crates/kinshoko-core/src/visual_search/mod.rs:33–42` 直接采样原图，后者会排除非全不透明图。显示和钉图的取件点分别为 `crates/kinshoko-core/src/library/thumbnail/derivative.rs:95–104`、`src-tauri/src/desktop/pins/native/host.rs:252–265`。

**修复**　替换 `inspect.rs:385–389`，先记下画布尺寸。

```rust
let canvas = (decoder.width(), decoder.height());
let first = decoder.next_frame_info()
    .map_err(|e| e.to_string())?
    .ok_or("GIF 没有帧")?;
found.alpha = Some(first.transparent.is_some()
    || first.left != 0 || first.top != 0
    || (first.width, first.height) != canvas);
```

对 APNG，在 `inspect.rs:362` 后检查第一个动画帧的范围。第 315 行改用 `let mut reader`。普通全幅 RGB 首帧保持三通道。

```rust
if found.apng_hidden_default {
    let canvas = (info.width, info.height);
    let fc = reader.next_frame_info().map_err(|e| e.to_string())?;
    if fc.x_offset != 0 || fc.y_offset != 0 || (fc.width, fc.height) != canvas {
        found.alpha = Some(true);
    }
}
```

**片段验证**　两份局部帧的检查结果都变为 `alpha=true`。集成验收要求两种缩略图和 full 的角点均为透明，中心仍为绿。色卡保持原样，搜索继续遵守透明图排除规则。

## 4　高 · 带独立默认图的 16 位 APNG 不能入库

**复现与结果**　64×64 RGB16，用 `png::Encoder` 写 `set_animated(2, 0)`、`set_sep_def_img(true)`，依次写红色默认图、绿色首帧、蓝色次帧。导入报 `ImportUndecodable`，详情为 `` The encoder or decoder for Png does not support the color type `Rgb16` ``。普通 16 位 PNG 不经过这个分支。

**证据**　`crates/kinshoko-core/src/fidelity/inspect.rs:360–363` 标记隐藏默认图，`crates/kinshoko-core/src/fidelity/render/decode.rs:161–183` 仅对此类 PNG 调用 `.apng().into_frames()`。`image@0.25.10/src/codecs/png.rs:353–373,502–509` 跳过默认图后明确拒绝四种 16 位颜色类型。错误从 `crates/kinshoko-core/src/library/import/prepare.rs:304–327` 返回。

**修复**　在 `decode.rs:168` 的分支开头加 `if inspection.description.bit_depth == 16 { return first_apng16(bytes); }`。下列函数使用已依赖的 `png`，读取首个动画帧并按偏移放在透明画布上。首帧的 Source 与 Over 在透明底上的可见结果相同。保留 16 位供后续颜色变换，第 3 项同时保留画布 alpha。

```rust
fn first_apng16(bytes: &[u8]) -> Result<image::DynamicImage, String> {
    use png::{BitDepth, ColorType, Decoder, Transformations};
    let mut decoder = Decoder::new(std::io::Cursor::new(bytes));
    decoder.set_transformations(Transformations::ALPHA);
    let mut r = decoder.read_info().map_err(|e| e.to_string())?;
    let (w, h) = (r.info().width, r.info().height);
    let mut buf = vec![0; r.output_buffer_size().ok_or("size")?];
    r.next_frame(&mut buf).map_err(|e| e.to_string())?; // default
    let out = r.next_frame(&mut buf).map_err(|e| e.to_string())?;
    let fc = r.info().frame_control.as_ref().ok_or("fcTL")?;
    let channels = match (out.bit_depth, out.color_type) {
        (BitDepth::Sixteen, ColorType::Rgba) => 4,
        (BitDepth::Sixteen, ColorType::GrayscaleAlpha) => 2,
        _ => return Err("unexpected APNG format".into()),
    };
    let stride = if r.info().interlaced { w } else { out.width } as usize;
    let mut canvas = image::ImageBuffer::new(w, h);
    for y in 0..out.height {
        for x in 0..out.width {
            let i = (y as usize * stride + x as usize) * channels * 2;
            let get = |k: usize| u16::from_be_bytes([buf[i+2*k], buf[i+2*k+1]]);
            let p = if channels == 2 { [get(0),get(0),get(0),get(1)] }
                    else { [get(0),get(1),get(2),get(3)] };
            canvas.put_pixel(fc.x_offset+x, fc.y_offset+y, image::Rgba(p));
        }
    }
    Ok(image::DynamicImage::ImageRgba16(canvas))
}
```

已独立编译此函数，用 RGB16 全幅及偏移首帧断言中心 `[0,65535,0,65535]`，局部帧角点 alpha 为 0。另测灰度、灰度加 alpha、RGB、RGBA 四种局部帧，均逐通道保留 `0x1357` 等非重复字节样本。未验证 Adam7 交错样例。

## 5　中 · 仅一帧且带独立封面的 APNG 绕过首帧显示策略

**复现与结果**　沿用第 4 项的红封面、绿首帧，改用 RGB8、`set_animated(1, 0)`，不写蓝帧。实测缩略图中心绿色、色卡为绿色，`colour.animated=false`、`display.route=Original`。1:1 接口交出包含红色默认图的 APNG；依赖宿主解释这个文件。这里只确认路由分歧，未断言特定 WebView2 版本一定显示红色。

**证据**　`crates/kinshoko-core/src/fidelity/inspect.rs:360–363` 分别计算帧数和隐藏封面；`crates/kinshoko-core/src/fidelity/render/decode.rs:168–178` 按后者选帧，`crates/kinshoko-core/src/fidelity/description.rs:34–39` 与 `crates/kinshoko-core/src/library/image_api.rs:221–233` 却按前者选路由。与 `docs/adr/0005-two-path-display-pipeline.md:25` 的统一首帧规则不一致。

**修复**　用以下两行替换 `inspect.rs:361–362`。单帧且默认图就是首帧的文件仍可直显。

```rust
found.apng_hidden_default = info.frame_control.is_none();
found.animated = actl.num_frames > 1 || found.apng_hidden_default;
```

独立调用修正后的标记逻辑得到 `animated=true`。集成验收时对比缩略图、fit、full 的中心像素同为绿，full 应返回 `SdrDerivative`。

## 6　中 · 整张条漫钉图在 100% 失去双边尺寸限制

**复现与结果**　对 1000×30000、无裁剪、未遮蔽的资料库钉图调用 `source_size`。实测 50% 为 `Width(273)`，对应 273×8190；100% 为 `Full`，`upload_crop` 为 `None`。当 full 是静态原图且设备上限为 16384 时，上传的 30000 高度必被拒绝。前两项为核心接口实测，GPU 部分按明确的上限分支判定，未运行 Windows 窗口。

**证据**　`crates/kinshoko-core/src/desktop/frame/view.rs:116–134,147–171,580–584` 在 1:1 提前返回，现有测试还固定了这一行为。`src-tauri/src/desktop/pins/native/host.rs:252–265` 读 full，`src-tauri/src/desktop/pins/native/render.rs:158–167,194–203,401–418` 原尺寸上传。`crates/pin-render/src/renderer/upload.rs:16–21` 超过实际设备上限就返回 Invalid。`src-tauri/src/desktop/pins/native/render.rs:311–318,360–363` 在设备正常时报告加载失败，`src-tauri/src/desktop/pins/native/orchestra.rs:651–666` 首次加载显示占位，重载则保留旧图。

**修复**　短期在 `view.rs:163` 前加以下分支，沿用 8192 基线，让可放下的局部裁剪继续取原像素。更高上限的设备若要保留整图精度，可把实际纹理上限传入规划函数代替常量。

```rust
if !veiled && scale >= 1.0 && !crop_fits
    && source_width.max(source_height) > TEXTURE_SIDE && limit > 0
{
    return SourceSize::Width(limit);
}
```

独立提取规划函数验证，1000×30000 与 200×20000 的 1:1 整图分别得到 `Width(273)` 与 `Width(81)`，遮蔽时均为 `Width(64)`。这是降采样显示，会牺牲整图放大细节。同步调整第 582 行的 200×20000 整图断言为 `SourceSize::Width(81)`，保留第 573–574 行 80×80 局部的 `Full` 和原裁剪断言。

## 7　高 · V1.4 找原图把 1000×30000 条漫记为已就绪，实际存了零个特征点

**实测**　非透明 RGB8 条漫通过 `Cache::index` 返回 `total=1, ready=1, pending=0, failed=0`。回读样本为 16×480，`Spatial::extract` 成功，`Fingerprint::encode` 的前两个计数字节为 `[0,0]`，用自身查询 `Index::search` 返回空。真实资料库再用 100×3000 与 480×384 两张纹理 PNG 做对照，`WorkspaceSession::find_source` 冷、热两次分别为 0、1 命中，均无库级失败。这里核对的是核心 API。

**证据**　`crates/kinshoko-core/src/visual_search/mod.rs:33–46` 与 `crates/kinshoko-core/src/fidelity/render/sample.rs:21–27,45–57` 等比缩到长边 480。`crates/kinshoko-core/src/visual_search/similar_ref.rs:15–20` 要求短边至少 8，`crates/kinshoko-core/src/visual_search/source_match.rs:14–23,94–106,251–259` 却在短边小于 32 时直接产生空指纹且提前结束查询。`crates/kinshoko-core/src/visual_search/indexer.rs:35–44,123–125` 按成功写入计数；`crates/kinshoko-core/src/visual_search/session.rs:218–228,408–423` 即时建立指纹也一样。四次旋转都改变不了短边。受影响的是找原图，不能据此断定找相似也失败。

**修复**　在 `source_match.rs` 只为找原图的长条样本复制边缘，让描述子有邻域。把下列函数放在 `pyramid` 前，原函数第 95 行之前加入 `let padded = pad_strip(im);` 和 `let im = padded.as_ref().unwrap_or(im);`。第 9 行的 `DOMAIN` 改成 `b"source-luma-v2"`，使旧空指纹经 `crates/kinshoko-core/src/visual_search/cache.rs:106–115` 失效。保留相似图的布局与色卡比例。

```rust
fn pad_strip(im: &GrayImage) -> Option<GrayImage> {
    let (w, h) = im.dimensions();
    if !(8..32).contains(&w.min(h)) || w.max(h) != 480 {
        return None;
    }
    let (pw, ph) = (w.max(64), h.max(64));
    Some(GrayImage::from_fn(pw, ph, |x, y| {
        let sx = x.saturating_sub((pw - w) / 2).min(w - 1);
        let sy = y.saturating_sub((ph - h) / 2).min(h - 1);
        *im.get_pixel(sx, sy)
    }))
}
```

**片段对照**　对 100×3000 灰阶纹理（RGB 各通道相同），按 `((x/16)*70+(y/20)*81) as u8` 生成。对入库指纹和查询同时做上述补边，16×480 变为 64×480，0 点变成 101 点，自查得到 43 个内点。第二份分块纹理得到 52 个内点。纯色及缩小后缺少角点的噪声仍为零。这只能解除尺寸导致的必然漏检，无法恢复缩小前的局部笔触。

## 8　中 · JPEG 增益图标记跟着 XMP 前缀改变

**复现与结果**　同一张 32×32 SDR JPEG 的 APP1 写标准 XMP 头，在 RDF Description 上使用同一个命名空间 URI `http://ns.adobe.com/hdr-gain-map/1.0/`。仅改变前缀或 Version 属性。三张均为元数据对照样例，未测 HDR 显示器亮度。

| 声明 | `Library::colour` 的 hdr | `Library::display` |
| --- | --- | --- |
| 仅声明 `xmlns:hdrgm`，没有属性 | `Some(GainMap)` | `SdrDerivative` |
| `hdrgm:Version="1.0"` | `Some(GainMap)` | `SdrDerivative` |
| 等价的 `gm:Version="1.0"` | `None` | `Original` |

**证据**　`crates/kinshoko-core/src/fidelity/inspect.rs:247–251,286–291,304–306` 搜索字节串 `hdrgm=` 或 `hdrgm:`，前者在命名空间声明里就能命中。第 111 行将其转为 `HdrKind::GainMap`，随后经 `crates/kinshoko-core/src/fidelity/description.rs:37–39` 和 `crates/kinshoko-core/src/library/thumbnail/derivative.rs:95–104` 改变 1:1 读取来源。现有属性与元素两种写法见 `crates/kinshoko-core/src/fidelity/gate.rs:995–1004`、`crates/kinshoko-core/tests/viewer.rs:176–184`。

**修复**　在 `crates/kinshoko-core/Cargo.toml:86` 的依赖段加入 `roxmltree = "0.21"`。用下面的函数替换 `inspect.rs:304–306` 的字节搜索助手，第 287–291 行改为 `0xE1 if payload.strip_prefix(XMP).is_some_and(gain_map_xmp) => found.gain_map = true,`。保留 ISO APP2 分支。

```rust
fn gain_map_xmp(packet: &[u8]) -> bool {
    const NS: &str = "http://ns.adobe.com/hdr-gain-map/1.0/";
    let Ok(xml) = std::str::from_utf8(packet) else { return false };
    let Ok(doc) = roxmltree::Document::parse(xml) else { return false };
    doc.descendants().filter(|n| n.is_element()).any(|n| {
        n.attribute((NS, "Version")).is_some_and(|s| !s.trim().is_empty())
            || (n.has_tag_name((NS, "Version"))
                && n.text().is_some_and(|s| !s.trim().is_empty()))
    })
}
```

**片段验证**　用 `roxmltree 0.21` 单独运行，上表依次返回 `false / true / true`，元素形式的 `hdrgm:Version` 也返回 `true`。

**旧库处理**　第 3、5、8 项会改变已记录的描述。`crates/kinshoko-core/src/library/colour.rs:101–130`（主线 `01da9151` 为 103–132）在命中旧记录时直接返回，升级时需按原文件重算受影响的 GIF、PNG 和 JPEG 描述；同时提升 `crates/kinshoko-core/src/fidelity/mod.rs:31–39` 两个管线版本，避免旧派生图与占位图继续命中（`crates/kinshoko-core/src/library/thumbnail.rs:24,107–113,189,243–249`）。

<details>
<summary>复现代码 · h02_media</summary>

<!-- h02-start -->
```rust
#[test]
fn h02_media() {
    use kinshoko_core::{
        desktop::{PinContent, Placement, SavedPin, frame::source_size, pin_colour},
        fidelity::{DEFAULT_DOWNSCALE, render_sdr},
        library::extract_palette,
        visual_search::{Cache, Key, Cancel, sample, source_match::Index},
    };
    use sha2::{Digest, Sha256};
    let dir = tempfile::tempdir().unwrap();
    let lib = Library::create(&dir.path().join("lib"), "h02").unwrap();
    let load = |name: &str, b: &[u8]| {
        let p = write(&dir.path().join(name), b);
        let r = lib.import(ImportSource { paths: vec![p] }).wait();
        let o = &r.items[0].outcome;
        println!("{name} {o:?}");
        o.image_id().map(str::to_owned)
    };
    for h in [16384u16, 16385] {
        let mut jpg = vec![];
        jpeg_encoder::Encoder::new(&mut jpg, 90).encode(
            &[20,60,80,0].repeat(32*h as usize), 32,h,jpeg_encoder::ColorType::Cmyk
        ).unwrap();
        load(&format!("{h}.jpg"), &jpg);
        println!("{:?}", render_sdr(&jpg,16,DEFAULT_DOWNSCALE).map(|d| (d.width,d.height)));
    }
    let png8 = |w, h, pixels: &[u8]| {
        let mut b = vec![];
        image::codecs::png::PngEncoder::new(&mut b)
            .write_image(pixels,w,h,image::ExtendedColorType::Rgb8).unwrap();
        b
    };
    let strip = png8(64,20000,&[0,255,0].repeat(64*20000));
    let id = load("strip.png",&strip).unwrap();
    println!("grid {:?}, fit48 {:?}, fit56 {:?}, full {:?}",
        lib.thumbnail(&id,128).map(|_| ()),
        render_sdr(&strip,48,DEFAULT_DOWNSCALE).map(|d| (d.width,d.height,d.mime)),
        lib.display_scaled(&id,56).map(|d| d.route),lib.display(&id).map(|d| d.route));

    let mut gif = vec![];
    let mut enc = gif::Encoder::new(&mut gif,64,64,&[0,255,0,0,0,255]).unwrap();
    for k in [0,1] {
        enc.write_frame(&gif::Frame { left:16,top:16,width:32,height:32,
            buffer:vec![k;1024].into(),..Default::default() }).unwrap();
    }
    drop(enc);
    let apng = |n: u32, deep: bool, partial: bool| {
        let mut b = vec![];
        let mut e = png::Encoder::new(&mut b,64,64);
        e.set_color(png::ColorType::Rgb);
        if deep { e.set_depth(png::BitDepth::Sixteen); }
        e.set_animated(n,0).unwrap();
        e.set_sep_def_img(true).unwrap();
        let mut w = e.write_header().unwrap();
        let fill = |rgb: [u8;3], count| rgb.into_iter()
            .flat_map(|c| vec![c; if deep {2} else {1}]).collect::<Vec<_>>().repeat(count);
        w.write_image_data(&fill([255,0,0],4096)).unwrap();
        if partial {
            w.set_frame_dimension(32,32).unwrap();
            w.set_frame_position(16,16).unwrap();
        }
        for c in [[0,255,0],[0,0,255]].into_iter().take(n as usize) {
            w.write_image_data(&fill(c,if partial {1024} else {4096})).unwrap();
        }
        w.finish().unwrap();
        b
    };
    for (name,b) in [("part.gif",gif),("part.png",apng(2,false,true)),
                     ("deep.png",apng(2,true,false)),("single.png",apng(1,false,false))] {
        let Some(id) = load(name,&b) else { continue };
        let d = lib.colour(&id).unwrap();
        let t = image::open(lib.thumbnail(&id,128).unwrap()).unwrap().into_rgba8();
        let colors = extract_palette(&b).unwrap();
        println!("alpha={} animated={} {:?} corner={:?} center={:?} raw_a={} sample={} rgb={:?}",
            d.alpha,d.animated,lib.display(&id).unwrap().route,t.get_pixel(0,0),t.get_pixel(32,32),
            pin_colour::derivative(&b).unwrap().rgba[3],sample(&b).is_some(),
            colors.slots().map(|s| s.rgb()).collect::<Vec<_>>());
    }
    for scale in [0.5,1.] {
        let p = SavedPin { id:"p".into(), content:PinContent::Reference {
            library_id:"l".into(),image_id:"i".into(),source_width:1000,source_height:30000 },
            crop:None,width:1000,height:30000,placement:Placement {scale,..Default::default()},
            opacity:1.,locked:false,member:None };
        let s = source_size(&p,false);
        println!("pin {scale} {s:?} {:?}", s.upload_crop(&p));
    }
    let rgb = image::RgbImage::from_fn(1000,30000,|x,y| image::Rgb([
        (x/30*53+y/40*79) as u8,(y/20*83) as u8,(x/20*101) as u8]));
    let b = png8(1000,30000,rgb.as_raw());
    drop(rgb);
    let mut cache = Cache::open(dir.path()).unwrap();
    let keys = [Key { image_id:"p".into(),sha:Sha256::digest(&b).into() }];
    println!("{:?}",cache.index(&keys,1,&Cancel::default(),|_| Some(b.clone()),|_|{}).unwrap());
    let mut rows = cache.read(&keys).unwrap();
    let f = std::sync::Arc::into_inner(rows.remove(&keys[0]).unwrap()).unwrap().source;
    let g = sample(&b).unwrap();
    println!("{:?} count={:?} hits={:?}",g.dimensions(),&f.encode(&keys[0].sha)[..2],
        Index::build(&[f]).unwrap().search(&g));

    for (prefix,prop) in [("hdrgm",""),("hdrgm","hdrgm:Version=\"1.0\""),("gm","gm:Version=\"1.0\"")] {
        let xml = format!(r#"<x:xmpmeta xmlns:x="adobe:ns:meta/">
          <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
          <rdf:Description rdf:about="" xmlns:{prefix}="http://ns.adobe.com/hdr-gain-map/1.0/" {prop}/>
          </rdf:RDF></x:xmpmeta>"#);
        let mut app1 = b"http://ns.adobe.com/xap/1.0/\0".to_vec();
        app1.extend(xml.bytes());
        let mut jpg = vec![];
        let mut e = jpeg_encoder::Encoder::new(&mut jpg,95);
        e.add_app_segment(1,app1).unwrap();
        e.encode(&[90,155,33].repeat(32*32),32,32,jpeg_encoder::ColorType::Rgb).unwrap();
        let id = load("hdr.jpg",&jpg).unwrap();
        println!("{prefix} {prop} {:?} {:?}",lib.colour(&id).unwrap().hdr,lib.display(&id).unwrap().route);
    }
}
```
<!-- h02-end -->

</details>
