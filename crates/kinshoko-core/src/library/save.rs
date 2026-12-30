//! Fixed save destination, separate from the workspace browse scope.
use super::{Error, ImportOptions, ImportSource, ImportTask, Library};
use serde::{Deserialize, Serialize};
use ts_rs::TS;

/// Explicit library and folder for saving. No folder means the library's unassigned area.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct SaveDestination {
    pub library_id: String,
    pub folder_id: Option<String>,
}

impl Library {
    pub(crate) fn revoke_save_destination(&self) {
        self.inner
            .write_revoked
            .store(true, super::Ordering::SeqCst);
    }

    /// A fixed destination view reuses this provider's inner handle; it never reopens or activates it.
    pub fn for_destination(&self, destination: &SaveDestination) -> Result<Library, Error> {
        self.validate_destination(destination)?;
        Ok(Library {
            inner: self.inner.clone(),
            save_destination: Some(destination.clone()),
        })
    }

    pub fn import_to(
        &self,
        source: ImportSource,
        options: ImportOptions,
        destination: &SaveDestination,
    ) -> Result<ImportTask, Error> {
        super::import::start_validated(
            self.inner.clone(),
            source,
            options,
            destination.clone(),
            Default::default(),
        )
    }

    pub(crate) fn import_owned(
        &self,
        palettes: Option<super::PaletteSender>,
        source: ImportSource,
        options: ImportOptions,
        destination: &SaveDestination,
    ) -> Result<ImportTask, Error> {
        super::import::start_validated(
            self.inner.clone(),
            source,
            options,
            destination.clone(),
            super::import::ImportExtras {
                track: destination.folder_id.is_some(),
                palettes,
                ..Default::default()
            },
        )
    }

    /// 截图收藏（#149）：导入到 `destination`，在同一提交事务里登记 `placement` 的每项放置。
    pub fn import_placed(
        &self,
        source: ImportSource,
        destination: &SaveDestination,
        placement: super::CollectPlacement,
    ) -> Result<ImportTask, Error> {
        super::import::start_placed(self.inner.clone(), source, destination.clone(), placement)
    }

    pub fn validate_destination(&self, destination: &SaveDestination) -> Result<(), Error> {
        validate(&self.inner, destination)
    }
}

pub(super) fn validate(inner: &super::Inner, destination: &SaveDestination) -> Result<(), Error> {
    validate_library(inner, destination)?;
    validate_folder(&inner.readers.get(), destination)
}

/// [`validate`] without the folder: for a writer that checks the folder inside its own
/// transaction, so a deletion committed in between cannot slip past.
pub(super) fn validate_library(
    inner: &super::Inner,
    destination: &SaveDestination,
) -> Result<(), Error> {
    validate_held(inner, destination)?;
    if Library::inspect(&inner.root)?.id != destination.library_id {
        return Err(Error::SourceChanged);
    }
    Ok(())
}

/// [`validate`] without reopening the database at the library's path to confirm its identity.
/// For preparing an import item, which only writes a private staging file: publication and
/// the commit run the full [`validate`] first, and a staged file they reject is removed.
pub(super) fn validate_prepared(
    inner: &super::Inner,
    destination: &SaveDestination,
) -> Result<(), Error> {
    validate_held(inner, destination)?;
    validate_folder(&inner.readers.get(), destination)
}

fn validate_held(inner: &super::Inner, destination: &SaveDestination) -> Result<(), Error> {
    validate_authority(&inner.write_revoked)?;
    if inner.detached {
        return Err(Error::ReadOnlyProvider);
    }
    if destination.library_id != inner.info.id {
        return Err(Error::SourceChanged);
    }
    Ok(())
}

pub(super) fn validate_folder(
    conn: &rusqlite::Connection,
    destination: &SaveDestination,
) -> Result<(), Error> {
    if let Some(folder) = &destination.folder_id {
        super::folders::ensure_folder(conn, folder)?;
    }
    Ok(())
}

pub(super) fn assign(
    conn: &rusqlite::Connection,
    destination: &SaveDestination,
    image_id: &str,
) -> Result<(), Error> {
    if let Some(folder) = &destination.folder_id {
        conn.execute("INSERT OR IGNORE INTO folder_member (folder_id, image_id, added_at) SELECT ?1, id, ?3 FROM image WHERE id=?2 AND deleted_at IS NULL", rusqlite::params![folder, image_id, super::now_ms()])?;
        conn.execute("INSERT INTO folder_decision (folder_id, image_id, member) SELECT ?1, id, 1 FROM image WHERE id=?2 AND deleted_at IS NULL ON CONFLICT(folder_id,image_id) DO UPDATE SET member=1", rusqlite::params![folder, image_id])?;
    }
    Ok(())
}

pub(super) fn validate_authority(revoked: &std::sync::atomic::AtomicBool) -> Result<(), Error> {
    if revoked.load(super::Ordering::SeqCst) {
        return Err(Error::DestinationRevoked);
    }
    Ok(())
}
