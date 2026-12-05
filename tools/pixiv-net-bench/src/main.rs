//! 订阅页提速：在画师自己的网络上量 pixiv 接口与缩略图下载。与应用同一个 ureq 版本与设置（rustls，不走系统代理）。
//! 用法与结果见 `docs/validation/subscriptions-speed.md`。
use std::io::Read;
use std::sync::{Arc, Condvar, Mutex};
use std::time::{Duration, Instant};

const UA: &str = "PixivAndroidApp/5.0.234 (Android 11; Pixel 5)";

fn agent(idle_per_host: Option<usize>) -> ureq::Agent {
    let mut b = ureq::AgentBuilder::new()
        .redirects(0)
        .timeout_connect(Duration::from_secs(20))
        .timeout_read(Duration::from_secs(60));
    if let Some(n) = idle_per_host {
        b = b.max_idle_connections_per_host(n);
    }
    b.build()
}

fn fetch(a: &ureq::Agent, url: &str) -> Result<usize, String> {
    let r = a
        .get(url)
        .set("Referer", "https://app-api.pixiv.net/")
        .set("User-Agent", UA)
        .call()
        .map_err(|e| e.to_string())?;
    let mut v = Vec::new();
    r.into_reader()
        .read_to_end(&mut v)
        .map_err(|e| e.to_string())?;
    Ok(v.len())
}

/// 一页缩略图同时到达（像 WebView 一起要），按 slots 限同时下载数。
fn page(slots: usize, idle: Option<usize>, urls: &[String]) -> (u128, u128, u128, usize) {
    let a = agent(idle);
    let sem = Arc::new((Mutex::new(0usize), Condvar::new()));
    let start = Instant::now();
    let hs: Vec<_> = urls
        .iter()
        .cloned()
        .map(|u| {
            let (a, sem) = (a.clone(), sem.clone());
            std::thread::spawn(move || {
                {
                    let (m, c) = &*sem;
                    let mut g = m.lock().unwrap();
                    while *g >= slots {
                        g = c.wait(g).unwrap();
                    }
                    *g += 1;
                }
                let r = fetch(&a, &u);
                {
                    let (m, c) = &*sem;
                    *m.lock().unwrap() -= 1;
                    c.notify_one();
                }
                (r.is_ok(), start.elapsed().as_millis())
            })
        })
        .collect();
    let mut done: Vec<(bool, u128)> = hs.into_iter().map(|h| h.join().unwrap()).collect();
    done.sort_by_key(|d| d.1);
    let failed = done.iter().filter(|d| !d.0).count();
    (
        done[0].1,
        done[done.len() / 2].1,
        done.last().unwrap().1,
        failed,
    )
}

fn main() {
    let a = agent(None);
    let mut api = Vec::new();
    let mut urls: Vec<String> = Vec::new();
    for _ in 0..3 {
        let t = Instant::now();
        let v: serde_json::Value = a
            .get("https://app-api.pixiv.net/v1/walkthrough/illusts")
            .set("User-Agent", UA)
            .call()
            .expect("app-api reachable")
            .into_json()
            .unwrap();
        api.push(t.elapsed().as_millis());
        if urls.is_empty() {
            urls = v["illusts"]
                .as_array()
                .unwrap()
                .iter()
                .filter_map(|i| i["image_urls"]["medium"].as_str().map(String::from))
                .collect();
        }
        std::thread::sleep(Duration::from_secs(1));
    }
    println!("api walkthrough ms (3 calls, new agent reuses 1 conn): {api:?}");
    let t = Instant::now();
    let one = fetch(&agent(None), &urls[0]);
    println!(
        "one thumbnail cold (new connection): {} ms {:?}",
        t.elapsed().as_millis(),
        one.map(|n| n / 1024)
    );
    // 先把 CDN 热起来，之后各方案取同样的图。
    let page_urls: Vec<String> = urls.iter().take(30).cloned().collect();
    let _ = page(8, Some(8), &page_urls);
    println!("30 thumbnails per page; ms until first / half / all done");
    for round in 1..=3 {
        for (slots, idle, name) in [
            (4, None, "now: 4 at once, 1 kept-alive"),
            (4, Some(4), "4 at once, all kept-alive"),
            (6, Some(6), "6 at once, all kept-alive"),
            (8, Some(8), "8 at once, all kept-alive"),
        ] {
            let (f, h, l, failed) = page(slots, idle, &page_urls);
            println!("round {round} | {name:30} | {f:5} {h:5} {l:5} | failed {failed}");
        }
    }
}
