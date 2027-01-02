//! 打开钉图：从截图历史、参考图或选区开出钉图，以及钉图的外观。

use super::*;
use kinshoko_core::desktop::{CaptureError, PinVeils};

/// 改一个钉图的状态并安排保存。钉图不在时为 `None`。
pub(super) fn edit<T>(app: &AppHandle, pin: &str, f: impl FnOnce(&mut SavedPin) -> T) -> Option<T> {
    let out = lock(&state(app).store).edit(pin, f);
    if out.is_some() {
        state(app).dirty.store(true, Ordering::Relaxed);
        edge_layout::edited(app);
    }
    out
}

/// 把截图历史中的一张截图钉到桌面，返回新钉图的 id。`at` 是图片原本在屏幕上的位置（物理像素）；
/// 新钉图略微偏离它，并避开已有钉图（[`place_new_pin`]）。
pub fn open(
    app: &AppHandle,
    capture: &CaptureEntry,
    at: ScreenRect,
) -> Result<String, CommandError> {
    let center = (at.x + (at.width / 2) as i32, at.y + (at.height / 2) as i32);
    let (monitor, scale) = monitor_at(center.0, center.1)
        .or_else(|| monitor_at(at.x, at.y))
        .unwrap_or((at, 1.0));
    let step = (OFFSET * scale).round() as i32;
    let others: Vec<ScreenRect> = open_pins(app).iter().map(SavedPin::rect).collect();
    let (x, y) = place_new_pin(at, monitor, &others, step);

    let pin = capture_pin_at(capture, x, y);
    let pin = add_and_open(app, pin)?;
    history_changed(app);
    Ok(pin.id)
}

/// 一张放在 `(x, y)` 的截图钉图；成员身份由加入桌面时补上。
pub(super) fn capture_pin_at(capture: &CaptureEntry, x: i32, y: i32) -> SavedPin {
    SavedPin {
        id: uuid::Uuid::new_v4().simple().to_string(),
        content: PinContent::Capture {
            capture_id: capture.id.clone(),
        },
        crop: None,
        width: capture.width,
        height: capture.height,
        placement: Placement {
            x,
            y,
            ..Placement::default()
        },
        opacity: 1.0,
        locked: false,
        member: None,
    }
}

/// 从查看器把资料库中的一张参考图钉到桌面：整图（`crop` 为 `None`）或局部（原图像素）。
/// `shown` 是这块在查看器里此刻的位置（物理像素，相对查看器窗口客户区）；新钉图以它为中心、
/// 略微错开，放不下时缩到显示器的五分之三。只钉浏览视角下看得见的图。
pub(super) fn pin_reference_here(
    app: &AppHandle,
    window: &tauri::Window,
    library_id: &str,
    image_id: &str,
    crop: Option<Region>,
    shown: ScreenRect,
) -> Result<(), CommandError> {
    let added = kinshoko_core::VisibilityPermit::commit_image(
        crate::library::workspace_session(app),
        library_id,
        image_id,
        |source| {
            source.image(image_id)?;
            prepare_reference(app, window, library_id, image_id, crop, shown)
        },
        |_, pin| add(app, pin),
    )?;
    crate::onboarding::record(app, crate::onboarding::Action::ReferenceCreated(added.id));
    // Window placement and native dispatch can wait on the UI thread.
    super::alignment::submit(app, super::alignment::AlignIntent::Pin);
    Ok(())
}

fn prepare_reference(
    app: &AppHandle,
    window: &tauri::Window,
    library_id: &str,
    image_id: &str,
    crop: Option<Region>,
    shown: ScreenRect,
) -> Result<SavedPin, CommandError> {
    let image = crate::library::with_references(app, |refs| refs.image(library_id, image_id))
        .map_err(CaptureError::SourceUnavailable)?;
    let origin = window.inner_position().map_err(CommandError::system)?;
    let centre = (
        origin.x + shown.x + (shown.width / 2) as i32,
        origin.y + shown.y + (shown.height / 2) as i32,
    );
    let (monitor, dpi) = monitor_at(centre.0, centre.1).unwrap_or((
        ScreenRect {
            x: centre.0,
            y: centre.1,
            width: shown.width.max(1),
            height: shown.height.max(1),
        },
        1.0,
    ));
    let mut pin = SavedPin::reference(
        &uuid::Uuid::new_v4().simple().to_string(),
        library_id,
        &image,
        crop,
        Placement::default(),
    )
    .map_err(CommandError::from)?;
    pin.placement.scale = initial_scale(pin.width, pin.height, monitor);
    let (width, height) = pin.window_size();
    let at = ScreenRect {
        x: centre.0 - (width / 2) as i32,
        y: centre.1 - (height / 2) as i32,
        width,
        height,
    };
    let others: Vec<ScreenRect> = open_pins(app).iter().map(SavedPin::rect).collect();
    let (x, y) = place_new_pin(at, monitor, &others, (OFFSET * dpi).round() as i32);
    pin.placement.x = x;
    pin.placement.y = y;
    Ok(pin)
}

/// 放进钉图状态并提交打开意图。窗口动作由 [`super::alignment`] 按最新参考组快照决定；
/// 期间换了桌时迟到的窗口回报也由它收口，不再在这里事后补查。关闭与切桌入口先把不想要的窗口
/// 置为关闭中，所以新钉入口在截图完成的可见性提交里只需要打开，不会因关窗重入那把锁。
pub(in crate::desktop) fn add_and_open(
    app: &AppHandle,
    pin: SavedPin,
) -> Result<SavedPin, CommandError> {
    let pin = add(app, pin)?;
    super::alignment::submit(app, super::alignment::AlignIntent::Pin);
    Ok(pin)
}

/// 把新钉图放进钉图状态（它成为桌面上参考组的新成员），截图钉图在截图历史里记下钉住。
/// 返回要打开的钉图。先钉图状态、后截图历史。
///
/// 开关打开、桌面空着时这一张开了新参考组（#588 决定 4）：参考组列表变了；有上一组时推送
/// `desk-group-started`，界面据此提示“加进上一组”。
pub(in crate::desktop) fn add(app: &AppHandle, pin: SavedPin) -> Result<SavedPin, CommandError> {
    let added = lock(&state(app).store).add(pin, &mut lock(&state(app).history))?;
    state(app).dirty.store(true, Ordering::Relaxed);
    if added.started {
        crate::desktop::desk_commands::started(app, added.group_id(), added.fold_into.clone());
    }
    Ok(added.pin)
}

pub(super) struct PinAppearance {
    pub veiled: bool,
    pub copy_blocked: bool,
    pub unavailable: Option<String>,
}

impl PinAppearance {
    fn new(pin: &SavedPin, veils: &PinVeils, source: Result<bool, String>) -> Self {
        let sealed = source.as_ref().ok().copied();
        Self {
            veiled: veils.veiled(pin, sealed),
            copy_blocked: veils.copy_blocked(pin, sealed),
            unavailable: source.err(),
        }
    }

    /// Confirmation applies to this existing pin only, never to browsing or copying.
    pub(super) fn displayable(&self) -> bool {
        !self.veiled && self.unavailable.is_none()
    }
}

#[test]
fn edge_layout_accepts_only_the_available_pin_confirmed_for_display() {
    use kinshoko_core::library::ReferenceImage;

    let image = ReferenceImage {
        id: "image".into(),
        width: 480,
        height: 600,
        sealed: true,
    };
    let pin = SavedPin::reference("pin", "lib", &image, None, Placement::default()).unwrap();
    let mut other = pin.clone();
    other.id = "other".into();
    let mut veils = PinVeils::new(true);
    let look = |veils: &PinVeils, pin: &SavedPin| PinAppearance::new(pin, veils, Ok(image.sealed));
    assert!(!look(&veils, &pin).displayable());
    veils.reveal(&pin.id);
    assert!(look(&veils, &pin).displayable());
    assert!(look(&veils, &pin).copy_blocked);
    assert!(!look(&veils, &other).displayable());
    assert!(!PinAppearance::new(&pin, &veils, Err("missing".into())).displayable());
    veils.set_safe_mode(false);
    veils.set_safe_mode(true);
    assert!(!look(&veils, &pin).displayable());
}

/// 钉图此刻要不要原位遮蔽（模糊并显示小圆锁，见 [`kinshoko_core::desktop::PinVeils`]）、能不能复制，以及暂时
/// 不能显示的原因（资料库没登记、不可用、图已删除、原图缺失，#66）。资料库钉图经参考视角核对：活动资料库现取句柄，
/// 未激活的已登记资料库只读打开（#66）。会查资料库，不要持有桌面状态的锁调用。
pub(super) fn appearance(app: &AppHandle, pin: &SavedPin) -> PinAppearance {
    // 核对不了（资料库没登记、不可用、图已不在）时 sealed 为 None，安全模式开启时按被封印处理。
    let source = match &pin.content {
        PinContent::Reference {
            library_id,
            image_id,
            ..
        } => crate::library::with_references(app, |refs| refs.image(library_id, image_id))
            .map(|image| image.sealed)
            .map_err(|reason| crate::ui_text::unavailable(&reason)),
        PinContent::Capture { .. } => Ok(false),
    };
    let veils = lock(&state(app).veils);
    PinAppearance::new(pin, &veils, source)
}

/// 资料库钉图要显示的文件：`size` 为 `full`（1:1）或 `fit-<像素>`（整张缩到的宽度）。经参考视角读取；
/// 资料库没有激活时只读打开它（不切换活动库，#66）。会读文件，不要在主线程上调用。
pub fn reference_file(app: &AppHandle, pin: &str, size: &str) -> Option<std::path::PathBuf> {
    let saved = lock(&state(app).store).get(pin).cloned()?;
    let PinContent::Reference {
        library_id,
        image_id,
        ..
    } = &saved.content
    else {
        return None;
    };
    let lens = crate::library::with_references(app, |refs| refs.lens(library_id)).ok()?;
    let file = if size == "full" {
        lens.display(image_id)
    } else {
        lens.display_scaled(image_id, size.strip_prefix("fit-")?.parse().ok()?)
    };
    file.ok().map(|f| f.path)
}

/// 打开一个钉图（新钉的、启动时恢复的、换到桌面上的）：交给原生钉图（[`native`]），窗口建好之前
/// 就返回；打不开时原生钉图写运行日志并收掉本次运行的记录，状态留到下次启动。
/// 截图历史此前已经记下它被钉住。
pub fn open_pin(app: &AppHandle, pin: &SavedPin) {
    super::super::timing("pin.window.begin");
    let cancel_open = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false));
    lock(&state(app).pins).insert(
        pin.id.clone(),
        PinRecord {
            capture_id: pin.capture_id().map(str::to_owned),
            closing: false,
            cancel_open: cancel_open.clone(),
            watching: false,
            close_trace: Default::default(),
            content: pin.rect(),
            click_through: false,
            shown: false,
        },
    );
    let Some(above) = lock(&state(app).store).desk().pins_above(&pin.id) else {
        let (app, id) = (app.clone(), pin.id.clone());
        std::thread::spawn(move || {
            alignment::native_report(&app, alignment::NativeReport::Failed(id));
        });
        return;
    };
    let version = native::begin_open(&pin.id);
    native::open(
        app,
        native::Frame::at_home(pin.clone(), look(app, pin, version)),
        cancel_open,
        above,
    );
}
