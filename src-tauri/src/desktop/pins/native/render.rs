//! 真正的渲染层：一个渲染线程持有 GPU 设备、各钉图的源图与 Surface、查找表；读图与颜色转换在
//! 另起的读图线程上，转好的像素交给渲染线程上传。没有钉图时不建设备，最后一张丢掉后释放。
//!
//! GPU 设备丢失（驱动重启、远程桌面切换）时丢掉所有 Surface、图、查找表与设备，报
//! [`RenderEvent::DeviceLost`]，由编排重新挂上、重新读图。出错时与空闲时每 [`LOST_POLL`] 查一次。

use std::collections::HashMap;
use std::sync::Arc;
use std::sync::mpsc::{Receiver, RecvTimeoutError, Sender, channel};
use std::thread::JoinHandle;
use std::time::{Duration, Instant};

use kinshoko_core::desktop::frame::SourceSize;
use kinshoko_core::desktop::pin_colour::{self, PinLut, PinPixels};
use kinshoko_core::desktop::{PinContent, SavedPin, ScreenRect};
use pin_render::{Image, Lut, LutData, Overlay, Pixels, Renderer, Surface};
use pin_shell::PinId;

use super::caption::{Caption, Painter};
use super::draw::draw_texture;
use super::port::{DrawJob, RenderEvent, RenderPort};
use super::surface::{self, Target};

/// 读钉图源图文件的字节（截图历史里的截图，或经参考视角取的派生图）。
pub type ReadSource = dyn Fn(&SavedPin, SourceSize) -> Result<Vec<u8>, String> + Send + Sync;
/// 渲染层的回报，在渲染线程或读图线程上调用。
pub type Notify = dyn Fn(RenderEvent) + Send + Sync;

/// 空闲时多久查一次设备丢没丢：钉图不动时也要在 1 秒内重新显示（#277）。
const LOST_POLL: Duration = Duration::from_millis(250);
/// 测试钩子：设了这个环境变量（毫秒数）时，进程里第一次建好 GPU 设备后过这么久模拟一次设备丢失
/// （`Renderer::simulate_device_loss`），真机验收量重新显示要多久。
const LOSE_DEVICE_ENV: &str = "KINSHOKO_PIN_LOSE_DEVICE_MS";

enum Msg {
    Attach(PinId, Result<[Target; 2], String>),
    /// 之后只收第 `seq` 次读的图。
    Want(PinId, u64),
    Forget(PinId),
    Upload {
        pin: PinId,
        seq: u64,
        size: SourceSize,
        pixels: PinPixels,
        cropped: bool,
    },
    /// 第 `seq` 次读图失败。经渲染线程转交，只报给还认得这张钉图的那一个编排：上一个编排留下的
    /// 读图线程拿着旧渲染线程的发送端，钉图编号又会从头用起。
    ReadFailed {
        pin: PinId,
        seq: u64,
        reason: String,
    },
    Draw(Box<DrawJob>),
    Detach(PinId),
    Stop,
}

/// [`RenderPort`] 的实现：方法只往渲染线程投消息。丢掉它时等渲染线程退出、释放 Surface 与设备，不等读图线程。
pub struct RenderThread {
    tx: Sender<Msg>,
    worker: Option<JoinHandle<()>>,
    stopped: Receiver<()>,
    read: Arc<ReadSource>,
    receipts: Receiver<(PinId, Option<u64>)>,
    wanted: HashMap<PinId, u64>,
    seq: u64,
}

impl RenderThread {
    pub fn start(read: Arc<ReadSource>, notify: Arc<Notify>) -> RenderThread {
        let (tx, rx) = channel();
        let (reported, receipts) = channel();
        let n = notify;
        let (done, stopped) = channel();
        let worker = std::thread::Builder::new()
            .name("pin-render".into())
            .spawn(move || {
                let lose_after = std::env::var(LOSE_DEVICE_ENV)
                    .ok()
                    .and_then(|ms| ms.parse().ok())
                    .map(Duration::from_millis);
                Worker {
                    reported: Some(reported),
                    lose_after,
                    ..Worker::default()
                }
                .run(&rx, &*n);
                drop(n);
                let _ = done.send(());
            })
            .expect("建渲染线程");
        RenderThread {
            tx,
            worker: Some(worker),
            stopped,
            read,
            receipts,
            wanted: HashMap::new(),
            seq: 0,
        }
    }
}

impl RenderThread {
    pub fn stop_for_exit(&self) -> bool {
        let _ = self.tx.send(Msg::Stop);
        self.stopped.recv_timeout(Duration::from_secs(2)).is_ok()
    }
}

impl Drop for RenderThread {
    fn drop(&mut self) {
        let _ = self.tx.send(Msg::Stop);
        if let Some(worker) = self.worker.take() {
            let _ = worker.join();
        }
    }
}

// A load may already be in the UI inbox when a library disappears. The
// worker is the sole producer of load events. Pair them in FIFO order with
// their request numbers, including failures, before looking up a live pin.
pub trait LoadReceipts: RenderPort {
    fn forget_source(&mut self, pin: PinId);
    fn accept_load(&mut self, pin: PinId) -> bool;
}

impl LoadReceipts for RenderThread {
    fn forget_source(&mut self, pin: PinId) {
        self.wanted.remove(&pin);
        let _ = self.tx.send(Msg::Forget(pin));
    }

    fn accept_load(&mut self, pin: PinId) -> bool {
        self.receipts.try_recv().is_ok_and(|(id, seq)| {
            pin == id && seq.is_none_or(|seq| self.wanted.get(&pin) == Some(&seq))
        })
    }
}

impl RenderPort for RenderThread {
    fn attach(&mut self, pin: PinId, targets: [wgpu::SurfaceTargetUnsafe; 2]) {
        let [a, b] = targets.each_ref().map(Target::of);
        let _ = self.tx.send(Msg::Attach(pin, a.and_then(|a| Ok([a, b?]))));
    }

    fn load(&mut self, pin: PinId, state: &SavedPin, size: SourceSize) {
        self.seq += 1;
        let seq = self.seq;
        self.wanted.insert(pin, seq);
        let _ = self.tx.send(Msg::Want(pin, seq));
        let (tx, read, state) = (self.tx.clone(), self.read.clone(), state.clone());
        let crop = size.upload_crop(&state);
        let spawned =
            std::thread::Builder::new()
                .name("pin-read".into())
                .spawn(move || {
                    match read(&state, size).and_then(|bytes| decode(&state, &bytes, crop)) {
                        Ok(pixels) => {
                            let _ = tx.send(Msg::Upload {
                                pin,
                                seq,
                                size,
                                pixels,
                                cropped: crop.is_some(),
                            });
                        }
                        Err(reason) => {
                            let _ = tx.send(Msg::ReadFailed { pin, seq, reason });
                        }
                    }
                });
        if let Err(e) = spawned {
            let _ = self.tx.send(Msg::ReadFailed {
                pin,
                seq,
                reason: e.to_string(),
            });
        }
    }

    fn draw(&mut self, job: DrawJob) {
        let _ = self.tx.send(Msg::Draw(Box::new(job)));
    }

    fn detach(&mut self, pin: PinId) -> bool {
        self.wanted.remove(&pin);
        self.tx.send(Msg::Detach(pin)).is_ok()
    }
}

/// 截图按截图时显示器的配置文件展开；资料库的图按派生图管线的色彩规则转到线性工作空间。
fn decode(
    state: &SavedPin,
    bytes: &[u8],
    crop: Option<kinshoko_core::desktop::Region>,
) -> Result<PinPixels, String> {
    match state.content {
        PinContent::Capture { .. } => pin_colour::screenshot_crop(bytes, crop),
        PinContent::Reference { .. } => pin_colour::derivative_crop(bytes, crop),
    }
    .map_err(|e| e.to_string())
}

#[derive(Default)]
struct Slot {
    pending_targets: Option<[Target; 2]>,
    surfaces: Option<[Surface; 2]>,
    image: Option<Image>,
    // Belongs to the uploaded image, even while a new zoom level is loading.
    cropped: bool,
    /// 源图的配置文件（查找表的源空间）。
    source: Option<Arc<[u8]>>,
    want: u64,
    /// 上一次画的说明层：画它时的说明、内容尺寸、缩放比例（千分之一）与主题。
    caption: Option<CaptionOverlay>,
}

type CaptionKey = (Caption, (u32, u32), u32, bool);

struct CaptionOverlay {
    key: CaptionKey,
    image: Overlay,
    at: (i32, i32),
    lock: Option<ScreenRect>,
}

/// 读不到图时的占位：中性灰（沿用以前钉图层的 #8d8d8d）。
const PLACEHOLDER: [u8; 4] = [0x8d, 0x8d, 0x8d, 255];

type LutKey = (Option<Arc<[u8]>>, Option<Arc<[u8]>>);

#[derive(Default)]
struct Worker {
    reported: Option<Sender<(PinId, Option<u64>)>>,
    renderer: Option<Renderer>,
    pins: HashMap<PinId, Slot>,
    luts: HashMap<LutKey, Arc<Lut>>,
    painter: Painter,
    /// 占位的 1×1 灰图（第一次要时上传）。
    placeholder: Option<Image>,
    /// 测试钩子 [`LOSE_DEVICE_ENV`]：还没排上时是多久以后，排上后是哪一刻。
    lose_after: Option<Duration>,
    lose_at: Option<Instant>,
}

impl Worker {
    fn report_load(
        &self,
        notify: &Notify,
        pin: PinId,
        seq: Option<u64>,
        result: Result<SourceSize, String>,
    ) {
        if let Some(reported) = &self.reported {
            let _ = reported.send((pin, seq));
        }
        notify(match result {
            Ok(size) => RenderEvent::Loaded { pin, size },
            Err(reason) => RenderEvent::LoadFailed { pin, reason },
        });
    }

    fn run(mut self, rx: &Receiver<Msg>, notify: &Notify) {
        loop {
            let wait = self.lose_at.map_or(LOST_POLL, |t| {
                t.saturating_duration_since(Instant::now()).min(LOST_POLL)
            });
            let msg = match rx.recv_timeout(wait) {
                Ok(msg) => msg,
                Err(RecvTimeoutError::Timeout) => {
                    if self.lose_at.is_some_and(|t| Instant::now() >= t) {
                        self.lose_at = None;
                        if let Some(r) = &self.renderer {
                            r.simulate_device_loss();
                        }
                    }
                    self.recover(notify);
                    continue;
                }
                Err(RecvTimeoutError::Disconnected) => break,
            };
            match msg {
                Msg::Stop => break,
                Msg::Attach(pin, targets) => {
                    if let Err(reason) = self.attach(pin, targets)
                        && !self.recover(notify)
                    {
                        self.report_load(notify, pin, None, Err(reason));
                    }
                }
                Msg::Forget(pin) => {
                    if let Some(slot) = self.pins.get_mut(&pin) {
                        slot.want = 0;
                        slot.image = None;
                        slot.source = None;
                    }
                }
                Msg::Want(pin, seq) => {
                    if let Some(p) = self.pins.get_mut(&pin) {
                        p.want = seq;
                    }
                }
                Msg::Upload {
                    pin,
                    seq,
                    size,
                    pixels,
                    cropped,
                } => match self.upload(pin, seq, pixels, cropped) {
                    Ok(true) => self.report_load(notify, pin, Some(seq), Ok(size)),
                    Ok(false) => {}
                    Err(reason) => {
                        if !self.recover(notify) {
                            self.report_load(notify, pin, Some(seq), Err(reason));
                        }
                    }
                },
                Msg::ReadFailed { pin, seq, reason } => {
                    if self.pins.get(&pin).is_some_and(|p| p.want == seq) {
                        self.report_load(notify, pin, Some(seq), Err(reason));
                    }
                }
                Msg::Draw(job) => {
                    let pin = job.pin;
                    let result = self.draw(&job);
                    if result.is_err() {
                        // 先报丢失：编排随之作废路上的绘制，这一帧的失败就不算数。
                        self.recover(notify);
                    }
                    notify(RenderEvent::Drawn { pin, result });
                }
                Msg::Detach(pin) => {
                    self.pins.remove(&pin);
                    if self.pins.is_empty() {
                        // 先丢查找表，再丢设备。
                        self.luts.clear();
                        self.placeholder = None;
                        self.renderer = None;
                    }
                    notify(RenderEvent::Detached { pin });
                }
            }
        }
    }

    fn renderer(&mut self) -> Result<&Renderer, String> {
        if self.renderer.is_none() {
            self.renderer = Some(Renderer::new().map_err(|e| e.to_string())?);
            if let Some(after) = self.lose_after.take() {
                self.lose_at = Some(Instant::now() + after);
            }
        }
        Ok(self.renderer.as_ref().expect("刚建好"))
    }

    /// 设备丢了：丢掉 Surface、图、说明层、查找表与设备（先丢用它的，再丢它），报
    /// [`RenderEvent::DeviceLost`]，返回真。钉图的登记与要的图（`want`）留着。
    fn recover(&mut self, notify: &Notify) -> bool {
        if !self.renderer.as_ref().is_some_and(Renderer::is_lost) {
            return false;
        }
        for slot in self.pins.values_mut() {
            slot.pending_targets = None;
            slot.surfaces = None;
            slot.image = None;
            slot.source = None;
            slot.caption = None;
        }
        self.luts.clear();
        self.placeholder = None;
        self.renderer = None;
        notify(RenderEvent::DeviceLost);
        true
    }

    fn attach(&mut self, pin: PinId, targets: Result<[Target; 2], String>) -> Result<(), String> {
        // 先登记：建不起来也要等 Detach 才算完。
        let slot = self.pins.entry(pin).or_default();
        slot.surfaces = None;
        slot.pending_targets = targets.as_ref().ok().copied();
        targets.map(|_| ())
    }

    // Attach precedes the asynchronous read. A Stop or Detach during that read must
    // not queue behind adapter discovery and device creation for an undrawn pin.
    // The shell owns both visuals until Detached. Device loss invalidates both.
    fn ensure_surfaces(&mut self, pin: PinId) -> Result<(), String> {
        let Some(targets) = self.pins.get(&pin).and_then(|slot| slot.pending_targets) else {
            return Ok(());
        };
        let surfaces = surface::surfaces(self.renderer()?, targets).map_err(|e| e.to_string())?;
        let slot = self.pins.get_mut(&pin).expect("registered target");
        slot.pending_targets = None;
        slot.surfaces = Some(surfaces);
        Ok(())
    }

    /// 是最近一次要的图时上传，返回真。
    fn upload(
        &mut self,
        pin: PinId,
        seq: u64,
        pixels: PinPixels,
        cropped: bool,
    ) -> Result<bool, String> {
        if self.pins.get(&pin).is_none_or(|p| p.want != seq) {
            return Ok(false);
        }
        let image = self
            .renderer()?
            .upload(Pixels {
                width: pixels.width,
                height: pixels.height,
                rgba: &pixels.rgba,
            })
            .map_err(|e| e.to_string())?;
        let slot = self.pins.get_mut(&pin).expect("上面查过");
        slot.image = Some(image);
        slot.cropped = cropped;
        slot.source = pixels.source.map(Arc::from);
        Ok(true)
    }

    fn draw(&mut self, job: &DrawJob) -> Result<Option<ScreenRect>, String> {
        self.ensure_surfaces(job.pin)?;
        let slot = self.pins.get(&job.pin).ok_or("钉图不在渲染层")?;
        // 占位不用源图，也就没有源图的配置文件：按 sRGB。
        let source = if job.placeholder {
            None
        } else {
            slot.source.clone()
        };
        let key = (source, job.display.clone());
        let image_lut = self.ensure_lut(&key)?;
        // UI colours start in sRGB even over wide-gamut screenshots.
        let ui = if key.0.is_some() {
            Some(self.ensure_lut(&(None, job.display.clone()))?)
        } else {
            None
        };
        if job.placeholder && self.placeholder.is_none() {
            let png = encode_png(PLACEHOLDER)?;
            let pixels = pin_colour::derivative(&png)?;
            let image = self
                .renderer()?
                .upload(Pixels {
                    width: pixels.width,
                    height: pixels.height,
                    rgba: &pixels.rgba,
                })
                .map_err(|e| e.to_string())?;
            self.placeholder = Some(image);
        }
        self.paint_caption(job)?;
        let renderer = self.renderer.as_ref().ok_or("没有 GPU 设备")?;
        let slot = self.pins.get_mut(&job.pin).ok_or("钉图不在渲染层")?;
        let image = if job.placeholder {
            self.placeholder.as_ref().ok_or("没有占位图")?
        } else {
            slot.image.as_ref().ok_or("还没有图")?
        };
        let overlay = slot.caption.as_ref();
        let surface = slot
            .surfaces
            .as_mut()
            .ok_or("没有窗口画面")?
            .get_mut(job.slot)
            .ok_or("没有这个槽")?;
        let mut draw = draw_texture(
            job,
            (image.width(), image.height()),
            slot.cropped,
            overlay.map(|o| (&o.image, o.at)),
        );
        draw.ui_lut = ui.as_deref();
        renderer
            .draw(surface, image, &draw, &image_lut)
            .map_err(|e| e.to_string())?;
        Ok(overlay.and_then(|o| o.lock))
    }

    fn ensure_lut(&mut self, key: &LutKey) -> Result<Arc<Lut>, String> {
        if let Some(lut) = self.luts.get(key) {
            return Ok(Arc::clone(lut));
        }
        let pin_colour::DisplayLut { lut, fallback } =
            pin_colour::display_lut(key.0.as_deref(), key.1.as_deref());
        if let Some(reason) = fallback {
            crate::run_log::warn("pin ICC fallback", reason);
        }
        let renderer = self.renderer()?;
        let lut = match &lut {
            PinLut::Identity => renderer.lut(LutData::Identity),
            PinLut::Table {
                clut,
                curve,
                linear,
            } => renderer.lut(LutData::Table {
                clut,
                curve,
                linear: *linear,
            }),
        }
        .map_err(|e| e.to_string())?;
        let lut = Arc::new(lut);
        self.luts.insert(key.clone(), Arc::clone(&lut));
        Ok(lut)
    }

    /// 说明层变了（或内容尺寸变了）才重画、重新上传。
    fn paint_caption(&mut self, job: &DrawJob) -> Result<(), String> {
        let size = (job.content.width, job.content.height);
        let key: CaptionKey = (
            job.caption.clone(),
            size,
            (job.display_scale * 1000.0).round() as u32,
            job.dark,
        );
        let slot = self.pins.get(&job.pin).ok_or("钉图不在渲染层")?;
        if slot.caption.as_ref().map(|o| &o.key) == Some(&key)
            || (job.caption.is_empty() && slot.caption.is_none())
        {
            return Ok(());
        }
        let painted = self
            .painter
            .paint(&job.caption, size, job.display_scale, job.dark);
        let overlay = match painted {
            Some(p) => {
                let image = self
                    .renderer()?
                    .overlay(p.width, p.height, &p.rgba)
                    .map_err(|e| e.to_string())?;
                Some(CaptionOverlay {
                    key,
                    image,
                    at: p.at,
                    lock: p.lock,
                })
            }
            None => None,
        };
        if let Some(slot) = self.pins.get_mut(&job.pin) {
            slot.caption = overlay;
        }
        Ok(())
    }
}

/// 一个像素的 PNG（占位图走与派生图相同的颜色管线）。
fn encode_png(rgba: [u8; 4]) -> Result<Vec<u8>, String> {
    let mut out = std::io::Cursor::new(Vec::new());
    image::RgbaImage::from_raw(1, 1, rgba.to_vec())
        .ok_or("占位图")?
        .write_to(&mut out, image::ImageFormat::Png)
        .map_err(|e| e.to_string())?;
    Ok(out.into_inner())
}

#[cfg(test)]
mod tests {
    use std::sync::Mutex;

    use super::*;

    #[test]
    fn queued_receipts_cannot_satisfy_a_same_size_reload() {
        let mut render = RenderThread::start(Arc::new(|_, _| unreachable!()), Arc::new(|_| {}));
        let pin = PinId(1);
        let (tx, rx) = channel();
        render.receipts = rx;
        render.wanted.insert(pin, 1);
        tx.send((pin, Some(1))).unwrap();
        render.forget_source(pin);
        render.wanted.insert(pin, 2);
        tx.send((pin, Some(2))).unwrap();
        assert!(!render.accept_load(pin));
        assert!(render.accept_load(pin));
    }

    #[cfg(windows)]
    #[test]
    fn attaching_while_the_reader_is_blocked_does_not_start_the_gpu() {
        use pin_shell::PinShell;
        use pin_shell::windows::WinShell;

        let mut shell = WinShell::new(|| {}).unwrap();
        let pin = PinId(1);
        let windows = shell.create(pin).unwrap();
        let targets = windows.each_ref().map(|t| Target::of(t).unwrap());
        let mut worker = Worker::default();
        worker.attach(pin, Ok(targets)).unwrap();
        assert!(worker.renderer.is_none());
        assert!(worker.pins[&pin].surfaces.is_none());

        let (tx, rx) = channel();
        tx.send(Msg::Want(pin, 1)).unwrap();
        tx.send(Msg::Detach(pin)).unwrap();
        tx.send(Msg::Stop).unwrap();
        let seen = Arc::new(Mutex::new(Vec::new()));
        let log = seen.clone();
        worker.run(&rx, &move |e| log.lock().unwrap().push(e));
        assert_eq!(*seen.lock().unwrap(), [RenderEvent::Detached { pin }]);
        assert_eq!(shell.close_observed(pin, Default::default()), [true; 2]);
    }

    #[cfg(windows)]
    #[test]
    fn first_draw_materializes_both_targets_and_detach_releases_them() {
        use pin_shell::PinShell;
        use pin_shell::windows::WinShell;

        let mut shell = WinShell::new(|| {}).unwrap();
        let pin = PinId(1);
        let windows = shell.create(pin).unwrap();
        let targets = windows.each_ref().map(|t| Target::of(t).unwrap());
        let mut worker = Worker::default();
        worker.attach(pin, Ok(targets)).unwrap();
        worker.ensure_surfaces(pin).unwrap();
        assert!(worker.pins[&pin].pending_targets.is_none());
        assert!(worker.pins[&pin].surfaces.is_some());
        let (tx, rx) = channel();
        tx.send(Msg::Detach(pin)).unwrap();
        tx.send(Msg::Stop).unwrap();
        let (done, receipt) = channel();
        worker.run(&rx, &move |event| done.send(event).unwrap());
        assert_eq!(receipt.try_recv().unwrap(), RenderEvent::Detached { pin });
        assert_eq!(shell.close_observed(pin, Default::default()), [true; 2]);
    }

    #[test]
    fn a_lost_device_is_dropped_with_everything_made_on_it_and_reported_once() {
        let mut worker = Worker::default();
        worker.pins.insert(PinId(1), Slot::default());
        if worker.renderer().is_err() {
            return; // 没有任何适配器（连 WARP 都没有）的机器上测不了。
        }
        let seen = Arc::new(Mutex::new(Vec::new()));
        let log = seen.clone();
        let notify = move |e| log.lock().unwrap().push(e);
        assert!(!worker.recover(&notify), "设备好好的");
        let key = (None, None);
        let first = worker.ensure_lut(&key).unwrap();
        assert!(Arc::ptr_eq(&first, &worker.ensure_lut(&key).unwrap()));
        drop(first);
        worker.renderer.as_ref().unwrap().simulate_device_loss();
        assert!(worker.recover(&notify));
        assert!(!worker.recover(&notify), "只报一次");
        assert_eq!(*seen.lock().unwrap(), [RenderEvent::DeviceLost]);
        assert!(worker.renderer.is_none() && worker.luts.is_empty());
        assert!(worker.pins.contains_key(&PinId(1)), "钉图的登记留着");
        assert!(worker.renderer().is_ok(), "之后再要设备就新建一个");
    }

    #[test]
    fn only_the_latest_read_of_a_pin_this_thread_knows_is_reported_failed() {
        let mut worker = Worker::default();
        worker.pins.insert(
            PinId(1),
            Slot {
                want: 2,
                ..Slot::default()
            },
        );
        let (tx, rx) = channel();
        for (pin, seq) in [(1, 1), (7, 2), (1, 2)] {
            tx.send(Msg::ReadFailed {
                pin: PinId(pin),
                seq,
                reason: format!("{pin}/{seq}"),
            })
            .unwrap();
        }
        drop(tx);
        let seen = Arc::new(Mutex::new(Vec::new()));
        let log = seen.clone();
        worker.run(&rx, &move |e| log.lock().unwrap().push(e));
        assert_eq!(
            *seen.lock().unwrap(),
            [RenderEvent::LoadFailed {
                pin: PinId(1),
                reason: "1/2".into()
            }]
        );
    }
}
