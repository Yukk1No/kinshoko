//! 资料库的 SQLite 存储：迁移、单写线程与读连接池（#8 验证过的格式）。
//!
//! 写入只经过 [`Writer`] 的专属线程顺序执行，每个任务是一个短事务；
//! 文件 I/O 与哈希在调用方的线程里先做完，不进事务。

use std::path::Path;
use std::sync::mpsc;
use std::sync::{Mutex, MutexGuard};
use std::thread::JoinHandle;

use rusqlite::Connection;
use rusqlite_migration::{M, Migrations};

use super::Error;

/// 只追加，不改已发布的迁移。
fn migrations() -> Migrations<'static> {
    Migrations::new(migration_list())
}

fn migration_list() -> Vec<M<'static>> {
    vec![
        M::up(include_str!("migrations/0001_library.sql")),
        M::up(include_str!("migrations/0051_tags.sql")),
        M::up(include_str!("migrations/0046_import_pending.sql")),
        // 文件名按工单编号；执行顺序按合入先后（#51、#46 先于 #50 合入），只往后追加。
        M::up(include_str!("migrations/0050_folders_notes_trash.sql")),
        M::up(include_str!("migrations/0052_tagging.sql")),
        M::up(include_str!("migrations/0056_personal_approx.sql")),
        M::up(include_str!("migrations/0053_manual_rating.sql")),
        M::up(include_str!("migrations/0045_image_colour.sql")),
        M::up(include_str!("migrations/0057_eagle_import.sql")),
        M::up(include_str!("migrations/0057_eagle_initial_trash.sql")),
        M::up(include_str!("migrations/0058_eagle_reimport.sql")),
        M::up(include_str!("migrations/0077_folder_decision.sql")),
        M::up(include_str!("migrations/0077_list_revision.sql")),
        M::up(include_str!("migrations/0067_permanent_delete.sql")),
        M::up(include_str!("migrations/0068_package_import.sql")),
        M::up(include_str!("migrations/0069_restore_provenance.sql")),
        M::up(include_str!("migrations/0093_eagle_deleted_content.sql")),
        M::up(include_str!("migrations/0087_folder_revision.sql")),
        M::up(include_str!("migrations/0090_portable_tags.sql")),
        M::up_with_hook(
            include_str!("migrations/0217_tag_source_name.sql"),
            super::eagle_tags::upgrade_source_names,
        ),
        M::up(include_str!("migrations/0313_placeholders.sql")),
        // #475：加列不能写成可重跑的 SQL，在钩子里先看列在不在。
        M::up_with_hook("", super::tagging_state::add_tagging_failure),
        M::up(include_str!("migrations/0418_image_set_revision.sql")),
        // 已进库的 pixiv 订阅与 Eagle 来源层：R-18 标签改为成人分级。
        M::up_with_hook("", super::rating::adult_mark::upgrade_existing),
    ]
}

// The baseline covers the 24 published migrations. Tables whose columns changed
// are created in their final shape. The other objects use the original SQL.
const BASELINE_VERSION: i64 = 24;
const BASELINE: &str = concat!(
    "CREATE TABLE library (
    id             TEXT PRIMARY KEY,
    name           TEXT NOT NULL,
    format_version INTEGER NOT NULL,
    created_at     INTEGER NOT NULL
);

CREATE TABLE image (
    seq           INTEGER PRIMARY KEY,
    id            TEXT NOT NULL UNIQUE,
    sha256        TEXT NOT NULL UNIQUE,
    size          INTEGER NOT NULL,
    format        TEXT NOT NULL,
    rel_path      TEXT NOT NULL,

    width         INTEGER NOT NULL,
    height        INTEGER NOT NULL,
    orientation   INTEGER NOT NULL,
    original_name TEXT NOT NULL,
    imported_at   INTEGER NOT NULL,
    note_manual TEXT,
    deleted_at INTEGER,
    rating_manual TEXT CHECK (rating_manual IN ('general', 'sensitive', 'questionable', 'explicit')),
    collected_at INTEGER,
    eagle_initial_trash INTEGER NOT NULL DEFAULT 0 CHECK (eagle_initial_trash IN (0, 1)),
    previous_image_id TEXT REFERENCES image(id)
);

CREATE TABLE image_source (
    image_id    TEXT NOT NULL REFERENCES image(id),
    source      TEXT NOT NULL,
    location    TEXT NOT NULL,
    recorded_at INTEGER NOT NULL,
    note TEXT,
    url TEXT,
    PRIMARY KEY (image_id, source, location)
);
CREATE TABLE folder (
    id         TEXT PRIMARY KEY,
    name       TEXT NOT NULL,
    parent_id  TEXT REFERENCES folder(id),
    ord        INTEGER NOT NULL,
    created_at INTEGER NOT NULL
);
CREATE INDEX folder_parent ON folder(parent_id, ord);

CREATE TABLE folder_member (
    folder_id TEXT NOT NULL REFERENCES folder(id),
    image_id  TEXT NOT NULL REFERENCES image(id),
    added_at  INTEGER NOT NULL,
    PRIMARY KEY (folder_id, image_id)
);
CREATE INDEX folder_member_image ON folder_member(image_id);
CREATE TABLE rating_fact (
    image_id TEXT NOT NULL REFERENCES image(id),
    source   TEXT NOT NULL,
    rating   TEXT NOT NULL CHECK (rating IN ('general', 'sensitive', 'questionable', 'explicit')),
    score    REAL,
    PRIMARY KEY (image_id, source)
);


CREATE TABLE tagging_state (
    image_id TEXT NOT NULL REFERENCES image(id),
    source   TEXT NOT NULL,
    status   TEXT NOT NULL CHECK (status IN ('done', 'failed')),
    reason   TEXT,
    at       INTEGER NOT NULL,
    failure TEXT CHECK (failure IN ('bad_image', 'crashed')),
    PRIMARY KEY (image_id, source)
);
CREATE INDEX tagging_state_by_source ON tagging_state(source);
CREATE TABLE import_source (
    id TEXT PRIMARY KEY,
    kind TEXT NOT NULL CHECK (kind = 'eagle'),
    location TEXT NOT NULL UNIQUE,
    raw_library_json TEXT NOT NULL,
    mapping_version INTEGER NOT NULL,
    registered_at INTEGER NOT NULL,
    relocated_from TEXT
);

CREATE TABLE eagle_folder (
    source_id TEXT NOT NULL REFERENCES import_source(id),
    external_id TEXT NOT NULL,
    folder_id TEXT NOT NULL UNIQUE REFERENCES folder(id),
    PRIMARY KEY (source_id, external_id)
);

CREATE TABLE source_binding (
    source_id TEXT NOT NULL REFERENCES import_source(id),
    external_id TEXT NOT NULL,
    sha256 TEXT NOT NULL,
    image_id TEXT NOT NULL REFERENCES image(id),
    raw_item_json TEXT NOT NULL,
    state TEXT NOT NULL CHECK (state IN ('present', 'trashed', 'missing', 'superseded')),
    collected_at INTEGER NOT NULL,
    PRIMARY KEY (source_id, external_id, sha256)
);
CREATE INDEX source_binding_image ON source_binding(image_id);

CREATE TABLE region_note (
    source_id TEXT NOT NULL,
    external_id TEXT NOT NULL,
    sha256 TEXT NOT NULL,
    ord INTEGER NOT NULL,
    basis TEXT NOT NULL CHECK (basis = 'eagle-raw-unverified'),
    raw_json TEXT NOT NULL,
    PRIMARY KEY (source_id, external_id, sha256, ord),
    FOREIGN KEY (source_id, external_id, sha256)
        REFERENCES source_binding(source_id, external_id, sha256)
);
CREATE INDEX image_deleted ON image(deleted_at, seq);
CREATE INDEX image_previous ON image(previous_image_id);
CREATE TABLE IF NOT EXISTS placeholder (
    sha256 TEXT PRIMARY KEY,
    pipeline TEXT NOT NULL,
    mime TEXT NOT NULL,
    bytes BLOB NOT NULL
) WITHOUT ROWID;",
    include_str!("migrations/0051_tags.sql"),
    include_str!("migrations/0046_import_pending.sql"),
    include_str!("migrations/0056_personal_approx.sql"),
    include_str!("migrations/0045_image_colour.sql"),
    include_str!("migrations/0077_folder_decision.sql"),
    include_str!("migrations/0077_list_revision.sql"),
    include_str!("migrations/0067_permanent_delete.sql"),
    include_str!("migrations/0068_package_import.sql"),
    include_str!("migrations/0069_restore_provenance.sql"),
    include_str!("migrations/0093_eagle_deleted_content.sql"),
    include_str!("migrations/0087_folder_revision.sql"),
    include_str!("migrations/0090_portable_tags.sql"),
    include_str!("migrations/0217_tag_source_name.sql"),
    include_str!("migrations/0418_image_set_revision.sql"),
);

/// 数据库是最新格式（迁移都已执行）。只读打开、不能升级时用它核对。
pub(super) fn is_current(conn: &Connection) -> Result<bool, Error> {
    let version: i64 = conn.query_row("PRAGMA user_version", [], |r| r.get(0))?;
    let latest = i64::try_from(migration_list().len()).unwrap_or(i64::MAX);
    Ok(version >= latest)
}

/// 只读的写连接替身：不在后台另开写入（参考组读取未激活的资料库用，#66）。
pub(super) fn read_only_writer(path: &Path) -> Result<Writer, Error> {
    Ok(Writer::spawn(reader(path, false)?))
}

pub(crate) const DB_FILE: &str = "library.sqlite";

/// SQLite 不会自己处理超过 260 个字符的 Windows 路径；换成 `\\?\` 形式的绝对路径交给它。
/// 标准库的文件操作已经会自动这样做。
pub(super) fn sqlite_path(path: &Path) -> Result<std::path::PathBuf, Error> {
    let path = std::path::absolute(path)?;
    if cfg!(windows) {
        let s = path.to_string_lossy();
        if !s.starts_with(r"\\") {
            return Ok(format!(r"\\?\{s}").into());
        }
        if let Some(unc) = s.strip_prefix(r"\\").filter(|r| !r.starts_with(['?', '.'])) {
            return Ok(format!(r"\\?\UNC\{unc}").into());
        }
    }
    Ok(path)
}

/// 打开（必要时升级）数据库。比本程序新的数据库版本会被拒绝。
pub(super) fn open_db(path: &Path) -> Result<Connection, Error> {
    let started = std::time::Instant::now();
    let mut conn = crate::sqlite::open(sqlite_path(path)?)?;
    migrations().to_latest(&mut conn)?;
    let tx = conn.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
    install_projections(&tx)?;
    tx.commit()?;
    crate::diagnostics::took("资料库：打开数据库并迁移", started, None);
    Ok(conn)
}

pub(super) fn create_db(path: &Path, name: &str) -> Result<Connection, Error> {
    let target = sqlite_path(path)?;
    let setup = Connection::open(&target)?;
    const EMPTY: &str = "SELECT user_version=0 AND NOT EXISTS (SELECT 1 FROM sqlite_schema)
                         FROM pragma_user_version";
    if !setup.query_row(EMPTY, [], |row| row.get::<_, bool>(0))? {
        return Err(Error::NotEmpty(path.parent().unwrap_or(path).to_owned()));
    }
    // Switching an empty SQLite file to WAL is a separate transaction. It has
    // no library facts yet. The authoritative writer uses FULL for the actual
    // schema and identity commit; SQLite cannot switch synchronous mid-transaction.
    setup.pragma_update(None, "synchronous", "NORMAL")?;
    setup.pragma_update(None, "journal_mode", "WAL")?;
    let mut conn = crate::sqlite::open(target)?;
    drop(setup);
    let tx = conn.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
    if !tx.query_row(EMPTY, [], |row| row.get::<_, bool>(0))? {
        return Err(Error::NotEmpty(path.parent().unwrap_or(path).to_owned()));
    }
    tx.execute_batch(BASELINE)?;
    tx.pragma_update(None, "user_version", BASELINE_VERSION)?;
    install_projections(&tx)?;
    tx.execute(
        "INSERT INTO library (id,name,format_version,created_at) VALUES (?1,?2,?3,?4)",
        rusqlite::params![
            uuid::Uuid::new_v4().simple().to_string(),
            name,
            super::FORMAT_VERSION,
            super::now_ms()
        ],
    )?;
    tx.commit()?;
    Ok(conn)
}

fn install_projections(tx: &rusqlite::Transaction<'_>) -> Result<(), Error> {
    if !tracks_eagle_paths(tx)? {
        tx.execute_batch(include_str!("migrations/1036_eagle_path_revision.sql"))?;
    }
    if !has_search_index(tx)? {
        tx.execute_batch(&format!(
            "CREATE VIEW rank_from_facts AS SELECT id, {} AS rank FROM image",
            super::rating::rank_from_facts_sql()
        ))?;
        tx.execute_batch(include_str!("migrations/1037_materialized_search.sql"))?;
    }
    if !tx.query_row(
        "SELECT EXISTS(SELECT 1 FROM sqlite_schema WHERE type='trigger' AND name='fts_searchable_source_insert')",
        [],
        |r| r.get::<_, bool>(0),
    )? {
        tx.execute_batch(include_str!("migrations/1072_file_source_fts.sql"))?;
    }
    if !has_tag_usage(tx)? {
        tx.execute_batch(include_str!("tags/counts.sql"))?;
    }
    install_catalog_input_revision(tx)?;
    super::provider_text::index_writer(tx)?;
    // Same contract as 1037. Reinstalling a lost trigger also writes a barrier row, so no
    // workspace continues across changes the log may have missed.
    if !super::provider::tracks_changes(tx)? {
        tx.execute_batch(include_str!("migrations/1038_provider_change_log.sql"))?;
    }
    Ok(())
}

/// These additive triggers leave the file format usable by older writers.
pub(super) fn tracks_eagle_paths(conn: &Connection) -> Result<bool, Error> {
    Ok(conn.query_row(
        "SELECT count(*) = 2 FROM sqlite_schema WHERE type='trigger' AND name IN
         ('list_revision_eagle_location_update', 'list_revision_eagle_location_delete')",
        [],
        |row| row.get(0),
    )?)
}

/// 只读资料库身份；登记列表的可用性检查不升级数据库，也不启动对账。
pub(super) fn inspect_db(path: &Path) -> Result<Connection, Error> {
    Ok(crate::sqlite::read_only(sqlite_path(path)?)?)
}

pub(super) fn has_search_index(conn: &Connection) -> rusqlite::Result<bool> {
    conn.query_row(
        "SELECT EXISTS (SELECT 1 FROM main.sqlite_schema WHERE name='image_fts' AND type='table')",
        [],
        |row| row.get(0),
    )
}

pub(super) fn has_tag_usage(conn: &Connection) -> rusqlite::Result<bool> {
    conn.query_row(
        "SELECT count(*)=6 FROM sqlite_schema WHERE type='trigger' AND name IN
         ('mat_usage_delta','mat_usage_attach','mat_usage_detach','mat_usage_image_insert',
          'mat_usage_image_delete','mat_usage_image_update')",
        [],
        |row| row.get(0),
    )
}

// Synchronization consumes definitions and legacy management data. Changes to
// membership or visibility affect the projected counts, not catalog identity.
const CATALOG_INPUTS: &[&str] = &[
    "tag",
    "tag_name",
    "tag_external",
    "tag_alias",
    "tag_source_name",
    "tag_merge",
    "tag_group",
    "tag_group_member",
    "personal_approx",
    "tag_definition_dependency",
];

pub(super) fn has_catalog_revision(conn: &Connection) -> rusqlite::Result<bool> {
    conn.query_row(
        "SELECT count(*)=?1 FROM sqlite_schema WHERE type='trigger' AND name GLOB 'catalog_input_*'",
        [(CATALOG_INPUTS.len() * 3) as i64],
        |row| row.get(0),
    )
}

fn install_catalog_input_revision(conn: &Connection) -> rusqlite::Result<()> {
    if has_catalog_revision(conn)? {
        return Ok(());
    }
    // Negative tokens cannot collide with older persisted vocabulary revisions.
    const TOKEN: &str = "-1 - (random() & 4611686018427387903)";
    conn.execute_batch(&format!(
        "CREATE TABLE IF NOT EXISTS catalog_input_revision(only INTEGER PRIMARY KEY, token INTEGER NOT NULL);
         INSERT OR REPLACE INTO catalog_input_revision VALUES(1,{TOKEN});"
    ))?;
    for table in CATALOG_INPUTS {
        for op in ["INSERT", "DELETE", "UPDATE"] {
            conn.execute_batch(&format!(
                "CREATE TRIGGER IF NOT EXISTS catalog_input_{table}_{op} AFTER {op} ON {table}
                 BEGIN UPDATE catalog_input_revision SET token={TOKEN}; END;"
            ))?;
        }
    }
    Ok(())
}

fn reader(path: &Path, current: bool) -> Result<Connection, Error> {
    let conn = inspect_db(path)?;
    super::filter::register(&conn)?;
    if !current && !has_search_index(&conn)? {
        // Only temp is writable. Keep the file on the other host in its original format.
        conn.execute_batch(&format!(
            "CREATE TEMP VIEW image AS SELECT image.*, {} AS effective_rank FROM main.image;
             CREATE TEMP VIEW effective_tag_mat AS SELECT * FROM main.effective_tag;
             CREATE VIRTUAL TABLE temp.image_fts USING fts5(text, tokenize='trigram case_sensitive 1');
             CREATE TEMP VIEW image_fts_dirty AS SELECT seq FROM main.image;",
            super::rating::rank_from_facts_sql()
        ))?;
    }
    conn.pragma_update(None, "query_only", "ON")?;
    Ok(conn)
}

type Job = Box<dyn FnOnce(&mut Connection) + Send>;

/// 独占写连接的线程。任务按提交顺序执行。
pub(super) struct Writer {
    tx: Option<mpsc::Sender<Job>>,
    thread: Option<JoinHandle<()>>,
}

impl Writer {
    pub(super) fn spawn(mut conn: Connection) -> Writer {
        let (tx, rx) = mpsc::channel::<Job>();
        let thread = std::thread::Builder::new()
            .name("kinshoko-library-writer".into())
            .spawn(move || {
                for job in rx {
                    job(&mut conn);
                }
            })
            .expect("无法启动资料库写线程");
        Writer {
            tx: Some(tx),
            thread: Some(thread),
        }
    }

    /// 在写线程上执行 `f` 并等待结果。
    pub(super) fn run<T: Send + 'static>(
        &self,
        f: impl FnOnce(&mut Connection) -> T + Send + 'static,
    ) -> T {
        let (reply, result) = mpsc::sync_channel(1);
        let job: Job = Box::new(move |conn| {
            let _ = reply.send(f(conn));
        });
        self.tx
            .as_ref()
            .expect("写线程已关闭")
            .send(job)
            .expect("写线程已退出");
        result.recv().expect("写线程在任务中退出")
    }
}

impl Drop for Writer {
    fn drop(&mut self) {
        self.tx.take();
        if let Some(thread) = self.thread.take() {
            let _ = thread.join();
        }
    }
}

/// 只读连接池。读不经过写线程，WAL 下与写入并发。
pub(super) struct Readers {
    pool: Vec<Mutex<Connection>>,
    pub(super) thumbnails: super::media_cache_pack::PackReader,
    pub(super) materialized: Mutex<super::thumbnail::Materialized>,
    pub(super) ratings: Mutex<Option<super::filter::CachedRatings>>,
    pub(super) vocabulary: Mutex<super::tags::VocabularyCache>,
}

impl Readers {
    /// SQLite data_version values can only be compared on the same connection.
    pub(super) fn first(&self) -> MutexGuard<'_, Connection> {
        self.pool[0].lock().unwrap_or_else(|e| e.into_inner())
    }
    pub(super) fn open(path: &Path, size: usize) -> Result<Readers, Error> {
        Self::pool(path, size, false)
    }

    // The writer just installed the projections. Let SQLite load each reader's
    // schema on its first query without probing all four copies at startup.
    pub(super) fn current(path: &Path, size: usize) -> Result<Readers, Error> {
        Self::pool(path, size, true)
    }

    fn pool(path: &Path, size: usize, current: bool) -> Result<Readers, Error> {
        let pool = (0..size.max(1))
            .map(|_| reader(path, current).map(Mutex::new))
            .collect::<Result<_, Error>>()?;
        Ok(Readers {
            pool,
            thumbnails: Default::default(),
            materialized: Mutex::default(),
            vocabulary: Mutex::default(),
            ratings: Mutex::default(),
        })
    }

    pub(super) fn get(&self) -> MutexGuard<'_, Connection> {
        for slot in &self.pool {
            if let Ok(conn) = slot.try_lock() {
                return conn;
            }
        }
        self.pool[0].lock().unwrap_or_else(|e| e.into_inner())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn fresh_baseline_matches_migrated_schema_and_revision_seeds() {
        assert_eq!(migration_list().len() as i64, BASELINE_VERSION);
        let dir = tempfile::tempdir().unwrap();
        let upgraded = open_db(&dir.path().join("old.db")).unwrap();
        upgraded
            .execute_batch("DROP TABLE placeholder_files_pending")
            .unwrap();
        let fresh = create_db(&dir.path().join("fresh.db"), "test").unwrap();
        assert_eq!(
            fresh
                .query_row("PRAGMA synchronous", [], |r| r.get::<_, i64>(0))
                .unwrap(),
            2
        );
        fn rows(db: &Connection, sql: &str) -> Vec<String> {
            db.prepare(sql)
                .unwrap()
                .query_map([], |r| r.get(0))
                .unwrap()
                .collect::<Result<_, _>>()
                .unwrap()
        }
        for sql in [
            "SELECT json_array(type,name,tbl_name,CASE WHEN type<>'table' THEN sql END)
             FROM sqlite_schema ORDER BY type,name",
            "SELECT json_array(s.name,t.cid,t.name,t.type,t.[notnull],t.dflt_value,t.pk,t.hidden)
             FROM sqlite_schema s, pragma_table_xinfo(s.name) t WHERE s.type='table' ORDER BY s.name,t.cid",
            "SELECT json_array(s.name,f.id,f.seq,f.[table],f.[from],f.[to],f.on_update,f.on_delete)
             FROM sqlite_schema s, pragma_foreign_key_list(s.name) f WHERE s.type='table' ORDER BY s.name,f.id,f.seq",
            "SELECT json_array((SELECT user_version FROM pragma_user_version),
                               (SELECT value FROM list_revision),(SELECT value FROM trash_revision),
                               (SELECT value FROM vocabulary_revision),(SELECT count(*) FROM provider_change))",
        ] {
            assert_eq!(rows(&fresh, sql), rows(&upgraded, sql), "{sql}");
        }
        assert!(matches!(
            create_db(&dir.path().join("fresh.db"), "again"),
            Err(Error::NotEmpty(_))
        ));
    }

    #[test]
    fn only_searchable_source_inserts_dirty_the_fts_document() {
        let temp = tempfile::tempdir().unwrap();
        let path = temp.path().join("library.db");
        drop(open_db(&path).unwrap());
        let db = Connection::open(path).unwrap();
        db.execute_batch("INSERT INTO image(id,sha256,size,format,rel_path,width,height,orientation,original_name,imported_at)
            VALUES('i','s',1,'png','a',1,1,1,'a',0);
            DELETE FROM image_fts_dirty;").unwrap();
        for (location, source, url, note, dirty) in [
            ("local", "file", None, None, 0),
            ("url", "file", Some("url"), None, 1),
            ("note", "file", None, Some("note"), 1),
            ("remote", "remote", None, None, 1),
        ] {
            db.execute(
                "INSERT INTO image_source(image_id,source,location,url,note,recorded_at)
                VALUES('i',?1,?2,?3,?4,0)",
                rusqlite::params![source, location, url, note],
            )
            .unwrap();
            assert_eq!(
                db.execute("DELETE FROM image_fts_dirty", []).unwrap(),
                dirty
            );
        }
    }

    /// 图集按来源链接现算（#418）：只改链接、没有别的写入时，列表修订号也要前进。
    #[test]
    fn changing_a_source_link_advances_the_list_revision() {
        let dir = tempfile::tempdir().unwrap();
        let conn = open_db(&dir.path().join("library.db")).unwrap();
        conn.execute_batch(
            "INSERT INTO image (id, sha256, size, format, rel_path, width, height, orientation,
                                original_name, imported_at)
             VALUES ('i', 's', 1, 'png', 'a', 1, 1, 1, 'a_p0.png', 0);
             INSERT INTO image_source (image_id, source, location, recorded_at)
             VALUES ('i', 'eagle', 'x', 0);",
        )
        .unwrap();
        let revision = || -> i64 {
            conn.query_row("SELECT value FROM list_revision", [], |r| r.get(0))
                .unwrap()
        };
        let before = revision();
        conn.execute(
            "UPDATE image_source SET url = 'https://www.pixiv.net/artworks/1'",
            [],
        )
        .unwrap();
        assert_eq!(revision(), before + 1);
        conn.execute("UPDATE image_source SET url = url", [])
            .unwrap();
        assert_eq!(revision(), before + 1);
        conn.execute("DELETE FROM image_source", []).unwrap();
        assert_eq!(revision(), before + 2);
    }
}
