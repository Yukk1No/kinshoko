use std::path::Path;
use std::time::Duration;

use rusqlite::{Connection, OpenFlags, Result};

/// Authoritative application stores acknowledge a commit only after a full WAL sync.
pub(crate) fn open(path: impl AsRef<Path>) -> Result<Connection> {
    writer(Connection::open(path)?)
}

/// An explicit operation on an existing library must never create a replacement.
pub(crate) fn open_existing(path: impl AsRef<Path>) -> Result<Connection> {
    let conn = Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_WRITE)?;
    configure(&conn)?;
    // Preserve the existing journal mode. Even a rejected operation can open this
    // connection before rechecking the identity and format on the same handle.
    conn.pragma_update(None, "synchronous", "FULL")?;
    Ok(conn)
}

fn writer(conn: Connection) -> Result<Connection> {
    configure(&conn)?;
    conn.pragma_update(None, "journal_mode", "WAL")?;
    conn.pragma_update(None, "synchronous", "FULL")?;
    Ok(conn)
}

/// A reader inherits the database's journal mode, including DELETE on a backup copy.
pub(crate) fn read_only(path: impl AsRef<Path>) -> Result<Connection> {
    let conn = Connection::open_with_flags(
        path,
        OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX,
    )?;
    configure(&conn)?;
    Ok(conn)
}

fn configure(conn: &Connection) -> Result<()> {
    conn.busy_timeout(Duration::from_secs(5))?;
    conn.execute_batch(
        "PRAGMA cache_size=-65536;
         PRAGMA mmap_size=268435456;
         PRAGMA temp_store=MEMORY;
         PRAGMA foreign_keys=ON;",
    )
}

/// Only for our private, independent copy. With the bundled SQLite a read-only
/// handle misses CHECK violations during quick_check. Never use the live database.
pub(crate) fn quick_check_copy(path: impl AsRef<Path>) -> Result<bool> {
    let conn = open_existing(path)?;
    Ok(conn.query_row("PRAGMA quick_check", [], |row| row.get::<_, String>(0))? == "ok")
}
