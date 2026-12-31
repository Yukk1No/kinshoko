use super::*;
use std::{
    collections::BTreeMap,
    io::{self, Read, Write},
    net::{IpAddr, TcpStream, ToSocketAddrs},
    path::{Path, PathBuf},
    sync::{Arc, Mutex, mpsc},
    thread,
};
use ureq::rustls::{ClientConfig, ClientConnection, RootCertStore, pki_types::ServerName};

/// Serializes revocation with each individual non-blocking socket write.
// Keep only live calls. Distinct Vault instances may share a canonical root.
static CALLS: Mutex<BTreeMap<u64, PathBuf>> = Mutex::new(BTreeMap::new());

pub(super) fn commit_change(
    root: &Path,
    persist: impl FnOnce() -> Result<(), Error>,
) -> Result<(), Error> {
    let mut calls = CALLS.lock().map_err(|_| Error::Locked)?;
    persist()?;
    calls.retain(|_, path| path != root);
    Ok(())
}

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
impl Drop for Call<'_> {
    fn drop(&mut self) {
        if let Ok(mut calls) = CALLS.lock() {
            calls.remove(&self.generation);
        }
    }
}
impl<'a> Call<'a> {
    pub(super) fn new(gate: &'a dyn Permit, deadline: Instant, root: &Path) -> Result<Self, Error> {
        use std::sync::atomic::{AtomicU64, Ordering};
        static NEXT: AtomicU64 = AtomicU64::new(1);
        let generation = NEXT.fetch_add(1, Ordering::Relaxed);
        CALLS
            .lock()
            .map_err(|_| Error::Locked)?
            .insert(generation, root.to_owned());
        Ok(Self {
            gate,
            deadline,
            generation,
        })
    }

    pub fn check(&self) -> Result<(), Error> {
        self.gate.check()?;
        if Instant::now() >= self.deadline {
            return Err(Error::Timeout);
        }
        if !CALLS
            .lock()
            .map_err(|_| Error::Locked)?
            .contains_key(&self.generation)
        {
            return Err(Error::Conflict);
        }
        Ok(())
    }
    pub fn write(&self, mut f: impl FnMut() -> io::Result<usize>) -> Result<usize, Error> {
        self.check()?;
        let lock = CALLS.lock().map_err(|_| Error::Locked)?;
        if !lock.contains_key(&self.generation) {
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
        let mut incoming = Incoming::default();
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
            let available = state.plaintext_bytes_to_read();
            if available > 0
                && let Some(response) = incoming.read(tls.reader(), available)?
            {
                return Ok(response);
            }
            if state.peer_has_closed() {
                break;
            }
        }
        Err(Error::InvalidReply)
    }
}

const BODY_LIMIT: usize = 128 * 1024;

#[derive(Default)]
enum Phase {
    #[default]
    Head,
    Fixed(usize),
    ChunkSize,
    Chunk(usize),
    Trailers,
}

// Consume each byte once even when TLS splits a delimiter across reads.
#[derive(Default)]
struct Incoming {
    raw: Vec<u8>,
    start: usize,
    scan: usize,
    phase: Phase,
    response: Option<Response>,
}

impl Incoming {
    fn delimiter(&mut self, marker: &[u8]) -> Option<usize> {
        self.scan = self.scan.max(self.start);
        while self.scan + marker.len() <= self.raw.len() {
            if self.raw[self.scan..].starts_with(marker) {
                return Some(self.scan);
            }
            self.scan += 1;
        }
        None
    }

    fn read(&mut self, mut reader: impl Read, len: usize) -> Result<Option<Response>, Error> {
        let old = self.raw.len();
        if len > 160 * 1024 - old {
            return Err(Error::TooLarge);
        }
        self.raw.resize(old + len, 0);
        reader
            .read_exact(&mut self.raw[old..])
            .map_err(|_| Error::Offline)?;
        self.advance()
    }

    fn advance(&mut self) -> Result<Option<Response>, Error> {
        loop {
            match self.phase {
                Phase::Head => {
                    let Some(end) = self.delimiter(b"\r\n\r\n") else {
                        return Ok(None);
                    };
                    let head = &self.raw[self.start..end + 4];
                    self.start = end + 4;
                    if let Some((response, phase)) = parse_head(head)? {
                        self.response = Some(response);
                        self.phase = phase;
                    }
                }
                Phase::Fixed(n) | Phase::Chunk(n) => {
                    let chunked = matches!(self.phase, Phase::Chunk(_));
                    let end = self.start + n;
                    let delimiter_len = if chunked { 2 } else { 0 };
                    if self.raw.len() < end + delimiter_len {
                        return Ok(None);
                    }
                    let response = self.response.as_mut().ok_or(Error::InvalidReply)?;
                    response.body.extend_from_slice(&self.raw[self.start..end]);
                    self.start = end;
                    if !chunked {
                        break;
                    }
                    ensure(self.raw[end..].starts_with(b"\r\n"))?;
                    self.start += 2;
                    self.phase = Phase::ChunkSize;
                }
                Phase::ChunkSize | Phase::Trailers => {
                    let Some(end) = self.delimiter(b"\r\n") else {
                        return Ok(None);
                    };
                    let line = &self.raw[self.start..end];
                    self.start = end + 2;
                    if matches!(self.phase, Phase::Trailers) {
                        if line.is_empty() {
                            break;
                        }
                        ensure(line.contains(&b':'))?;
                        continue;
                    }
                    let n = chunk_size(line)?;
                    let response = self.response.as_ref().ok_or(Error::InvalidReply)?;
                    if n > BODY_LIMIT - response.body.len() {
                        return Err(Error::TooLarge);
                    }
                    self.phase = if n == 0 {
                        Phase::Trailers
                    } else {
                        Phase::Chunk(n)
                    };
                }
            }
        }
        ensure(self.start == self.raw.len())?;
        let response = self.response.take().ok_or(Error::InvalidReply)?;
        std::str::from_utf8(&response.body).map_err(|_| Error::InvalidReply)?;
        Ok(Some(response))
    }
}

fn chunk_size(line: &[u8]) -> Result<usize, Error> {
    // RFC 9112 permits SP / HTAB immediately before a chunk extension.
    let mut size = line;
    if let Some(end) = line.iter().position(|&b| b == b';') {
        size = &line[..end];
        while matches!(size.last(), Some(b' ' | b'\t')) {
            size = &size[..size.len() - 1];
        }
    }
    ensure(size.iter().all(u8::is_ascii_hexdigit))?;
    usize::from_str_radix(
        std::str::from_utf8(size).map_err(|_| Error::InvalidReply)?,
        16,
    )
    .map_err(|_| Error::InvalidReply)
}

fn parse_head(head: &[u8]) -> Result<Option<(Response, Phase)>, Error> {
    let r: ureq::Response = std::str::from_utf8(head)
        .map_err(|_| Error::InvalidReply)?
        .parse()
        .map_err(|_| Error::InvalidReply)?;
    if (100..200).contains(&r.status()) {
        // Interim responses have no body. This client never upgrades protocols.
        ensure(r.status() != 101 && !r.has("Content-Length") && !r.has("Transfer-Encoding"))?;
        return Ok(None);
    }
    let response = Response {
        status: r.status(),
        retry_after: r.header("Retry-After").and_then(|s| s.parse().ok()),
        body: vec![],
    };
    response.check()?;
    ensure(!r.has("Content-Encoding"))?;
    let len = r
        .header("Content-Length")
        .map(|s| {
            ensure(s.bytes().all(|b| b.is_ascii_digit()))?;
            s.parse::<usize>().map_err(|_| Error::InvalidReply)
        })
        .transpose()?;
    ensure(r.all("Content-Length").len() <= 1 && r.all("Transfer-Encoding").len() <= 1)?;
    let phase = match (len, r.header("Transfer-Encoding")) {
        (Some(n), None) if n > BODY_LIMIT => return Err(Error::TooLarge),
        (Some(n), None) => Phase::Fixed(n),
        (None, Some(encoding)) if encoding.eq_ignore_ascii_case("chunked") => Phase::ChunkSize,
        _ => return Err(Error::InvalidReply),
    };
    Ok(Some((response, phase)))
}

#[cfg(test)]
mod tests {
    use super::*;

    impl Incoming {
        fn push(&mut self, bytes: &[u8]) -> Result<Option<Response>, Error> {
            self.read(bytes, bytes.len())
        }
    }

    fn parse_http(raw: &[u8]) -> Result<Response, Error> {
        Incoming::default().push(raw)?.ok_or(Error::InvalidReply)
    }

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

    #[test]
    fn informational_heads_precede_the_final_status() {
        let interim = "HTTP/1.1 100 Continue\r\n\r\nHTTP/1.1 103 Early Hints\r\nLink: </a>\r\n\r\n";
        let ok = format!("{interim}HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\n{{}}");
        assert_eq!(parse_http(ok.as_bytes()).unwrap().body, b"{}");
        let limited = format!("{interim}HTTP/1.1 429 Slow\r\nRetry-After: 17\r\n\r\n");
        assert!(matches!(
            parse_http(limited.as_bytes()),
            Err(Error::Limited(17))
        ));
        assert!(parse_http(interim.as_bytes()).is_err());
        for head in [
            "HTTP/1.1 101 Switching Protocols",
            "HTTP/1.1 100 Continue\r\nContent-Length: 0",
            "HTTP/1.1 103 Early Hints\r\nTransfer-Encoding: chunked",
        ] {
            assert!(parse_http(format!("{head}\r\n\r\n{ok}").as_bytes()).is_err());
        }
    }

    #[test]
    fn chunk_extensions_allow_whitespace_before_semicolon() {
        let raw = b"2 \t; name=\"part 1\"\r\n{}\r\n0 ;done\r\nX-Test: ok\r\n\r\n";
        let mut incoming = Incoming::default();
        let head = b"HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n";
        assert!(incoming.push(head).unwrap().is_none());
        assert_eq!(incoming.push(raw).unwrap().unwrap().body, b"{}");
    }

    #[test]
    fn complete_responses_do_not_wait_for_tls_close() {
        for raw in [
            &b"HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\n{}"[..],
            b"HTTP/1.1 103 Early Hints\r\n\r\nHTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n1\r\n{\r\n1\r\n}\r\n0\r\nX-End: ok\r\n\r\n",
        ] {
            for split in 0..raw.len() {
                let mut incoming = Incoming::default();
                assert!(incoming.push(&raw[..split]).unwrap().is_none());
                let response = incoming.push(&raw[split..]).unwrap().unwrap();
                assert_eq!(response.body, b"{}");
            }
        }
    }

    #[test]
    fn content_length_is_decimal_digits_only() {
        for length in ["+2", "-2", "2.0", "0x2"] {
            let raw = format!("HTTP/1.1 200 OK\r\nContent-Length: {length}\r\n\r\n{{}}");
            assert!(matches!(
                parse_http(raw.as_bytes()),
                Err(Error::InvalidReply)
            ));
        }
        let padded = b"HTTP/1.1 200 OK\r\nContent-Length: 002\r\n\r\n{}";
        assert_eq!(parse_http(padded).unwrap().body, b"{}");
    }

    #[test]
    fn incremental_frames_enforce_wire_and_decoded_limits() {
        let mut fixed = Incoming::default();
        let head = format!("HTTP/1.1 200 OK\r\nContent-Length: {BODY_LIMIT}\r\n\r\n");
        assert!(fixed.push(head.as_bytes()).unwrap().is_none());
        let body = vec![b'x'; BODY_LIMIT];
        assert_eq!(fixed.push(&body).unwrap().unwrap().body, body);
        let mut chunks = Incoming::default();
        let head = b"HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n20000\r\n";
        assert!(chunks.push(head).unwrap().is_none());
        assert!(chunks.push(&body).unwrap().is_none());
        assert!(matches!(chunks.push(b"\r\n1\r\n"), Err(Error::TooLarge)));
        let mut wire = Incoming::default();
        assert!(wire.push(&vec![b'x'; 160 * 1024]).unwrap().is_none());
        assert!(matches!(wire.push(b"x"), Err(Error::TooLarge)));
    }
}
