use super::*;
use std::{
    io::{self, Read, Write},
    net::{IpAddr, TcpStream, ToSocketAddrs},
    sync::{Arc, Mutex, mpsc},
    thread,
};
use ureq::rustls::{ClientConfig, ClientConnection, RootCertStore, pki_types::ServerName};

/// Serializes revocation with each individual non-blocking socket write.
pub(super) static GENERATION: Mutex<u64> = Mutex::new(0);
pub trait Permit {
    fn check(&self) -> Result<(), Error>;
    /// Recheck session evidence under the visibility permit before invoking write once.
    fn commit(
        &self,
        write: &mut dyn FnMut() -> io::Result<usize>,
    ) -> Result<io::Result<usize>, Error>;
}
pub struct Call<'a> {
    pub(super) gate: &'a dyn Permit,
    pub(super) deadline: Instant,
    pub(super) generation: u64,
}
impl Call<'_> {
    pub fn check(&self) -> Result<(), Error> {
        self.gate.check()?;
        if Instant::now() >= self.deadline {
            return Err(Error::Timeout);
        }
        if *GENERATION.lock().map_err(|_| Error::Locked)? != self.generation {
            return Err(Error::Conflict);
        }
        Ok(())
    }
    pub fn write(&self, mut f: impl FnMut() -> io::Result<usize>) -> Result<usize, Error> {
        self.check()?;
        let lock = GENERATION.lock().map_err(|_| Error::Locked)?;
        if *lock != self.generation {
            return Err(Error::Conflict);
        }
        let result = self.gate.commit(&mut || {
            if Instant::now() >= self.deadline {
                return Err(io::ErrorKind::TimedOut.into());
            }
            f()
        })?;
        match result {
            Ok(0) => Err(Error::Offline),
            Ok(n) => Ok(n),
            Err(e) if e.kind() == io::ErrorKind::WouldBlock => Ok(0),
            Err(e) if e.kind() == io::ErrorKind::TimedOut => Err(Error::Timeout),
            Err(_) => Err(Error::Offline),
        }
    }
}
pub struct Wire<'a> {
    pub(super) url: String,
    pub(super) body: String,
    pub(super) header: &'static str,
    pub(super) key: &'a Secret,
}
impl Wire<'_> {
    pub fn target(&self) -> &str {
        &self.url
    }
    pub fn payload(&self) -> &str {
        &self.body
    }
    pub fn authentication(&self) -> &'static str {
        self.header
    }
}
pub trait Transport {
    fn post(&self, request: &Wire, call: &Call) -> Result<Response, Error>;
}
pub struct Response {
    pub status: u16,
    pub retry_after: Option<u64>,
    pub body: Vec<u8>,
}
impl Response {
    pub(super) fn check(&self) -> Result<(), Error> {
        Err(match self.status {
            200..=299 => return Ok(()),
            300..=399 => Error::Endpoint,
            401 => Error::Auth,
            403 => Error::Denied,
            429 => Error::Limited(self.retry_after.unwrap_or(30)),
            500..=599 => Error::Server,
            _ => Error::InvalidReply,
        })
    }
}
/// Supply trusted system roots at composition time. No ambient proxy, redirects,
/// connection reuse, automatic retries, early data or credential-bearing HTTP logs.
pub struct Https(Arc<ClientConfig>);
pub(super) fn public(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(a) => {
            !a.is_private()
                && !a.is_loopback()
                && !a.is_link_local()
                && !a.is_documentation()
                && !matches!(
                    a.octets(),
                    [0 | 224..=255, ..]
                        | [100, 64..=127, ..]
                        | [192, 0, 0, ..]
                        | [192, 88, 99, ..]
                        | [198, 18..=19, ..]
                )
        }
        IpAddr::V6(a) => {
            matches!(a.segments(), [0x2000..=0x3fff, ..])
                && !matches!(a.segments(), [0x2001, 0..=0x1ff | 0xdb8, ..] | [0x2002, ..])
        }
    }
}
fn connect(host: String, port: u16, call: &Call) -> Result<TcpStream, Error> {
    let until = call.deadline.min(Instant::now() + Duration::from_secs(3));
    let (tx, rx) = mpsc::channel();
    // DNS may block past cancellation. This worker never receives a key or body.
    thread::spawn(move || {
        let result = (|| {
            let mut addrs = (host.as_str(), port)
                .to_socket_addrs()
                .map_err(|_| Error::Offline)?;
            let addr = addrs.next().ok_or(Error::Offline)?;
            if !public(addr.ip()) || addrs.any(|a| !public(a.ip())) {
                return Err(Error::Endpoint);
            }
            let stream = TcpStream::connect_timeout(
                &addr,
                until
                    .checked_duration_since(Instant::now())
                    .ok_or(Error::Timeout)?,
            )
            .map_err(|e| {
                if e.kind() == io::ErrorKind::TimedOut {
                    Error::Timeout
                } else {
                    Error::Offline
                }
            })?;
            if stream.peer_addr().ok() != Some(addr) {
                return Err(Error::Endpoint);
            }
            Ok(stream)
        })();
        let _ = tx.send(result);
    });
    loop {
        call.check()?;
        if Instant::now() >= until {
            return Err(Error::Timeout);
        }
        match rx.recv_timeout(Duration::from_millis(10)) {
            Ok(r) => return r,
            Err(mpsc::RecvTimeoutError::Disconnected) => return Err(Error::Offline),
            _ => (),
        }
    }
}
impl Https {
    pub fn new(roots: RootCertStore) -> Self {
        Self(Arc::new(
            ClientConfig::builder()
                .with_root_certificates(roots)
                .with_no_client_auth(),
        ))
    }
}
impl Transport for Https {
    fn post(&self, w: &Wire, call: &Call) -> Result<Response, Error> {
        call.check()?;
        let (authority, path) = w
            .url
            .strip_prefix("https://")
            .and_then(|s| s.split_once('/'))
            .ok_or(Error::Endpoint)?;
        let (host, port) = match authority.split_once(':') {
            Some((h, p)) => (h, p.parse().map_err(|_| Error::Endpoint)?),
            None => (authority, 443),
        };
        let name = ServerName::try_from(host.to_owned()).map_err(|_| Error::Endpoint)?;
        let mut tls = ClientConnection::new(self.0.clone(), name).map_err(|_| Error::Endpoint)?;
        let mut socket = connect(host.into(), port, call)?;
        socket.set_nonblocking(true).map_err(|_| Error::Offline)?;
        let mut sent = false;
        let mut raw = vec![];
        let mut buf = [0; 8192];
        loop {
            call.check()?;
            if !tls.is_handshaking() && !sent {
                let auth = match w.header {
                    "Authorization" => "Bearer ",
                    _ => "",
                };
                let version = if w.header == "x-api-key" {
                    "anthropic-version: 2023-06-01\r\n"
                } else {
                    ""
                };
                let mut data = Secret(Vec::with_capacity(
                    w.body.len() + w.url.len() + w.key.0.len() + 512,
                ));
                write!(
                    data.0,
                    concat!(
                        "POST /{} HTTP/1.1\r\nHost: {}\r\nConnection: close\r\n",
                        "Content-Type: application/json\r\nAccept-Encoding: identity\r\n",
                        "{}{}: {}{}\r\nContent-Length: {}\r\n\r\n{}"
                    ),
                    path,
                    authority,
                    version,
                    w.header,
                    auth,
                    w.key.header()?,
                    w.body.len(),
                    w.body
                )
                .map_err(|_| Error::Offline)?;
                tls.writer()
                    .write_all(&data.0)
                    .map_err(|_| Error::Offline)?;
                sent = true;
            }
            if tls.wants_write() {
                if call.write(|| tls.write_tls(&mut socket))? == 0 {
                    thread::sleep(Duration::from_millis(2))
                }
                continue;
            }
            match tls.read_tls(&mut socket) {
                Ok(0) => break,
                Err(e) if e.kind() == io::ErrorKind::WouldBlock => {
                    thread::sleep(Duration::from_millis(2));
                    continue;
                }
                Err(_) => return Err(Error::Offline),
                Ok(_) => (),
            }
            let state = tls.process_new_packets().map_err(|_| Error::Endpoint)?;
            while let Ok(n) = tls.reader().read(&mut buf) {
                if n == 0 {
                    break;
                }
                raw.extend_from_slice(&buf[..n]);
                if raw.len() > 160 * 1024 {
                    return Err(Error::TooLarge);
                }
            }
            if state.peer_has_closed() {
                break;
            }
        }
        parse_http(&raw)
    }
}
const BODY_LIMIT: usize = 128 * 1024;

fn take_line<'a>(raw: &mut &'a [u8]) -> Result<&'a [u8], Error> {
    let end = raw
        .windows(2)
        .position(|pair| pair == b"\r\n")
        .ok_or(Error::InvalidReply)?;
    let line = &raw[..end];
    *raw = &raw[end + 2..];
    Ok(line)
}

fn decode_chunks(mut raw: &[u8]) -> Result<Vec<u8>, Error> {
    let mut body = Vec::new();
    loop {
        let line = take_line(&mut raw)?;
        let size = line
            .split(|&b| b == b';')
            .next()
            .ok_or(Error::InvalidReply)?;
        ensure(size.iter().all(u8::is_ascii_hexdigit))?;
        let size = usize::from_str_radix(
            std::str::from_utf8(size).map_err(|_| Error::InvalidReply)?,
            16,
        )
        .map_err(|_| Error::InvalidReply)?;
        if size == 0 {
            // Ignore trailer fields, but require the terminating blank line.
            loop {
                let trailer = take_line(&mut raw)?;
                if trailer.is_empty() {
                    ensure(raw.is_empty())?;
                    return Ok(body);
                }
                ensure(trailer.contains(&b':'))?;
            }
        }
        if size > BODY_LIMIT - body.len() {
            return Err(Error::TooLarge);
        }
        let (chunk, rest) = raw.split_at_checked(size).ok_or(Error::InvalidReply)?;
        raw = rest.strip_prefix(b"\r\n").ok_or(Error::InvalidReply)?;
        body.extend_from_slice(chunk);
    }
}

fn parse_http(raw: &[u8]) -> Result<Response, Error> {
    // ureq 2's FromStr can only parse UTF-8. Keep the wire body out of it:
    // a chunk delimiter may occur between bytes of one Unicode scalar.
    let end = raw
        .windows(4)
        .position(|w| w == b"\r\n\r\n")
        .ok_or(Error::InvalidReply)?;
    let (head, payload) = raw.split_at(end + 4);
    let r: ureq::Response = std::str::from_utf8(head)
        .map_err(|_| Error::InvalidReply)?
        .parse()
        .map_err(|_| Error::InvalidReply)?;
    let mut response = Response {
        status: r.status(),
        retry_after: r.header("Retry-After").and_then(|s| s.parse().ok()),
        body: vec![],
    };
    response.check()?;
    ensure(!r.has("Content-Encoding"))?;
    let len = r
        .header("Content-Length")
        .map(|s| s.parse::<usize>())
        .transpose()
        .map_err(|_| Error::InvalidReply)?;
    ensure(r.all("Content-Length").len() <= 1 && r.all("Transfer-Encoding").len() <= 1)?;
    response.body = match (len, r.header("Transfer-Encoding")) {
        (Some(n), None) => {
            if n > BODY_LIMIT {
                return Err(Error::TooLarge);
            }
            ensure(payload.len() == n)?;
            payload.to_vec()
        }
        (None, Some(encoding)) if encoding.eq_ignore_ascii_case("chunked") => {
            decode_chunks(payload)?
        }
        _ => return Err(Error::InvalidReply),
    };
    std::str::from_utf8(&response.body).map_err(|_| Error::InvalidReply)?;
    Ok(response)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn ai_chunked_utf8_split_inside_json_string() {
        let raw=b"HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n7\r\n{\"q\":\"\xe8\r\n4\r\n\x93\x9d\"}\r\n0\r\n\r\n";
        let response = parse_http(raw).unwrap();
        assert_eq!(unique(&response.body).unwrap(), json!({"q":"\u{84dd}"}));
        let mut invalid = raw.to_vec();
        let split = invalid.iter().position(|&b| b == 0x93).unwrap();
        invalid[split] = 0xff;
        assert!(matches!(parse_http(&invalid), Err(Error::InvalidReply)));
        assert!(parse_http(&raw[..raw.len() - 3]).is_err());
    }
    #[test]
    fn ai_http_framing_and_routing() {
        for ip in [
            "127.0.0.1",
            "169.254.169.254",
            "10.0.0.1",
            "::1",
            "::ffff:127.0.0.1",
            "fe80::1",
            "fc00::1",
            "100.64.0.1",
        ] {
            assert!(!public(ip.parse().unwrap()))
        }
        assert!(public("8.8.8.8".parse().unwrap()));
        for reply in [
            "HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\n{}",
            "HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n2\r\n{}\r\n0\r\n\r\n",
        ] {
            assert_eq!(parse_http(reply.as_bytes()).unwrap().body, b"{}");
        }
        for invalid in [
            "HTTP/1.1 200 OK\r\nContent-Length: 3\r\n\r\n{}",
            "HTTP/1.1 200 OK\r\nContent-Encoding: gzip\r\nContent-Length: 2\r\n\r\n{}",
            "HTTP/1.1 200 OK\r\nContent-Length: 2\r\nTransfer-Encoding: chunked\r\n\r\n{}",
        ] {
            assert!(parse_http(invalid.as_bytes()).is_err())
        }
        assert!(matches!(
            parse_http(b"HTTP/1.1 429 Slow\r\nRetry-After: 42\r\n\r\n"),
            Err(Error::Limited(42))
        ));
    }
}
