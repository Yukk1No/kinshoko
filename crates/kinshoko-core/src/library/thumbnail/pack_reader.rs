use super::*;
use std::collections::HashMap;
use std::sync::{OnceLock, mpsc};
use std::time::{Duration, Instant};

type Request = (String, mpsc::SyncSender<Option<Vec<u8>>>);

/// One lazy reader per open library. A burst of wall requests shares a prepared
/// index lookup and immutable segment handles. Release the shared file lock on
/// a miss, timeout, or deadline, even when the client goes idle.
#[derive(Default)]
pub(in crate::library) struct PackReader {
    requests: OnceLock<mpsc::Sender<Request>>,
}

impl PackReader {
    pub(in crate::library) fn get(&self, pack: MediaCachePack, key: String) -> Option<Vec<u8>> {
        let requests = self.requests.get_or_init(|| {
            let (send, receive) = mpsc::channel();
            std::thread::spawn(move || serve(&pack, &receive));
            send
        });
        let (reply, receive) = mpsc::sync_channel(1);
        requests.send((key, reply)).ok()?;
        receive.recv().ok()?
    }
}

fn serve(pack: &MediaCachePack, requests: &mpsc::Receiver<Request>) {
    while let Ok((mut key, mut reply)) = requests.recv() {
        let Some((_lease, db)) = open(pack) else {
            let _ = reply.send(None);
            continue;
        };
        let Ok(mut lookup) = db.prepare(&format!("{SELECT} WHERE key=?1")) else {
            let _ = reply.send(None);
            continue;
        };
        let mut files = HashMap::new();
        let started = Instant::now();
        loop {
            let bytes = lookup.query_row([&key], Entry::row).ok().and_then(|entry| {
                if !files.contains_key(&entry.generation) {
                    if files.len() >= 8 {
                        files.clear();
                    }
                    let file = File::open(pack.path(&entry.generation).ok()?).ok()?;
                    files.insert(entry.generation.clone(), file);
                }
                entry.read(files.get_mut(&entry.generation)?).ok()
            });
            let miss = bytes.is_none();
            let _ = reply.send(bytes);
            let Some(left) = Duration::from_millis(3).checked_sub(started.elapsed()) else {
                break;
            };
            if miss {
                break;
            }
            match requests.recv_timeout(left.min(Duration::from_micros(250))) {
                Ok(next) => (key, reply) = next,
                Err(_) => break,
            }
        }
    }
}

fn open(pack: &MediaCachePack) -> Option<(File, Connection)> {
    let lock = File::open(pack.dir.join("writer.lock")).ok()?;
    lock.lock_shared().ok()?;
    let db = Connection::open_with_flags(
        pack.dir.join("index.sqlite"),
        rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY,
    )
    .ok()?;
    Some((lock, db))
}
