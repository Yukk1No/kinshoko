use std::error::Error;
use std::fmt;
use std::io::{Read, Write};
use std::net::{IpAddr, Ipv4Addr, Ipv6Addr, SocketAddr, ToSocketAddrs};
use std::path::{Path, PathBuf};
use std::time::Duration;

const MAX_DROPPED_URL_BYTES: u64 = 50 * 1024 * 1024;
const MAX_DROPPED_URL_REDIRECTS: usize = 5;
const DROPPED_URL_CONNECT_TIMEOUT: Duration = Duration::from_secs(10);
const DROPPED_URL_READ_TIMEOUT: Duration = Duration::from_secs(30);
const DROPPED_URL_TOTAL_TIMEOUT: Duration = Duration::from_secs(45);
const SOURCE_URL_SIDECAR_SUFFIX: &str = ".source-url";

/// Why browser-provided image bytes or URLs could not be staged. `Display` is the run-log text.
#[derive(Debug)]
pub enum DroppedImageError {
    Empty,
    /// The format sniffer or the decoder rejected the bytes, with its own message.
    Decode(String),
    Unsupported,
    InvalidUrl(String),
    Refused(u16),
    Fetch(String),
    TooLarge,
    Io(std::io::Error),
}

impl fmt::Display for DroppedImageError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            DroppedImageError::Empty => f.write_str("Empty file"),
            DroppedImageError::Decode(detail) => f.write_str(detail),
            DroppedImageError::Unsupported => f.write_str("Unsupported dropped image format"),
            DroppedImageError::InvalidUrl(detail) => f.write_str(detail),
            DroppedImageError::Refused(status) => write!(f, "HTTP status {status}"),
            DroppedImageError::Fetch(detail) => f.write_str(detail),
            DroppedImageError::TooLarge => f.write_str("Dropped image exceeds size limit"),
            DroppedImageError::Io(e) => e.fmt(f),
        }
    }
}

impl std::error::Error for DroppedImageError {}

/// Path of the optional sidecar file carrying a staged dropped image's validated source URL.
pub(crate) fn source_url_sidecar_path(image_path: &Path) -> PathBuf {
    let mut os = image_path.as_os_str().to_os_string();
    os.push(SOURCE_URL_SIDECAR_SUFFIX);
    PathBuf::from(os)
}

/// Read and validate a staged image's optional source URL sidecar.
pub(crate) fn read_source_url_sidecar(image_path: &Path) -> Option<String> {
    let raw = std::fs::read_to_string(source_url_sidecar_path(image_path)).ok()?;
    validate_http_url(&raw).map(str::to_owned)
}

/// Stage browser-provided image bytes for the ordinary import dialog.
pub fn stage_dropped_image(
    dir: &Path,
    name: &str,
    bytes: &[u8],
) -> Result<PathBuf, DroppedImageError> {
    stage_dropped_image_with_source(dir, name, bytes, None)
}

/// Stage browser-provided image bytes along with an optional validated `http`/`https` source URL.
pub fn stage_dropped_image_with_source(
    dir: &Path,
    name: &str,
    bytes: &[u8],
    source_url: Option<&str>,
) -> Result<PathBuf, DroppedImageError> {
    if bytes.is_empty() {
        return Err(DroppedImageError::Empty);
    }
    let image = crate::fidelity::inspect::inspect(bytes)
        .map_err(DroppedImageError::Decode)?
        .ok_or(DroppedImageError::Unsupported)?;
    image::load_from_memory_with_format(bytes, image.format)
        .map_err(|e| DroppedImageError::Decode(e.to_string()))?;
    let extension = match image.format {
        image::ImageFormat::Jpeg => "jpg",
        image::ImageFormat::Png => "png",
        image::ImageFormat::Gif => "gif",
        image::ImageFormat::WebP => "webp",
        _ => {
            return Err(DroppedImageError::Unsupported);
        }
    };
    let name = safe_stem(name);
    let validated_source = source_url.and_then(validate_http_url);
    std::fs::create_dir_all(dir).map_err(DroppedImageError::Io)?;
    super::forget_staged_clipboard_images(dir);
    for attempt in 0u64.. {
        let suffix = if attempt == 0 {
            String::new()
        } else {
            format!("-{attempt}")
        };
        let path = dir.join(format!("{name}{suffix}.{extension}"));
        let mut file = match std::fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&path)
        {
            Ok(file) => file,
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => continue,
            Err(e) => return Err(DroppedImageError::Io(e)),
        };
        if let Err(error) = file.write_all(bytes).and_then(|()| file.sync_all()) {
            drop(file);
            let _ = std::fs::remove_file(&path);
            return Err(DroppedImageError::Io(error));
        }
        drop(file);
        if let Some(url) = validated_source {
            let sidecar = source_url_sidecar_path(&path);
            if let Err(error) = write_sidecar(&sidecar, url) {
                let _ = std::fs::remove_file(&sidecar);
                let _ = std::fs::remove_file(&path);
                return Err(DroppedImageError::Io(error));
            }
        }
        return Ok(path);
    }
    unreachable!()
}

fn write_sidecar(path: &Path, url: &str) -> std::io::Result<()> {
    let mut file = std::fs::OpenOptions::new()
        .write(true)
        .create(true)
        .truncate(true)
        .open(path)?;
    file.write_all(url.as_bytes())?;
    file.sync_all()
}

/// Download a browser-dropped image URL safely and stage its validated bytes plus source URL.
pub fn stage_dropped_url(
    dir: &Path,
    url: &str,
    source_url: Option<&str>,
) -> Result<PathBuf, DroppedImageError> {
    stage_dropped_url_with(dir, url, source_url, MAX_DROPPED_URL_BYTES, |ip| {
        !is_blocked_ip(ip)
    })
}

pub(crate) fn stage_dropped_url_with<F>(
    dir: &Path,
    url: &str,
    source_url: Option<&str>,
    max_bytes: u64,
    allow_ip: F,
) -> Result<PathBuf, DroppedImageError>
where
    F: Fn(IpAddr) -> bool + Send + Sync + 'static,
{
    let initial = parse_http_url(url)?;
    let effective_source = source_url
        .and_then(validate_http_url)
        .map(str::to_owned)
        .unwrap_or_else(|| initial.raw.clone());
    let (final_url, bytes) = fetch_dropped_url(&initial, max_bytes, allow_ip)?;
    let name = filename_from_url_path(&final_url.path);
    stage_dropped_image_with_source(dir, &name, &bytes, Some(&effective_source))
}

#[derive(Debug, Clone)]
struct ParsedHttpUrl {
    raw: String,
    scheme: String,
    authority: String,
    host: String,
    path: String,
}

fn validate_http_url(raw: &str) -> Option<&str> {
    let trimmed = raw.trim();
    parse_http_url(trimmed).ok().map(|_| trimmed)
}

fn parse_http_url(raw: &str) -> Result<ParsedHttpUrl, DroppedImageError> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.chars().any(|c| c.is_control() || c.is_whitespace()) {
        return Err(DroppedImageError::InvalidUrl("Invalid image URL".into()));
    }
    let Some((scheme_raw, rest)) = trimmed.split_once("://") else {
        return Err(DroppedImageError::InvalidUrl(
            "Only http and https URLs are supported".into(),
        ));
    };
    let scheme = scheme_raw.to_ascii_lowercase();
    if scheme != "http" && scheme != "https" {
        return Err(DroppedImageError::InvalidUrl(
            "Only http and https URLs are supported".into(),
        ));
    }
    let authority_end = rest.find(['/', '?', '#']).unwrap_or(rest.len());
    let authority = &rest[..authority_end];
    if authority.is_empty() || authority.contains('@') {
        return Err(DroppedImageError::InvalidUrl("Invalid URL host".into()));
    }
    let host = extract_host(authority)?;
    let tail = &rest[authority_end..];
    let path_end = tail.find(['?', '#']).unwrap_or(tail.len());
    let path = if path_end == 0 {
        "/".to_owned()
    } else {
        tail[..path_end].to_owned()
    };
    Ok(ParsedHttpUrl {
        raw: trimmed.to_owned(),
        scheme,
        authority: authority.to_owned(),
        host,
        path,
    })
}

fn extract_host(authority: &str) -> Result<String, DroppedImageError> {
    if let Some(rest) = authority.strip_prefix('[') {
        let Some((host, after)) = rest.split_once(']') else {
            return Err(DroppedImageError::InvalidUrl("Invalid IPv6 host".into()));
        };
        if host.is_empty() {
            return Err(DroppedImageError::InvalidUrl("Empty IPv6 host".into()));
        }
        if let Some(port) = after.strip_prefix(':') {
            if port.is_empty() || port.parse::<u16>().is_err() {
                return Err(DroppedImageError::InvalidUrl("Invalid URL port".into()));
            }
        } else if !after.is_empty() {
            return Err(DroppedImageError::InvalidUrl("Invalid IPv6 host".into()));
        }
        Ok(host.to_owned())
    } else {
        let (host, port) = match authority.rsplit_once(':') {
            Some((h, p)) => (h, Some(p)),
            None => (authority, None),
        };
        if host.is_empty() || host.contains(':') {
            return Err(DroppedImageError::InvalidUrl("Invalid URL host".into()));
        }
        if let Some(port) = port
            && (port.is_empty() || port.parse::<u16>().is_err())
        {
            return Err(DroppedImageError::InvalidUrl("Invalid URL port".into()));
        }
        Ok(host.to_owned())
    }
}

fn resolve_redirect(
    base: &ParsedHttpUrl,
    location: &str,
) -> Result<ParsedHttpUrl, DroppedImageError> {
    let location = location.trim();
    if location.is_empty() {
        return Err(DroppedImageError::InvalidUrl(
            "Empty redirect location".into(),
        ));
    }
    if location.contains("://") {
        return parse_http_url(location);
    }
    if let Some(rest) = location.strip_prefix("//") {
        return parse_http_url(&format!("{}://{rest}", base.scheme));
    }
    if location.starts_with('/') {
        return parse_http_url(&format!("{}://{}{location}", base.scheme, base.authority));
    }
    if location.starts_with('?') || location.starts_with('#') {
        return parse_http_url(&format!(
            "{}://{}{}{location}",
            base.scheme, base.authority, base.path
        ));
    }
    if location.contains(':') {
        return Err(DroppedImageError::InvalidUrl(
            "Only http and https URLs are supported".into(),
        ));
    }
    let prefix = match base.path.rfind('/') {
        Some(idx) => &base.path[..=idx],
        None => "/",
    };
    parse_http_url(&format!(
        "{}://{}{prefix}{location}",
        base.scheme, base.authority
    ))
}

fn filename_from_url_path(path: &str) -> String {
    let segment = path.rsplit('/').next().unwrap_or_default();
    if segment.is_empty() {
        "image".to_owned()
    } else {
        segment.to_owned()
    }
}

pub(crate) fn is_blocked_ip(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => is_blocked_ipv4(v4),
        IpAddr::V6(v6) => is_blocked_ipv6(v6),
    }
}

fn is_blocked_ipv4(ip: Ipv4Addr) -> bool {
    let octets = ip.octets();
    let cgnat = octets[0] == 100 && (octets[1] & 0b1100_0000) == 64;
    let this_network = octets[0] == 0;
    ip.is_loopback()
        || ip.is_private()
        || ip.is_link_local()
        || ip.is_unspecified()
        || ip.is_broadcast()
        || ip.is_multicast()
        || ip.is_documentation()
        || cgnat
        || this_network
}

fn is_blocked_ipv6(ip: Ipv6Addr) -> bool {
    if let Some(v4) = ip.to_ipv4_mapped() {
        return is_blocked_ipv4(v4);
    }
    ip.is_loopback()
        || ip.is_unspecified()
        || ip.is_multicast()
        || ip.is_unique_local()
        || ip.is_unicast_link_local()
}

struct PolicyResolver<F> {
    allow_ip: F,
}

impl<F> ureq::Resolver for PolicyResolver<F>
where
    F: Fn(IpAddr) -> bool + Send + Sync + 'static,
{
    fn resolve(&self, netloc: &str) -> std::io::Result<Vec<SocketAddr>> {
        let addrs: Vec<SocketAddr> = netloc.to_socket_addrs()?.collect();
        if addrs.is_empty() {
            return Err(std::io::Error::new(
                std::io::ErrorKind::AddrNotAvailable,
                "No addresses resolved",
            ));
        }
        if addrs.iter().any(|addr| !(self.allow_ip)(addr.ip())) {
            return Err(std::io::Error::new(
                std::io::ErrorKind::PermissionDenied,
                "Blocked private or loopback address",
            ));
        }
        Ok(addrs)
    }
}

fn check_literal_host<F>(host: &str, allow_ip: &F) -> Result<(), DroppedImageError>
where
    F: Fn(IpAddr) -> bool,
{
    if let Ok(ip) = host.parse::<IpAddr>()
        && !allow_ip(ip)
    {
        return Err(DroppedImageError::InvalidUrl(
            "Blocked private or loopback address".into(),
        ));
    }
    Ok(())
}

fn fetch_dropped_url<F>(
    initial: &ParsedHttpUrl,
    max_bytes: u64,
    allow_ip: F,
) -> Result<(ParsedHttpUrl, Vec<u8>), DroppedImageError>
where
    F: Fn(IpAddr) -> bool + Send + Sync + 'static,
{
    let allow_ip = std::sync::Arc::new(allow_ip);
    let resolver_allow = std::sync::Arc::clone(&allow_ip);
    let agent = ureq::AgentBuilder::new()
        .redirects(0)
        .timeout_connect(DROPPED_URL_CONNECT_TIMEOUT)
        .timeout_read(DROPPED_URL_READ_TIMEOUT)
        .timeout(DROPPED_URL_TOTAL_TIMEOUT)
        .resolver(PolicyResolver {
            allow_ip: move |ip| resolver_allow(ip),
        })
        .build();

    let mut current = initial.clone();
    for hop in 0..=MAX_DROPPED_URL_REDIRECTS {
        check_literal_host(&current.host, allow_ip.as_ref())?;
        let response = agent
            .get(&current.raw)
            .set("User-Agent", "kinshoko")
            .call()
            .map_err(|error| match error {
                ureq::Error::Status(status, _) => DroppedImageError::Refused(status),
                ureq::Error::Transport(transport) => {
                    let message = transport.message().unwrap_or_default();
                    if message.contains("Blocked private or loopback address")
                        || transport.source().is_some_and(|src| {
                            src.to_string()
                                .contains("Blocked private or loopback address")
                        })
                    {
                        DroppedImageError::InvalidUrl("Blocked private or loopback address".into())
                    } else {
                        DroppedImageError::Fetch(match transport.message() {
                            Some(msg) => format!("{} ({msg})", transport.kind()),
                            None => transport.kind().to_string(),
                        })
                    }
                }
            })?;

        let status = response.status();
        if matches!(status, 301 | 302 | 303 | 307 | 308) {
            if hop == MAX_DROPPED_URL_REDIRECTS {
                return Err(DroppedImageError::Fetch("Too many redirects".into()));
            }
            let location = response.header("location").ok_or_else(|| {
                DroppedImageError::Fetch(format!("Redirect {status} missing Location header"))
            })?;
            current = resolve_redirect(&current, location)?;
            continue;
        }
        if let Some(len) = response
            .header("content-length")
            .and_then(|value| value.parse::<u64>().ok())
            && len > max_bytes
        {
            return Err(DroppedImageError::TooLarge);
        }
        let mut bytes = Vec::new();
        response
            .into_reader()
            .take(max_bytes.saturating_add(1))
            .read_to_end(&mut bytes)
            .map_err(|error| DroppedImageError::Fetch(error.to_string()))?;
        if bytes.len() as u64 > max_bytes {
            return Err(DroppedImageError::TooLarge);
        }
        return Ok((current, bytes));
    }
    unreachable!()
}

fn safe_stem(name: &str) -> String {
    let leaf = name.rsplit(['/', '\\']).next().unwrap_or_default();
    let stem = leaf.rsplit_once('.').map_or(leaf, |(stem, _)| stem);
    let clean: String = stem
        .chars()
        .map(|c| {
            if c.is_control() || "<>:\"/\\|?*".contains(c) {
                '_'
            } else {
                c
            }
        })
        .scan(0, |bytes, c| {
            *bytes += c.len_utf8();
            (*bytes <= 160).then_some(c)
        })
        .collect();
    let clean = clean.trim_matches([' ', '.']);
    let device = clean
        .split('.')
        .next()
        .unwrap_or_default()
        .to_ascii_uppercase();
    let reserved = matches!(device.as_str(), "CON" | "PRN" | "AUX" | "NUL")
        || ["COM", "LPT"].iter().any(|prefix| {
            device.strip_prefix(prefix).is_some_and(|n| {
                matches!(
                    n,
                    "1" | "2" | "3" | "4" | "5" | "6" | "7" | "8" | "9" | "¹" | "²" | "³"
                )
            })
        });
    if clean.is_empty() {
        "image".into()
    } else if reserved {
        format!("_{clean}")
    } else {
        clean.into()
    }
}
