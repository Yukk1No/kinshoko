use rusqlite::{OptionalExtension, params};

use super::{
    ResolveError, SourceError, Store, StoreError, Target,
    pixiv::{Artist, PixivWork, normalize_user_id},
};
use crate::{
    WorkspaceSession,
    library::Error,
    session::{Hold, WorkspaceLensError},
    tag_catalog::CatalogError,
};

pub struct ImageArtistRequest<'a> {
    pub library_id: &'a str,
    pub image_id: &'a str,
    pub expected_work_id: &'a str,
    pub safe_mode: bool,
}

#[derive(PartialEq, Eq)]
enum Evidence {
    Unavailable,
    Local(Artist),
    Lookup,
}

impl Store {
    /// check_owner must bind check_browse_owner to the original request epoch and
    /// expected login. The outer result preserves ask_pixiv's error handling.
    pub fn resolve_image_artist(
        &self,
        session: &WorkspaceSession,
        request: ImageArtistRequest<'_>,
        check_owner: impl Fn() -> Result<(), SourceError>,
        fetch: impl FnOnce(&str) -> Result<Option<PixivWork>, SourceError>,
    ) -> Result<Result<Option<Artist>, ResolveError>, SourceError> {
        let Ok(grant) = session.grant_expecting(request.safe_mode) else {
            return Ok(Ok(None));
        };
        let inspect = || -> Result<_, SourceError> {
            let permit = session.visibility();
            if permit.confirm(&grant).is_err() {
                return Ok(Ok(Evidence::Unavailable));
            }
            let evidence = self.image_evidence(session, &request);
            check_owner()?;
            Ok(evidence)
        };
        let before = match inspect()? {
            Ok(value) => value,
            Err(e) => return Ok(Err(e)),
        };
        // No workspace, visibility or receipt lock survives into the request.
        let artist = match &before {
            Evidence::Local(artist) => artist.clone(),
            Evidence::Lookup => {
                let work = match fetch(request.expected_work_id) {
                    Ok(Some(w))
                        if w.id == request.expected_work_id
                            && !(request.safe_mode && w.explicit) =>
                    {
                        w
                    }
                    Ok(_)
                    | Err(SourceError::Status {
                        status: 401 | 403 | 404,
                    }) => return Ok(Ok(None)),
                    Err(e) => return Err(e),
                };
                work.artist
            }
            Evidence::Unavailable => return Ok(Ok(None)),
        };
        Ok(inspect()?.map(|after| {
            if before == after {
                validated(artist)
            } else {
                None
            }
        }))
    }

    fn image_evidence(
        &self,
        session: &WorkspaceSession,
        r: &ImageArtistRequest<'_>,
    ) -> Result<Evidence, ResolveError> {
        let detail = match session.with_lens(r.safe_mode, Hold::Confirmed, |ws, device, catalog| {
            ws.image_detail(
                device,
                catalog,
                session.safe_mode(),
                r.library_id,
                r.image_id,
            )
        }) {
            Ok(d) => d,
            Err(
                WorkspaceLensError::LensStale(_)
                | WorkspaceLensError::Catalog(
                    CatalogError::Library(Error::UnknownImage | Error::LensChanged)
                    | CatalogError::Projected(_),
                ),
            ) => return Ok(Evidence::Unavailable),
            Err(e) => return Err(ResolveError::Workspace(e)),
        };
        if detail.deleted_at.is_some()
            || detail.pixiv_work_id.as_deref() != Some(r.expected_work_id)
        {
            return Ok(Evidence::Unavailable);
        }
        self.artist_receipt(r, detail.native_pixiv)
            .map_err(ResolveError::Store)
    }

    fn artist_receipt(
        &self,
        r: &ImageArtistRequest<'_>,
        native: bool,
    ) -> Result<Evidence, StoreError> {
        // One work per (library, source, work). EXISTS deliberately ignores page
        // ordinals, including legacy pages whose exact position is unverified.
        let row = self
            .conn()
            .query_row(
                "SELECT w.explicit,s.target,s.name FROM received_work w
 LEFT JOIN subscription s ON s.id=w.subscription_id AND s.source=w.source
 AND w.subscription_id<>'' AND w.outcome='collected'
 AND EXISTS (SELECT 1 FROM received_page p WHERE p.library_id=w.library_id
 AND p.source=w.source AND p.work_id=w.work_id AND p.image_id=?3)
 WHERE w.library_id=?1 AND w.source='pixiv' AND w.work_id=?2",
                params![r.library_id, r.expected_work_id, r.image_id],
                |row| {
                    Ok((
                        row.get::<_, bool>(0)?,
                        row.get::<_, Option<String>>(1)?,
                        row.get::<_, Option<String>>(2)?,
                    ))
                },
            )
            .optional()?;
        let Some((explicit, target, name)) = row else {
            return Ok(Evidence::Lookup);
        };
        if explicit && r.safe_mode {
            return Ok(Evidence::Unavailable);
        }
        if let (true, Some(target), Some(name)) = (native, target, name)
            && let Ok(Target::PixivArtist { user_id }) = serde_json::from_str(&target)
        {
            return Ok(
                validated(Artist { user_id, name }).map_or(Evidence::Lookup, Evidence::Local)
            );
        }
        Ok(Evidence::Lookup)
    }
}

fn validated(mut artist: Artist) -> Option<Artist> {
    artist.user_id = normalize_user_id(&artist.user_id)?;
    if artist.name.trim().is_empty() {
        artist.name.clone_from(&artist.user_id);
    }
    Some(artist)
}

#[cfg(test)]
mod tests;
