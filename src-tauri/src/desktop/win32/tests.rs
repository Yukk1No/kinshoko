use super::*;
use kinshoko_core::desktop::{
    CaptureSelection, CaptureSurface, OriginalPixels, Placement, Region, SavedPin, ScreenRect,
    Screenshot,
};
use kinshoko_core::library::ReferenceImage;
use windows_sys::Win32::Graphics::Dwm::DWMWA_CLOAK;
use windows_sys::Win32::Graphics::Gdi::{CombineRgn, RGN_OR, SetWindowRgn};
use windows_sys::Win32::UI::WindowsAndMessaging::{
    CreateWindowExW, DestroyWindow, SW_SHOWNOACTIVATE, SetLayeredWindowAttributes, ShowWindow,
    WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW, WS_EX_TOPMOST, WS_EX_TRANSPARENT, WS_POPUP,
};

#[test]
fn disk_space_is_known_for_an_existing_directory_only() {
    let root = tempfile::tempdir().unwrap();
    let directory = root.path().join("backup target");
    std::fs::create_dir(&directory).unwrap();
    assert!(available_disk_bytes(&directory).is_some());
    assert_eq!(available_disk_bytes(&directory.join("missing")), None);
}

/// 窗口区域：这些矩形的并集（相对窗口左上角的左、上、右、下，物理像素），只在区域里显示、接点击。
/// 没有矩形时什么都不显示、不接点击。窗口已经不在时返回 false。
fn set_window_region(hwnd: isize, rects: &[(i32, i32, i32, i32)]) -> bool {
    let hwnd = hwnd as HWND;
    // SAFETY：IsWindow 接受任意值；已销毁的句柄只会让它返回 0。
    if unsafe { IsWindow(hwnd) } == 0 {
        return false;
    }
    // SAFETY：只传值；失败时返回空句柄。
    let region = unsafe { CreateRectRgn(0, 0, 0, 0) };
    if region.is_null() {
        return false;
    }
    for &(l, t, r, b) in rects {
        // SAFETY：只传值；`part` 合并后在这里释放，`region` 由本函数持有。
        unsafe {
            let part = CreateRectRgn(l, t, r, b);
            if !part.is_null() {
                CombineRgn(region, region, part, RGN_OR);
                DeleteObject(part);
            }
        }
    }
    // SAFETY：`hwnd` 刚确认有效；成功后区域归系统所有，失败时由这里释放。
    let ok = unsafe { SetWindowRgn(hwnd, region, 1) } != 0;
    if !ok {
        // SAFETY：上面创建、没有交给系统的区域，只释放一次。
        unsafe { DeleteObject(region) };
    }
    ok
}

/// 测试用的顶层窗口，离开作用域时销毁。
struct Window(HWND);
impl Window {
    fn new(rect: ScreenRect, ex_style: u32) -> Self {
        let class: Vec<u16> = "STATIC\0".encode_utf16().collect();
        // SAFETY：系统内置的 STATIC 窗口类；参数都是本函数持有的值。
        let hwnd = unsafe {
            CreateWindowExW(
                ex_style | WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE,
                class.as_ptr(),
                ptr::null(),
                WS_POPUP,
                rect.x,
                rect.y,
                rect.width as i32,
                rect.height as i32,
                ptr::null_mut(),
                ptr::null_mut(),
                ptr::null_mut(),
                ptr::null(),
            )
        };
        assert!(!hwnd.is_null(), "创建测试窗口失败");
        Self(hwnd)
    }
    fn show(self) -> Self {
        // SAFETY：句柄由本测试创建，尚未销毁。
        unsafe { ShowWindow(self.0, SW_SHOWNOACTIVATE) };
        self
    }
}
impl Drop for Window {
    fn drop(&mut self) {
        // SAFETY：句柄由本测试创建，只销毁一次。
        unsafe { DestroyWindow(self.0) };
    }
}

fn rect(x: i32, y: i32, width: u32, height: u32) -> ScreenRect {
    ScreenRect {
        x,
        y,
        width,
        height,
    }
}

/// #125：Raycast 之类的启动器常驻一个“可见”、置顶、鼠标穿透、整窗透明度为 0 的窗口，
/// 云化（cloaked）的窗口同样不画任何东西。它们不能把下面的参考图算成被遮住，
/// 否则选区完全落在图内也只读屏幕像素。真正画在上面的窗口仍算遮挡。
#[test]
fn windows_that_draw_nothing_do_not_cover_the_reference() {
    // 本机验收的几何：110% 缩放、窗口最大化，1117×701 的图按原始像素显示在 (722, 374)。
    let shown = rect(722, 374, 1117, 701);
    let main = Window::new(shown, 0).show();
    // 桌面上别的窗口（通知、其他程序）随时可能出现在上面；只比较本测试自己加上去的窗口。
    let before = covering_windows(main.0 as isize).expect("Z 序可遍历");
    let invisible = Window::new(shown, WS_EX_TOPMOST | WS_EX_LAYERED | WS_EX_TRANSPARENT);
    // SAFETY：句柄由本测试创建。
    assert_ne!(
        unsafe { SetLayeredWindowAttributes(invisible.0, 0, 0, LWA_ALPHA) },
        0
    );
    let invisible = invisible.show();
    let cloaked = Window::new(shown, WS_EX_TOPMOST);
    let cloak: i32 = 1;
    // SAFETY：句柄由本测试创建；值是本函数持有的 BOOL。
    let hr = unsafe {
        DwmSetWindowAttribute(
            cloaked.0,
            DWMWA_CLOAK as u32,
            (&cloak as *const i32).cast(),
            size_of::<i32>() as u32,
        )
    };
    assert_eq!(hr, 0, "云化测试窗口失败");
    let cloaked = cloaked.show();
    let corner = rect(722, 374, 40, 30);
    let opaque = Window::new(corner, WS_EX_TOPMOST).show();
    // 铺满显示器、窗口区域只盖住一小块的窗口（例如以前的钉图层，#193）：按区域算遮挡，
    // 不按外框；区域为空（什么都不显示）的不算。
    let pinned = rect(1800, 1000, 30, 20);
    let big = Window::new(rect(0, 0, 2560, 1440), WS_EX_TOPMOST);
    // 两个分开的钉图：它们之间的空隙不算遮挡。
    let apart = rect(100, 100, 30, 20);
    assert!(set_window_region(
        big.0 as isize,
        &[(1800, 1000, 1830, 1020), (100, 100, 130, 120)]
    ));
    let big = big.show();
    let empty = Window::new(rect(0, 0, 2560, 1440), WS_EX_TOPMOST);
    assert!(set_window_region(empty.0 as isize, &[]));
    let empty = empty.show();

    let mut covered = covering_windows(main.0 as isize).expect("Z 序可遍历");
    for r in &before {
        if let Some(i) = covered.iter().position(|c| c == r) {
            covered.remove(i);
        }
    }
    // 不画任何东西的窗口不算遮挡，真正画在上面的窗口仍算；有窗口区域的按区域算。
    assert_eq!(covered, vec![apart, pinned, corner]);

    let image = ReferenceImage {
        id: "a".into(),
        width: 1117,
        height: 701,
        sealed: false,
    };
    let surfaces = [CaptureSurface {
        pin: SavedPin::reference("a", "library", &image, None, Placement::default()).unwrap(),
        shown,
        visible: shown,
        covered,
    }];
    let screen = Screenshot {
        image: image::RgbaImage::new(1, 1),
        icc: None,
    };
    let readout = |region: Region| {
        CaptureSelection {
            screen: &screen,
            origin: (0, 0),
            region,
            references: &surfaces,
        }
        .original_pixels()
    };
    // 图中央约 100×80 CSS px 的选区（111×89 物理像素）：原始像素。
    let inside = Region {
        x: 1225,
        y: 680,
        width: 111,
        height: 89,
    };
    assert_eq!(
        readout(inside),
        Some(OriginalPixels {
            width: 111,
            height: 89
        })
    );
    // 跨出图片左缘：屏幕像素。
    let crossing = Region {
        x: 672,
        y: 680,
        width: 111,
        height: 89,
    };
    assert_eq!(readout(crossing), None);
    drop((empty, big, opaque, cloaked, invisible));
}

/// #194：钉图菜单窗口关掉系统的显示、隐藏过渡。窗口已销毁时如实报告失败。
#[test]
fn transitions_can_be_turned_off_for_a_live_window_only() {
    let window = Window::new(rect(0, 0, 200, 100), WS_EX_TOPMOST);
    let hwnd = window.0 as isize;
    assert!(disable_transitions(hwnd));
    drop(window);
    assert!(!disable_transitions(hwnd));
}

/// #275：钉图菜单窗口标成工具窗口，Chromium 的遮挡判定才跳过它。窗口已销毁时如实报告失败。
#[test]
fn a_plain_window_becomes_a_tool_window() {
    let class: Vec<u16> = "STATIC\0".encode_utf16().collect();
    // SAFETY：系统内置的 STATIC 窗口类；参数都是本函数持有的值。没有工具窗口样式。
    let hwnd = unsafe {
        CreateWindowExW(
            WS_EX_NOACTIVATE,
            class.as_ptr(),
            ptr::null(),
            WS_POPUP,
            0,
            0,
            200,
            100,
            ptr::null_mut(),
            ptr::null_mut(),
            ptr::null_mut(),
            ptr::null(),
        )
    };
    assert!(!hwnd.is_null(), "创建测试窗口失败");
    let window = Window(hwnd);
    // SAFETY：句柄由本测试创建，在 `window` 销毁之前有效。
    let style = || unsafe { GetWindowLongW(window.0, GWL_EXSTYLE) } as u32;
    assert_eq!(style() & WS_EX_TOOLWINDOW, 0);
    assert!(make_tool_window(hwnd as isize));
    assert_ne!(style() & WS_EX_TOOLWINDOW, 0);
    assert_ne!(style() & WS_EX_NOACTIVATE, 0, "别的样式不变");
    drop(window);
    assert!(!make_tool_window(hwnd as isize));
}

#[test]
fn guide_is_topmost_without_activation_even_after_a_capture_cycle() {
    use windows_sys::Win32::UI::WindowsAndMessaging::WS_EX_APPWINDOW;
    let strip = Window::new(rect(10, 20, 200, 50), WS_EX_APPWINDOW);
    let hwnd = strip.0 as isize;
    for _ in 0..2 {
        // SAFETY: simulate a toolkit style rebuild on our own hidden HWND.
        unsafe { SetWindowLongW(strip.0, GWL_EXSTYLE, WS_EX_APPWINDOW as i32) };
        assert!(guide_visible(hwnd, true));
        assert_ne!(foreground_window().map(|pair| pair.0), Some(hwnd));
        // SAFETY: the test owns the window until the end of this scope.
        let style = unsafe { GetWindowLongW(strip.0, GWL_EXSTYLE) } as u32;
        let required = WS_EX_TOPMOST | WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE;
        assert_eq!(style & (required | WS_EX_APPWINDOW), required);
        assert!(guide_visible(hwnd, false));
        // SAFETY: the window is hidden, still owned by the test.
        assert_eq!(unsafe { IsWindowVisible(strip.0) }, 0);
    }
}

/// 前台是不是游戏要用的窗口信息。窗口不显示、不拿前台。
#[test]
fn a_window_is_described_by_its_program_and_whether_it_fills_the_monitor() {
    use windows_sys::Win32::UI::WindowsAndMessaging::{GetSystemMetrics, SM_CXSCREEN, SM_CYSCREEN};
    // SAFETY：无指针参数，只读取系统设置。
    let (width, height) = unsafe {
        (
            GetSystemMetrics(SM_CXSCREEN) as u32,
            GetSystemMetrics(SM_CYSCREEN) as u32,
        )
    };
    let full = Window::new(rect(0, 0, width, height), 0);
    let described = front::describe(full.0).unwrap();
    assert!(described.ours);
    assert!(described.fills_monitor);
    let own = std::env::current_exe().unwrap();
    assert_eq!(described.exe.as_deref(), own.to_str());

    let smaller = Window::new(rect(0, 0, width, height - 1), 0);
    assert!(!front::describe(smaller.0).unwrap().fills_monitor);
    drop(smaller);
    assert_eq!(front::describe(ptr::null_mut()), None);
}

/// 事件一到就醒，不用等到下一次复查。用没有程序会听的事件号，不冒充真的前台切换。
#[test]
fn a_foreground_change_ends_the_wait_at_once() {
    use std::time::{Duration, Instant};
    use windows_sys::Win32::UI::Accessibility::NotifyWinEvent;
    const TEST_EVENT: u32 = 0x01FE;
    let window = Window::new(rect(0, 0, 10, 10), 0);
    let changes = front::FrontChanges::listen_to(TEST_EVENT).unwrap();
    // 先收掉建窗口留下的消息。
    changes.wait(Duration::from_millis(1));

    // SAFETY：窗口由本测试创建，尚未销毁。
    unsafe { NotifyWinEvent(TEST_EVENT, window.0, 0, 0) };
    let started = Instant::now();
    changes.wait(Duration::from_secs(20));
    assert!(started.elapsed() < Duration::from_secs(5));
}
