#![allow(unsafe_code)]
use tauri::{WebviewWindowBuilder, WebviewUrl, Manager};
use windows_sys::Win32::UI::WindowsAndMessaging::*;
use std::{thread::sleep, time::{Instant,Duration}};
fn pause() {sleep(Duration::from_millis(1200));}
fn memory() {
    let output=std::process::Command::new("powershell").args(["-NoProfile","-Command","Get-Process probe,msedgewebview2 | Measure-Object WorkingSet64,PrivateMemorySize64 -Sum | Format-Table Property,Count,Sum"]).output().unwrap();
    println!("{}",String::from_utf8_lossy(&output.stdout));
}
fn main(){
    assert!(cfg!(debug_assertions));
    let data=std::path::PathBuf::from(std::env::var_os("KINSHOKO_DATA_DIR").unwrap());
    tauri::Builder::default().setup(move |app|{
        assert_eq!(app.config().identifier,"dev.kinshoko.guideprobe");
        let a=app.handle().clone();
        std::thread::spawn(move || unsafe {
            let main=WebviewWindowBuilder::new(&a,"main",WebviewUrl::App("index.html".into())).data_directory(data.clone()).decorations(false).position(10.,10.).inner_size(600.,400.).build().unwrap();
            pause(); memory();
            let fg=GetForegroundWindow();
            let start=Instant::now();
            let guide=WebviewWindowBuilder::new(&a,"guide",WebviewUrl::App("guide.html".into())).data_directory(data).decorations(false).resizable(false).shadow(false).focused(false).focusable(false).visible(false).skip_taskbar(true).always_on_top(true).build().unwrap();
            println!("build {:?}, dpi scale {}",start.elapsed(),main.scale_factor().unwrap());
            let h=guide.hwnd().unwrap().0;
            let pos=main.outer_position().unwrap();
            let bottom=pos.y+main.outer_size().unwrap().height as i32;
            let style=GetWindowLongW(h,GWL_EXSTYLE) as u32;
            SetWindowLongW(h,GWL_EXSTYLE,((style|WS_EX_TOOLWINDOW|WS_EX_NOACTIVATE)&!WS_EX_APPWINDOW) as i32);
            SetWindowPos(h,HWND_TOPMOST,pos.x,bottom,500,80,SWP_NOACTIVATE|SWP_SHOWWINDOW);
            pause();
            println!("fg {fg:?} main {:?} now {:?} ex {:x} -> {:x} bottom {bottom} guide {:?}",main.hwnd().unwrap(),GetForegroundWindow(),style,GetWindowLongW(h,GWL_EXSTYLE),guide.outer_position());
            memory();
            let monitor=xcap::Monitor::from_point(100,bottom+30).unwrap();
            for affinity in [0,0x11] {
                println!("set affinity {affinity} = {}",SetWindowDisplayAffinity(h,affinity));
                pause();
                println!("pixel {:?}",monitor.capture_image().unwrap().get_pixel(100,(bottom+30) as u32));
            }
            main.destroy().unwrap(); pause();
            println!("main absent {} guide visible {} ex {:x}",a.get_webview_window("main").is_none(),IsWindowVisible(h),GetWindowLongW(h,GWL_EXSTYLE));
            a.exit(0);
        });
        Ok(())
    }).run(tauri::generate_context!()).unwrap();
}
