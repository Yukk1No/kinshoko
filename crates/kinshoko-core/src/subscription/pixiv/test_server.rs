//! 测试用的本机 HTTP 服务。

use std::io::{BufRead, BufReader, Write};
use std::sync::Arc;
use std::sync::atomic::{AtomicUsize, Ordering};

/// 本机的一个 HTTP/1.1 服务：每个连接上答任意多个请求（keep-alive），数一共开了几个连接。
pub(crate) fn keep_alive(body: &'static [u8]) -> (String, Arc<AtomicUsize>) {
    let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let address = format!("http://{}/", listener.local_addr().unwrap());
    let connections = Arc::new(AtomicUsize::new(0));
    let counted = connections.clone();
    std::thread::spawn(move || {
        for stream in listener.incoming() {
            let Ok(stream) = stream else { return };
            counted.fetch_add(1, Ordering::SeqCst);
            std::thread::spawn(move || {
                let mut reader = BufReader::new(stream.try_clone().unwrap());
                let mut writer = stream;
                loop {
                    let mut line = String::new();
                    // 读完一个请求头；对方关了连接就收工。
                    loop {
                        line.clear();
                        if reader.read_line(&mut line).unwrap_or(0) == 0 {
                            return;
                        }
                        if line == "\r\n" {
                            break;
                        }
                    }
                    // 慢一点答，让同一批的请求真的同时在路上。
                    std::thread::sleep(std::time::Duration::from_millis(30));
                    let head = format!(
                        "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: keep-alive\r\n\r\n",
                        body.len()
                    );
                    if writer.write_all(head.as_bytes()).is_err() || writer.write_all(body).is_err()
                    {
                        return;
                    }
                }
            });
        }
    });
    (address, connections)
}
