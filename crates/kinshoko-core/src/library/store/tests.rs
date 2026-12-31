use super::*;

fn schema_except(db: &Connection, table: &str) -> Vec<String> {
    db.prepare("SELECT sql FROM sqlite_schema WHERE sql IS NOT NULL AND name <> ?1 ORDER BY name")
        .unwrap()
        .query_map([table], |row| row.get(0))
        .unwrap()
        .collect::<Result<_, _>>()
        .unwrap()
}

#[test]
fn smart_folder_migration_only_adds_the_new_table() {
    let mut db = Connection::open_in_memory().unwrap();
    let mut previous = migration_list();
    previous.truncate(26);
    Migrations::new(previous).to_latest(&mut db).unwrap();
    db.execute_batch(
        "INSERT INTO library VALUES ('library', 'Existing', 1, 1);
         INSERT INTO folder VALUES ('folder', 'Existing folder', NULL, 0, 2);",
    )
    .unwrap();
    let before = schema_except(&db, "smart_folder");
    Migrations::new(migration_list().into_iter().take(27).collect())
        .to_latest(&mut db)
        .unwrap();
    assert_eq!(schema_except(&db, "smart_folder"), before);
    assert_eq!(
        db.query_row("PRAGMA user_version", [], |row| row.get::<_, i64>(0))
            .unwrap(),
        27
    );
    assert_eq!(
        db.query_row("SELECT count(*) FROM smart_folder", [], |row| row
            .get::<_, i64>(0))
            .unwrap(),
        0
    );
    assert_eq!(
        db.query_row("SELECT name FROM folder WHERE id = 'folder'", [], |row| row
            .get::<_, String>(0))
            .unwrap(),
        "Existing folder"
    );
    assert_eq!(
        db.query_row("SELECT name FROM library WHERE id = 'library'", [], |row| {
            row.get::<_, String>(0)
        })
        .unwrap(),
        "Existing"
    );
}

#[test]
fn eagle_smart_folder_migration_preserves_existing_content_and_starts_empty() {
    let mut db = Connection::open_in_memory().unwrap();
    Migrations::new(migration_list().into_iter().take(27).collect())
        .to_latest(&mut db)
        .unwrap();
    db.execute_batch(
        "INSERT INTO library VALUES ('library','Existing',27,1);
         INSERT INTO import_source(id,kind,location,raw_library_json,mapping_version,registered_at)
             VALUES ('source','eagle','sample','{}',1,1);
         INSERT INTO smart_folder(id,name,parent_id,ord,query,created_at)
             VALUES ('saved','Saved',NULL,0,'{\"version\":1,\"conditions\":[],\"exact\":true}',1);",
    )
    .unwrap();
    let before = schema_except(&db, "eagle_smart_folder");
    Migrations::new(migration_list().into_iter().take(28).collect())
        .to_latest(&mut db)
        .unwrap();
    assert_eq!(schema_except(&db, "eagle_smart_folder"), before);
    assert_eq!(
        db.pragma_query_value(None, "user_version", |row| row.get::<_, i64>(0))
            .unwrap(),
        28
    );
    assert_eq!(
        db.query_row("SELECT count(*) FROM eagle_smart_folder", [], |row| row
            .get::<_, i64>(0))
            .unwrap(),
        0
    );
    assert_eq!(
        db.query_row(
            "SELECT name FROM smart_folder WHERE id='saved'",
            [],
            |row| row.get::<_, String>(0)
        )
        .unwrap(),
        "Saved"
    );
}

#[test]
fn location_upgrade_keeps_existing_smart_roots_at_library_level() {
    let mut db = Connection::open_in_memory().unwrap();
    Migrations::new(migration_list().into_iter().take(28).collect())
        .to_latest(&mut db)
        .unwrap();
    db.execute_batch(
        "INSERT INTO smart_folder(id,name,ord,query,created_at)
         VALUES ('saved','Saved',0,'{}',1);",
    )
    .unwrap();
    let before = schema_except(&db, "smart_folder");
    migrations().to_latest(&mut db).unwrap();
    assert_eq!(schema_except(&db, "smart_folder"), before);
    assert!(
        db.query_row(
            "SELECT folder_id IS NULL FROM smart_folder WHERE id='saved'",
            [],
            |r| r.get::<_, bool>(0)
        )
        .unwrap()
    );
}

#[test]
fn smart_folder_migration_keeps_a_table_that_is_already_present() {
    let mut db = Connection::open_in_memory().unwrap();
    migrations().to_latest(&mut db).unwrap();
    db.execute_batch(
        "INSERT INTO smart_folder (id,name,parent_id,ord,query,created_at)
            VALUES ('folder','Saved',NULL,0,'{\"version\":1,\"conditions\":[],\"exact\":true}',1);
         PRAGMA user_version=26;",
    )
    .unwrap();
    migrations().to_latest(&mut db).unwrap();
    let query: String = db
        .query_row(
            "SELECT query FROM smart_folder WHERE id='folder'",
            [],
            |row| row.get(0),
        )
        .unwrap();
    assert_eq!(query, r#"{"version":1,"conditions":[],"exact":true}"#);
}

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
#[test]
fn scope_upgrade_copies_location_exactly_once() {
    for version in 28..=30 {
        let mut db = Connection::open_in_memory().unwrap();
        Migrations::new(migration_list().into_iter().take(version).collect())
            .to_latest(&mut db)
            .unwrap();
        db.execute_batch("INSERT INTO smart_folder(id,name,ord,query,created_at,parent_id) VALUES ('p','P',0,'{}',1,NULL),('c','C',0,' {} ',2,'p');").unwrap();
        if version >= 29 {
            db.execute_batch("UPDATE smart_folder SET folder_id='f',deleted_at=3 WHERE id='p'")
                .unwrap();
        }
        migrations().to_latest(&mut db).unwrap();
        assert!(
            db.query_row(
                "SELECT scope_smart_id='p' AND query=' {} ' FROM smart_folder WHERE id='c'",
                [],
                |r| r.get::<_, bool>(0)
            )
            .unwrap()
        );
        assert_eq!(
            db.query_row(
                "SELECT scope_folder_id FROM smart_folder WHERE id='p'",
                [],
                |r| r.get::<_, Option<String>>(0)
            )
            .unwrap(),
            (version >= 29).then(|| "f".into())
        );
        db.execute_batch("UPDATE smart_folder SET scope_folder_id=NULL; PRAGMA user_version=30")
            .unwrap();
        migrations().to_latest(&mut db).unwrap();
        assert!(
            db.query_row(
                "SELECT scope_folder_id IS NULL FROM smart_folder WHERE id='p'",
                [],
                |r| r.get::<_, bool>(0)
            )
            .unwrap()
        );
    }
}

#[test]
fn partial_or_invalid_scope_upgrade_rolls_back() {
    for bad in [
        "ALTER TABLE smart_folder ADD COLUMN scope_folder_id TEXT",
        "INSERT INTO smart_folder(id,name,ord,query,created_at,parent_id) VALUES ('c','C',0,'{}',1,'c')",
    ] {
        let mut db = Connection::open_in_memory().unwrap();
        Migrations::new(migration_list().into_iter().take(30).collect())
            .to_latest(&mut db)
            .unwrap();
        db.execute_batch(bad).unwrap();
        assert!(migrations().to_latest(&mut db).is_err());
        assert_eq!(
            db.pragma_query_value(None, "user_version", |row| row.get::<_, i64>(0))
                .unwrap(),
            30
        );
        assert!(
            !db.prepare(
                "SELECT 1 FROM pragma_table_info('smart_folder') WHERE name='scope_smart_id'"
            )
            .unwrap()
            .exists([])
            .unwrap()
        );
    }
}

#[test]
fn source_names_survive_empty_and_multi_chunk_reads() {
    use crate::library::tags::{TAG_BATCH, label, load_tags};

    let mut db = Connection::open_in_memory().unwrap();
    migrate(&mut db).unwrap();
    assert!(load_tags(&db, []).unwrap().is_empty());
    let tx = db.transaction().unwrap();
    let ids: Vec<_> = (0..=TAG_BATCH * 2).map(|i| i.to_string()).collect();
    for id in &ids {
        tx.execute("INSERT INTO tag VALUES (?1, 'general', 0)", [id])
            .unwrap();
        crate::library::source_names::insert(&tx, id, &format!("name-{id}"), "en", "eagle")
            .unwrap();
    }
    let rows = load_tags(&tx, ids.iter().cloned().chain([ids[0].clone()])).unwrap();
    assert_eq!(rows.len(), ids.len());
    for id in ids {
        assert_eq!(label(&id, &rows[&id], "en").name, format!("name-{id}"));
    }
}

#[test]
fn safe_mode_keeps_cached_image_reads_isolated_between_lenses() {
    let temp = tempfile::tempdir().unwrap();
    let library = crate::library::Library::create(temp.path(), "test").unwrap();
    library
        .inner
        .write(|tx| {
            tx.execute_batch(
                "INSERT INTO image(id,sha256,size,format,rel_path,width,height,orientation,
                                   original_name,imported_at,rating_manual)
                 VALUES('i','s',1,'png','a',1,1,1,'a',0,'questionable');
                 INSERT INTO image_source(image_id,source,location,recorded_at)
                 VALUES('i','file','secret',0);",
            )?;
            Ok(())
        })
        .unwrap();
    let reference = library.take_reference_lens().unwrap();
    use crate::library::SafeModeScope::{Explicit, Questionable};
    for (on, scope, sealed) in [
        (false, Questionable, false),
        (true, Questionable, true),
        (true, Explicit, false),
        (true, Questionable, true),
    ] {
        library.set_safe_mode_scope(scope).unwrap();
        library.set_safe_mode(on);
        assert_eq!(reference.image("i").unwrap().sealed, sealed);
        if sealed {
            assert!(matches!(
                library.image_sources("i"),
                Err(Error::UnknownImage)
            ));
            assert!(matches!(
                library.display_scaled("i", 1),
                Err(Error::UnknownImage)
            ));
            assert!(matches!(library.image("i"), Err(Error::UnknownImage)));
            assert!(matches!(
                library.image_rating("i"),
                Err(Error::UnknownImage)
            ));
            assert!(matches!(
                library.thumbnail("i", 128),
                Err(Error::UnknownImage)
            ));
            assert!(matches!(
                library.clipboard_pixels("i"),
                Err(Error::UnknownImage)
            ));
            assert!(matches!(
                library.reveal_original("i"),
                Err(Error::UnknownImage)
            ));
        } else {
            assert_eq!(library.image_sources("i").unwrap().len(), 1);
        }
    }
}
