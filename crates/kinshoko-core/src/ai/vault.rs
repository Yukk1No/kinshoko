use super::*;
use crate::data_dirs::DataDirs;
use serde::{Deserialize, Serialize};
use std::{fs, io, path::PathBuf, sync::Mutex};
static WRITER: Mutex<()> = Mutex::new(());
const HEADER: &[u8] = b"KSBYOK\x01";
const PURPOSE: &str = "kinshoko.byok.v1";

pub struct Secret(pub(super) Vec<u8>);
impl Secret {
    pub fn new(bytes: Vec<u8>) -> Result<Self, Error> {
        let s = Self(bytes);
        if !(1..=4096).contains(&s.0.len()) || !s.0.iter().all(u8::is_ascii_graphic) {
            return Err(Error::Configuration);
        }
        Ok(s)
    }
    pub(super) fn header(&self) -> Result<&str, Error> {
        std::str::from_utf8(&self.0).map_err(|_| Error::Locked)
    }
}
impl Drop for Secret {
    fn drop(&mut self) {
        self.0.fill(0);
        std::hint::black_box(&self.0);
    }
}
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
pub enum Provider {
    OpenAi,
    Gemini,
    Anthropic,
    Jev,
    Compatible { base: String, format: Format },
}
#[derive(Clone, Copy, Debug, Serialize, Deserialize, PartialEq)]
pub enum Format {
    Strict,
    Object,
    Prompt,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Profile {
    pub id: String,
    pub provider: Provider,
    pub understand: Option<String>,
    pub decide: Option<String>,
}
#[derive(Clone, Debug, Serialize, Deserialize, Default)]
pub struct View {
    pub revision: u64,
    pub profiles: Vec<Profile>,
    pub understand: Option<String>,
    pub decide: Option<String>,
}
pub enum Change {
    Add(Provider, Option<String>, Option<String>, Secret),
    Rotate(String, Secret),
    Models(String, Option<String>, Option<String>),
    Route(Channel, Option<String>),
    Remove(String),
    Reset,
}
#[derive(Clone, Copy)]
pub enum Channel {
    Understand,
    Decide,
}

// Only the private DPAPI encoding can serialize key material.
#[derive(Serialize, Deserialize)]
struct Disk {
    purpose: String,
    view: View,
    keys: Vec<Key>,
}
#[derive(Serialize, Deserialize)]
struct Key(Vec<u8>);
impl Drop for Key {
    fn drop(&mut self) {
        self.0.fill(0);
        std::hint::black_box(&self.0);
    }
}
impl From<Secret> for Key {
    fn from(mut s: Secret) -> Self {
        Key(std::mem::take(&mut s.0))
    }
}
impl Default for Disk {
    fn default() -> Self {
        Self {
            purpose: PURPOSE.into(),
            view: View::default(),
            keys: vec![],
        }
    }
}
impl Disk {
    fn index(&self, id: &str) -> Result<usize, Error> {
        self.view
            .profiles
            .iter()
            .position(|p| p.id == id)
            .ok_or(Error::Configuration)
    }
    fn validate(&self) -> Result<(), Error> {
        let v = &self.view;
        if self.purpose != PURPOSE || self.keys.len() != v.profiles.len() || self.keys.len() > 16 {
            return Err(Error::Locked);
        }
        for (p, k) in v.profiles.iter().zip(&self.keys) {
            if p.understand.is_none() && p.decide.is_none()
                || p.provider == Provider::Jev && p.understand.is_some()
                || matches!(
                    p.provider,
                    Provider::Anthropic | Provider::Compatible { .. }
                ) && p.decide.is_some()
            {
                return Err(Error::Configuration);
            }
            if let Provider::Compatible { base, .. } = &p.provider {
                validate_base(base)?;
            }
            Secret::new(k.0.clone())?;
            for model in p.understand.iter().chain(&p.decide) {
                if !model_ok(model) {
                    return Err(Error::Configuration);
                }
            }
        }
        for key in &self.keys {
            if serde_json::to_vec(v)
                .map_err(|_| Error::Configuration)?
                .windows(key.0.len())
                .any(|w| w == key.0)
            {
                return Err(Error::Configuration);
            }
        }
        if let Some(id) = &v.understand
            && v.profiles[self.index(id)?].understand.is_none()
        {
            return Err(Error::Configuration);
        }
        if let Some(id) = &v.decide
            && v.profiles[self.index(id)?].decide.is_none()
        {
            return Err(Error::Configuration);
        }
        Ok(())
    }
}
pub(super) fn model_ok(s: &str) -> bool {
    (1..=128).contains(&s.len())
        && s.as_bytes()[0].is_ascii_alphanumeric()
        && s.bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"._-".contains(&b))
}
fn validate_base(base: &str) -> Result<(), Error> {
    let Some(rest) = base.strip_prefix("https://") else {
        return Err(Error::Endpoint);
    };
    let parsed = ureq::post(base)
        .request_url()
        .map_err(|_| Error::Endpoint)?;
    let url = parsed.as_url();
    if url.query().is_some()
        || url.fragment().is_some()
        || !url.username().is_empty()
        || url.password().is_some()
        || url.as_str().trim_end_matches('/') != base
        || url.host_str().is_none_or(|h| {
            h == "localhost"
                || h.ends_with(".localhost")
                || h.ends_with(".local")
                || h.parse::<std::net::IpAddr>()
                    .is_ok_and(|ip| !transport::public(ip))
        })
    {
        return Err(Error::Endpoint);
    }
    let mut parts = rest.split('/');
    let authority = parts.next().unwrap_or_default();
    let host = if let Some((host, port)) = authority.split_once(':') {
        if !matches!(port.parse::<u16>(), Ok(1..)) {
            return Err(Error::Endpoint);
        }
        host
    } else {
        authority
    };
    if base.len() > 1024
        || host.len() > 253
        || !host.contains('.')
        || host.split('.').any(|s| {
            s.is_empty()
                || s.len() > 63
                || s.starts_with('-')
                || s.ends_with('-')
                || !s
                    .bytes()
                    .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
        })
        || parts.any(|s| !model_ok(s) || !clean(s))
    {
        return Err(Error::Endpoint);
    }
    Ok(())
}
trait Protector: Send + Sync {
    fn seal(&self, data: &[u8]) -> io::Result<Vec<u8>>;
    fn open(&self, data: &[u8]) -> io::Result<Vec<u8>>;
}
struct Dpapi;
impl Protector for Dpapi {
    fn seal(&self, d: &[u8]) -> io::Result<Vec<u8>> {
        kinshoko_dpapi::protect(d)
    }
    fn open(&self, d: &[u8]) -> io::Result<Vec<u8>> {
        kinshoko_dpapi::unprotect(d)
    }
}
pub struct Vault {
    pub(super) root: PathBuf,
    protector: Box<dyn Protector>,
}
fn io_error(_: io::Error) -> Error {
    Error::Storage
}
impl Vault {
    pub fn new(dirs: &DataDirs) -> Result<Self, Error> {
        if !cfg!(windows) {
            return Err(Error::Unsupported);
        }
        Ok(Self {
            root: dirs.device().canonicalize().map_err(io_error)?,
            protector: Box::new(Dpapi),
        })
    }
    fn path(&self) -> Result<PathBuf, Error> {
        let dir = self.root.join("byok");
        for parent in dir.ancestors() {
            if parent
                .join("library.sqlite")
                .try_exists()
                .map_err(io_error)?
            {
                return Err(Error::Storage);
            }
        }
        if self.root.canonicalize().map_err(io_error)? != self.root {
            return Err(Error::Storage);
        }
        match fs::create_dir(&dir) {
            Ok(()) => (),
            Err(e) if e.kind() == io::ErrorKind::AlreadyExists => (),
            Err(e) => return Err(io_error(e)),
        }
        if dir.canonicalize().map_err(io_error)? != dir
            || !dir.symlink_metadata().map_err(io_error)?.is_dir()
        {
            return Err(Error::Storage);
        }
        let path = dir.join("profiles.v1.dpapi");
        match path.symlink_metadata() {
            Ok(m) if m.is_file() && m.len() <= 1024 * 1024 => (),
            Err(e) if e.kind() == io::ErrorKind::NotFound => (),
            _ => return Err(Error::Storage),
        }
        match fs::remove_file(dir.join("profiles.v1.dpapi.tmp")) {
            Ok(()) => (),
            Err(e) if e.kind() == io::ErrorKind::NotFound => (),
            Err(e) => return Err(io_error(e)),
        }
        Ok(path)
    }
    fn read(&self) -> Result<Disk, Error> {
        let bytes = match fs::read(self.path()?) {
            Ok(b) => b,
            Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(Disk::default()),
            Err(e) => return Err(io_error(e)),
        };
        let plain = Secret(
            self.protector
                .open(bytes.strip_prefix(HEADER).ok_or(Error::Locked)?)
                .map_err(|_| Error::Locked)?,
        );
        let disk: Disk = serde_json::from_slice(&plain.0).map_err(|_| Error::Locked)?;
        disk.validate().map_err(|_| Error::Locked)?;
        Ok(disk)
    }
    pub fn view(&self) -> Result<View, Error> {
        let _lock = WRITER.lock().map_err(|_| Error::Locked)?;
        Ok(self.read()?.view)
    }
    pub fn change(&self, revision: u64, op: Change) -> Result<View, Error> {
        let _lock = WRITER.lock().map_err(|_| Error::Locked)?;
        let mut d = match self.read() {
            Err(Error::Locked) if matches!(op, Change::Reset) => Disk::default(),
            r => r?,
        };
        if d.view.revision != revision {
            return Err(Error::Conflict);
        }
        match op {
            Change::Add(provider, understand, decide, s) => {
                d.view.profiles.push(Profile {
                    id: uuid::Uuid::new_v4().to_string(),
                    provider,
                    understand,
                    decide,
                });
                d.keys.push(s.into())
            }
            Change::Rotate(id, s) => {
                let i = d.index(&id)?;
                d.keys[i] = s.into()
            }
            Change::Models(id, u, b) => {
                let i = d.index(&id)?;
                let p = &mut d.view.profiles[i];
                p.understand = u;
                p.decide = b
            }
            Change::Route(Channel::Understand, id) => d.view.understand = id,
            Change::Route(Channel::Decide, id) => d.view.decide = id,
            Change::Remove(id) => {
                let i = d.index(&id)?;
                d.keys.remove(i);
                d.view.profiles.remove(i);
                for r in [&mut d.view.understand, &mut d.view.decide] {
                    if r.as_ref() == Some(&id) {
                        *r = None
                    }
                }
            }
            Change::Reset => d = Disk::default(),
        }
        d.view.revision = revision.checked_add(1).ok_or(Error::Conflict)?;
        d.validate()?;
        let plain = Secret(serde_json::to_vec(&d).map_err(|_| Error::Storage)?);
        let cipher = self.protector.seal(&plain.0).map_err(io_error)?;
        let path = self.path()?;
        let bytes = [HEADER, &cipher].concat();
        transport::commit_change(&self.root, || {
            crate::atomic_file::replace(&path, &bytes).map_err(io_error)
        })?;
        Ok(d.view)
    }
    pub(super) fn route(
        &self,
        revision: u64,
        probe_profile: Option<&str>,
        channel: Channel,
    ) -> Result<(String, Provider, String, Secret), Error> {
        let _lock = WRITER.lock().map_err(|_| Error::Locked)?;
        let mut d = self.read()?;
        if d.view.revision != revision {
            return Err(Error::Conflict);
        }
        let id = probe_profile
            .or(match channel {
                Channel::Understand => d.view.understand.as_deref(),
                Channel::Decide => d.view.decide.as_deref(),
            })
            .ok_or(Error::NotConfigured)?;
        let i = d.index(id)?;
        let p = d.view.profiles.remove(i);
        let model = match channel {
            Channel::Understand => p.understand,
            Channel::Decide => p.decide,
        }
        .ok_or(Error::NotConfigured)?;
        Ok((
            p.id,
            p.provider,
            model,
            Secret(std::mem::take(&mut d.keys[i].0)),
        ))
    }
}

#[cfg(test)]
pub(super) fn offline(root: &std::path::Path) -> Vault {
    // Random opaque handles resolve only in this process. No fallback cipher.
    struct Memory;
    static DATA: Mutex<Vec<(Vec<u8>, Vec<u8>)>> = Mutex::new(Vec::new());
    impl Protector for Memory {
        fn seal(&self, d: &[u8]) -> io::Result<Vec<u8>> {
            let handle = uuid::Uuid::new_v4().as_bytes().to_vec();
            DATA.lock().unwrap().push((handle.clone(), d.to_vec()));
            Ok(handle)
        }
        fn open(&self, d: &[u8]) -> io::Result<Vec<u8>> {
            DATA.lock()
                .unwrap()
                .iter()
                .find(|(id, _)| id == d)
                .map(|(_, bytes)| bytes.clone())
                .ok_or(io::ErrorKind::InvalidData.into())
        }
    }
    Vault {
        root: root.canonicalize().unwrap(),
        protector: Box::new(Memory),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn ai_endpoint_whitelist() {
        assert!(validate_base("https://example.org:8443/proxy/v1").is_ok());
        for url in [
            "http://example.org",
            "https://user:pw@example.org",
            "https://127.0.0.1",
            "https://169.254.169.254",
            "https://example.org/../v1",
            "https://example.org/a%2Fb",
            "https://example.org?key=secret",
            "https://example.org/#bad",
            "https://example.org/sk-token",
            "https://example.org:0",
        ] {
            assert_eq!(validate_base(url), Err(Error::Endpoint));
        }
        for model in ["", "..", "x?key=bad", "a/b", "x\r\nHeader"] {
            assert!(!model_ok(model))
        }
    }
}

#[cfg(test)]
mod change_tests {
    use super::*;

    struct DuringChange<'a>(&'a Vault, &'a Vault);

    impl Transport for DuringChange<'_> {
        fn post(&self, _: &Wire, call: &Call) -> Result<Response, Error> {
            call.check()?;
            assert_eq!(
                self.0.change(0, Change::Reset).unwrap_err(),
                Error::Conflict
            );
            assert_eq!(call.check(), Ok(()), "failed change");
            self.1.change(0, Change::Reset).unwrap();
            assert_eq!(call.check(), Ok(()), "unrelated vault");
            self.0.change(1, Change::Reset).unwrap();
            assert_eq!(call.write(|| panic!("stale write")), Err(Error::Conflict));
            Err(Error::Conflict)
        }
    }

    struct Allowed;
    impl Permit for Allowed {
        fn check(&self) -> Result<(), Error> {
            Ok(())
        }
        fn commit(
            &self,
            write: &mut dyn FnMut() -> io::Result<usize>,
        ) -> Result<io::Result<usize>, Error> {
            Ok(write())
        }
    }

    #[test]
    fn only_committed_changes_to_the_same_vault_revoke_calls() {
        let dir = tempfile::tempdir().unwrap();
        let other = tempfile::tempdir().unwrap();
        let vault = offline(dir.path());
        let view = vault
            .change(
                0,
                Change::Add(
                    Provider::OpenAi,
                    Some("example".into()),
                    None,
                    Secret::new(b"test-only-9786".to_vec()).unwrap(),
                ),
            )
            .unwrap();
        let probe = Request::probe(view.profiles[0].id.clone(), Channel::Understand).unwrap();
        let transport = DuringChange(&offline(dir.path()), &offline(other.path()));
        assert!(matches!(
            vault.submit(1, probe, &transport, &Allowed),
            Err(Error::Conflict)
        ));
        assert_eq!(vault.view().unwrap().revision, 2);
    }
}
