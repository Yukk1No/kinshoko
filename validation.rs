#[cfg(debug_assertions)]
pub(crate) fn validate_guide(app: AppHandle) {
    use image::{
        Delay, Frame,
        codecs::gif::{GifEncoder, Repeat},
    };
    use std::{
        thread::sleep,
        time::{Duration, Instant},
    };
    assert_eq!(app.config().identifier, "dev.kinshoko.guideclosetest");
    assert!(std::env::var_os("KINSHOKO_DATA_DIR").is_some());
    let out = std::path::PathBuf::from(std::env::var_os("PROBE_OUTPUT").unwrap());
    std::thread::spawn(move || {
        #[track_caller]
        fn wait(mut condition: impl FnMut() -> bool) {
            let until = Instant::now() + Duration::from_secs(15);
            while !condition() {
                assert!(Instant::now() < until, "condition timed out");
                sleep(Duration::from_millis(60));
            }
        }
        let pause = || sleep(Duration::from_millis(900));
        let main = app.get_webview_window("main").unwrap();
        let strip = || app.get_webview_window("guide");
        sleep(Duration::from_secs(4));
        assert!(strip().is_none());
        let case = std::env::var("PROBE_CASE").unwrap();
        let settings = crate::data_dirs::app_data(&app)
            .settings()
            .join("settings.json");
        let saved = |key: &str| -> Option<bool> {
            let value: serde_json::Value =
                serde_json::from_slice(&std::fs::read(&settings).ok()?).ok()?;
            value[key].as_bool()
        };
        let explained =
            || app.state::<crate::shell::CloseLesson>().at_close() == crate::shell::TrayHint::Guide;
        let send_cue = |scene: &str| {
            let scope = strip().unwrap();
            scope
                .eval(format!(
                    r#"window.__TAURI_INTERNALS__.invoke("plugin:event|emit", {{
                event:"guide-to-window",payload:{{kind:"cue",cue:{{scene:"{scene}"}}}}
            }}).catch(e=>document.title="probe-error-"+JSON.stringify(e))"#
                ))
                .unwrap();
            wait(|| {
                let title = scope.title().unwrap_or_default();
                assert!(!title.starts_with("probe-error-"), "{title}");
                explained() == matches!(scene, "stayAsk" | "stayClose")
            });
        };
        if case != "guided" {
            assert!(!explained());
            crate::open_guide(&app).unwrap();
            wait(|| strip().is_some_and(|w| w.is_visible().unwrap_or(false)));
            pause();
            let guide = strip().unwrap();
            send_cue("stayAsk");
            println!("PROBE {case} saw stayAsk via strip IPC");
            if case != "choices" {
                send_cue("stayClose");
            }
            match case.as_str() {
                "choices" => {}
                "declined" => {
                    main.eval(r#"window.__TAURI_INTERNALS__.invoke("change_setting", { change:{kind:"closeToTray",on:false} })"#).unwrap();
                    wait(|| saved("closeToTray") == Some(false));
                }
                "dismissed" => {
                    guide.eval(r#"window.__TAURI_INTERNALS__.invoke("plugin:event|emit",{event:"guide-to-window",payload:{kind:"gone",early:true}})"#).unwrap();
                    wait(|| !explained());
                }
                "destroyed" => {
                    crate::close_guide(&app).unwrap();
                    wait(|| strip().is_none() && !explained());
                }
                "early" => send_cue("pinPick"),
                _ => panic!("unrecognized case"),
            }
            println!(
                "PROBE {case} before close active={} residency={:?}",
                explained(),
                saved("closeToTray")
            );
            main.close().unwrap();
            if case == "declined" {
                return; // The real quit path must terminate the process on its own.
            }
            wait(|| app.get_webview_window("main").is_none());
            pause();
            assert!(crate::onboarding::read_guide_activity(app.clone()).closed);
            println!(
                "PROBE {case} after close trayHintShown={:?}",
                saved("trayHintShown")
            );
            app.exit(0);
            return;
        }
        let facts = || crate::onboarding::read_guide_activity(app.clone());
        // Take the production command route before the guide exists.
        let media = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        std::fs::create_dir_all(&media).unwrap();
        let png = media.join("sample.png");
        image::RgbaImage::from_fn(256, 160, |x, y| image::Rgba([x as u8, y as u8, 190, 255]))
            .save(&png)
            .unwrap();
        let script = r#"(async () => {
          const invoke = window.__TAURI_INTERNALS__.invoke;
          const { id: libraryId } = await invoke("plugin:library|create_library",{ parent: PARENT, name: "Probe" });
          await invoke("plugin:library|start_import",{ libraryId, source:{ paths:[PNG] } });
        })().catch(err => document.title = "probe-error-" + JSON.stringify(err))"#;
        main.eval(
            script
                .replace("PARENT", &serde_json::to_string(&media).unwrap())
                .replace("PNG", &serde_json::to_string(&png).unwrap()),
        )
        .unwrap();
        wait(|| {
            let title = main.title().unwrap();
            assert!(!title.starts_with("probe-error-"), "{title}");
            facts().imports_finished > 0
        });
        println!("PROBE before guide, import activity {:?}", facts());
        assert!(facts().added && !facts().importing);
        assert!(strip().is_none());
        main.unmaximize().unwrap();
        main.set_size(PhysicalSize::new(740u32, 500u32)).unwrap();
        main.set_position(PhysicalPosition::new(24i32, 20i32))
            .unwrap();
        main.set_focus().unwrap();
        pause();
        let display = xcap::Monitor::from_point(120, 120).unwrap();
        let screenshot = |name: &str| {
            let image = display.capture_image().unwrap();
            image.save(out.join(format!("{name}.png"))).unwrap();
            image
        };
        let foreground = || crate::desktop::win32::foreground_window().map(|p| p.0);
        let fg = foreground();
        let main_hwnd = main.hwnd().unwrap().0 as isize;
        println!("PROBE before focus {fg:?} main {main_hwnd}");
        assert_eq!(fg, Some(main_hwnd));
        let background = screenshot("01-before");
        let running = Arc::new(std::sync::atomic::AtomicBool::new(true));
        let active = running.clone();
        let file = out.join("guide.gif");
        let video = std::thread::spawn(move || {
            let display = xcap::Monitor::from_point(120, 120).unwrap();
            let mut gif = GifEncoder::new_with_speed(std::fs::File::create(file).unwrap(), 20);
            gif.set_repeat(Repeat::Infinite).unwrap();
            let mut frames = 0;
            for _ in 0..160 {
                if !active.load(Ordering::Relaxed) {
                    break;
                }
                let start = Instant::now();
                let frame = display.capture_image().unwrap();
                let frame =
                    image::imageops::thumbnail(&frame, 900, frame.height() * 900 / frame.width());
                gif.encode_frame(Frame::from_parts(
                    frame,
                    0,
                    0,
                    Delay::from_numer_denom_ms(300, 1),
                ))
                .unwrap();
                frames += 1;
                sleep(Duration::from_millis(300).saturating_sub(start.elapsed()));
            }
            println!("PROBE recorded {frames} frames");
            assert!(frames > 2);
        });
        pause();
        let opened = Instant::now();
        crate::open_guide(&app).unwrap();
        wait(|| strip().is_some_and(|w| w.is_visible().unwrap_or(false)));
        println!("PROBE visible by {:?} (60 ms polling)", opened.elapsed());
        let guide = strip().unwrap();
        pause();
        println!("PROBE foreground after {:?}", foreground());
        assert_eq!(foreground(), fg);
        let verify_style = || {
            use windows_sys::Win32::UI::WindowsAndMessaging::*;
            let bits = crate::desktop::win32::probe_style(guide.hwnd().unwrap().0 as isize);
            assert_ne!(foreground(), Some(guide.hwnd().unwrap().0 as isize));
            println!("PROBE unowned guide EXSTYLE {bits:#010x} no activation");
            let required = WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE | WS_EX_TOPMOST;
            assert_eq!(bits & (required | WS_EX_APPWINDOW), required);
        };
        verify_style();
        crate::open_guide(&app).unwrap();
        pause();
        assert_eq!(guide.hwnd().unwrap(), strip().unwrap().hwnd().unwrap());
        verify_style();
        screenshot("02-guide");
        let size = guide.outer_size().unwrap();
        println!("PROBE initial strip {size:?}");
        // Force a late size change like the one Tao can send after a DPI transition.
        guide.set_size(PhysicalSize::new(601u32, 82u32)).unwrap();
        pause();
        assert_eq!(guide.outer_size().unwrap(), size);
        main.set_position(PhysicalPosition::new(75i32, 35i32))
            .unwrap();
        pause();
        let p = guide.outer_position().unwrap();
        let m = main.outer_position().unwrap();
        let bottom = m.y + main.outer_size().unwrap().height as i32;
        println!("PROBE followed main {m:?} bottom {bottom} strip {p:?}");
        assert_eq!(p.x, m.x);
        assert_eq!(p.y, bottom + 10);
        verify_style();
        screenshot("03-moved");
        // A probe-only test color, never part of the placeholder.
        guide
            .eval(r#"(async () => {
                const {invoke, transformCallback} = window.__TAURI_INTERNALS__;
                await invoke("plugin:event|listen", {
                  event: "state-changed", target: {kind:"Any"},
                  handler: transformCallback(async ({payload}) => {
                    if (!payload.topics.includes("guide-activity")) return;
                    const next = await invoke("read_guide_activity");
                    if (next.capture === "cancelled") window.sawCancel = true;
                  }),
                });
                const snapshot = await invoke("read_guide_activity");
                if (snapshot.added && !snapshot.importing) document.body.style.background = "magenta";
              })()"#)
            .unwrap();
        pause();
        let (x, y) = ((p.x + 100) as u32, (p.y + 42) as u32);
        let shown = screenshot("04-marker");
        let marker = *shown.get_pixel(x, y);
        println!("PROBE visible pixel {marker:?}");
        assert_eq!(&marker.0[..3], &[255, 0, 255]);
        start(&app);
        wait(|| read(&app, |s| s.selecting(None).is_some()));
        let (token, pixel) = read(&app, |s| {
            let session = s.selecting(None).unwrap();
            (
                session.token.clone(),
                *session.frame.screen.image.get_pixel(x, y),
            )
        });
        println!(
            "PROBE frozen pixel {pixel:?} visible {}",
            guide.is_visible().unwrap()
        );
        let original = background.get_pixel(x, y);
        println!("PROBE original at ({x},{y}) {original:?}");
        assert_ne!(&pixel.0[..3], &marker.0[..3]);
        assert_eq!(&pixel.0[..3], &original.0[..3]);
        assert!(!guide.is_visible().unwrap());
        pause();
        screenshot("05-capture");
        cancel(&app, &token, false);
        wait(|| guide.is_visible().unwrap());
        pause();
        let restored = screenshot("06-restored");
        assert_eq!(*restored.get_pixel(x, y), marker);
        verify_style();
        assert_eq!(
            crate::onboarding::read_guide_activity(app.clone()).capture,
            Some(crate::onboarding::CaptureResult::Cancelled)
        );
        guide
            .eval("if(window.sawCancel) document.body.style.background='cyan'")
            .unwrap();
        pause();
        let notified = screenshot("06b-notified");
        assert_eq!(&notified.get_pixel(x, y).0[..3], &[0, 255, 255]);
        println!("PROBE strip IPC received previous import and live cancellation");
        guide.eval("document.body.style.background=''").unwrap();
        send_cue("stayClose");
        assert!(explained());
        main.close().unwrap();
        wait(|| app.get_webview_window("main").is_none());
        wait(|| saved("trayHintShown") == Some(true));
        send_cue("stayOpen");
        println!("PROBE guided close recorded trayHintShown, advanced to stayOpen");

        pause();
        assert_eq!(guide.outer_position().unwrap(), p);
        assert!(guide.is_visible().unwrap());
        verify_style();
        screenshot("07-main-closed");
        // F1 also works with no main window and the strip must still return.
        start(&app);
        wait(|| read(&app, |s| s.selecting(None).is_some()));
        let next = read(&app, |s| s.selecting(None).unwrap().token.clone());
        assert!(!guide.is_visible().unwrap());
        cancel(&app, &token, false); // stale token must not finish this capture
        assert!(!guide.is_visible().unwrap());
        assert_eq!(facts().captures_finished, 1);
        tauri::async_runtime::block_on(finish_capture(
            app.clone(),
            Region {
                x: 80,
                y: 48,
                width: 200,
                height: 160,
            },
            kinshoko_core::desktop::CaptureAction::Pin,
            next,
        ))
        .unwrap();
        wait(|| guide.is_visible().unwrap());
        assert!(facts().shot && facts().closed && facts().added);
        println!("PROBE capture while closed {:?}", facts());
        pause();
        screenshot("07b-pinned");
        let h = app.clone();
        app.run_on_main_thread(move || crate::shell::open_main_window(&h))
            .unwrap();
        wait(|| crate::onboarding::read_guide_activity(app.clone()).reopened);
        sleep(Duration::from_secs(3));
        screenshot("08-reopened");
        let reopened = app.get_webview_window("main").unwrap();
        reopened.eval(r#"(async () => {
            const delay = ms => new Promise(done=>setTimeout(done, ms));
            document.querySelector("button.search-find:not(.is-color)")?.click();
            await delay(200);
            const text = document.querySelector(".search-field input");
            text.focus();
            Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(text, "sample");
            text.dispatchEvent(new Event("input", {bubbles:true}));
            await delay(500);
            text.dispatchEvent(new KeyboardEvent("keydown", {key:"Enter",code:"Enter", bubbles:true, cancelable:true}));
        })()"#).unwrap();
        sleep(Duration::from_secs(2));
        screenshot("08a-find");
        println!("PROBE searched actual wall {:?}", facts());
        wait(|| facts().found);
        reopened.eval(r#"
            (() => {
              const card = document.querySelector("[data-wall-item]");
              card.focus();
              card.dispatchEvent(new KeyboardEvent("keydown", {key:" ", code:"Space", bubbles:true, cancelable:true}));
            })()"#).unwrap();
        pause();
        screenshot("08b-pick");
        println!("PROBE selected actual wall {:?}", facts());
        wait(|| facts().picked);
        reopened
            .eval(
                r#"
            document.querySelector("[data-wall-item]").dispatchEvent(
              new KeyboardEvent("keydown", {key:"p",code:"KeyP", bubbles:true, cancelable:true})
            )"#,
            )
            .unwrap();
        wait(|| facts().pinned);
        pause();
        screenshot("08c-pin");
        assert!(!facts().moved);
        wait(|| !crate::desktop::pins::capture_surfaces(&app).is_empty());
        let surface = crate::desktop::pins::capture_surfaces(&app).pop().unwrap();
        let pin_before = surface.selection.shown.x;
        crate::desktop::win32::probe_drag(surface.hwnd.unwrap());
        wait(|| facts().moved);
        pause();
        screenshot("08d-drag");
        let pin_after = crate::desktop::pins::capture_surfaces(&app)
            .pop()
            .unwrap()
            .selection
            .shown
            .x;
        println!(
            "PROBE reference client drag {pin_before} to {pin_after} {:?}",
            facts()
        );
        assert_ne!(pin_before, pin_after);
        assert!(
            facts().found
                && facts().picked
                && facts().pinned
                && facts().moved
                && facts().added
                && facts().shot
                && facts().reopened
        );
        crate::close_guide(&app).unwrap();
        wait(|| strip().is_none());
        pause();
        screenshot("09-dismissed");
        running.store(false, Ordering::Relaxed);
        video.join().unwrap();
        println!("PROBE verified close, reopen, dismissal {:?}", facts());
        assert!(!explained());
        reopened.close().unwrap();
        wait(|| app.get_webview_window("main").is_none());
        pause();
        assert_eq!(saved("trayHintShown"), Some(true));
        println!("PROBE guided explanation still saved after a second ordinary close");
        app.exit(0);
    });
}
