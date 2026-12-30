//! Default workspace over registered, detached read-only content providers.
//! Each source executes the complete Library query; only afterwards are byte identities joined.
mod import_preview;
pub(crate) use import_preview::ImportPreviewAuthorization;
pub use import_preview::{
    ImportPreviewContent, ImportPreviewSession, PreparedImportPreview, ResolvedImportPreview,
};
mod source;
pub use source::{WorkspaceSourceBatch, WorkspaceSourceTarget, group_sources};
mod browse;
use crate::search::fast_hash::FastMap;
pub use browse::PendingPage;
use browse::{BrowseCache, ColorPlaces};
pub(crate) use browse::{ColorPool, color_query};
mod gate;
mod image_read;
pub use gate::ImageGate;
pub mod selection;
mod selection_frame;
mod selection_overview;
pub use selection_overview::{FolderTally, RatingTally, SelectionOverview, SelectionTag, TagTally};
mod snapshot;
mod types;
mod wall_index;
pub use types::*;
mod catalog_views;
mod directories;
mod image_access;
pub(crate) use image_access::VisibleOriginal;
mod search_index;
mod smart_folders;
mod vocabulary;
use vocabulary::*;

use crate::approx::BuiltinApproxTable;
use crate::library::provider::ProviderImage;
use crate::library::{
    BrowseScope, Error, TagAlias, TagLabel, Vocabulary, VocabularyTag, display_label,
};
use crate::search::{Candidate, Condition, ConditionTree, Search, SearchInput, Term};
use crate::tag_catalog::{CatalogError, CatalogInspection, TagCatalog, TagCatalogWorkspace};
use crate::{DeviceLibraries, LibraryRegistration};
use rusqlite::{Connection, params};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, BTreeSet};
use std::path::Path;
use ts_rs::TS;

#[derive(Clone)]
struct Provider {
    registration: LibraryRegistration,
    inventory_digest: String,
    images: snapshot::Images,
    /// Unprojected provider definitions; names are resolved by the shared catalog projection.
    vocabulary: Option<std::sync::Arc<Vocabulary>>,
    list: i64,
    revision: i64,
    /// Rated sources per original, for the cross-library veto (`snapshot::Veto`).
    veto: snapshot::Veto,
    /// Identifies the reader even without a change log. Empty for offline facts.
    reader: std::sync::Weak<crate::Library>,
    /// How a later delta continues this online inventory; `None` offline or without a log.
    live: Option<Live>,
}
impl Provider {
    /// Reopened copies can share revisions. A weak reference reserves the address
    /// without keeping the database open.
    fn same_reader(&self, library: &std::sync::Arc<crate::Library>) -> bool {
        std::ptr::eq(self.reader.as_ptr(), std::sync::Arc::as_ptr(library))
    }
}
/// The change log position and stored groups for a delta on the same reader (#147 S7-a).
#[derive(Clone)]
struct Live {
    cursor: crate::library::provider::ChangeCursor,
    chunks: wall_index::Chunks,
}
/// When a snapshot was committed: its workspace store and that store's commit counter, taken
/// inside the IMMEDIATE transaction that serializes every publisher (#147 S7-a).
#[derive(Debug, Clone, PartialEq, Eq)]
struct Generation {
    store: String,
    seq: i64,
}
impl Generation {
    /// Whether `self` was committed after `other` in the same store. Snapshots of different
    /// stores are not ordered; the newest publication wins as before.
    fn supersedes(&self, other: &Generation) -> bool {
        self.store == other.store && self.seq > other.seq
    }
}
struct Snapshot {
    generation: Generation,
    observed_revision: String,
    wall_proof: String,
    order: std::sync::Arc<snapshot::WallOrder>,
    personal_approx: Vec<crate::approx::PersonalApprox>,
    providers: Vec<std::sync::Arc<Provider>>,
    catalog: std::sync::Arc<CatalogInspection>,
    // Derived read model. The persisted IDs remain available to saved conditions.
    projected: std::sync::Arc<CatalogInspection>,
    safe_projected: std::sync::OnceLock<std::sync::Arc<CatalogInspection>>,
    local_ids: [std::sync::OnceLock<vocabulary::LocalIds>; 2],
    status: WorkspaceStatus,
    /// 快照所用的安全模式范围（#223）：`adult` 按它算出，快照的修订号也随它变。
    scope: crate::library::SafeModeScope,
    /// 有效分级在安全模式范围内的图（原图字节的 SHA-256）：安全模式开启时被封印。
    adult: snapshot::Seals,
    safe_vocabulary: std::sync::OnceLock<Vocabulary>,
    full_vocabulary: std::sync::OnceLock<Vocabulary>,
    safe_management_vocabulary: std::sync::OnceLock<Vocabulary>,
    full_management_vocabulary: std::sync::OnceLock<Vocabulary>,
    safe_search: std::sync::Mutex<Option<search_index::CachedSearch>>,
    full_search: std::sync::Mutex<Option<search_index::CachedSearch>>,
    safe_resolve_search: std::sync::Mutex<Option<search_index::CachedSearch>>,
    full_resolve_search: std::sync::Mutex<Option<search_index::CachedSearch>>,
    /// 按原图字节 SHA-256 索引全部来源：`(providers 下标, provider.images 下标)`，按需构建并缓存。
    by_sha256: std::sync::OnceLock<snapshot::Sources>,
}
impl Snapshot {
    fn addressed_provider(&self, library_id: &str) -> Result<&Provider, CatalogError> {
        let provider = self
            .providers
            .iter()
            .find(|p| p.registration.library.id == library_id)
            .ok_or_else(|| {
                use crate::error_projection::{ErrorKind, Failure};
                // 不上界面：保留查找范围错误的运行日志原文。
                CatalogError::Projected(Box::new(Failure::new(
                    ErrorKind::UnknownLibrary,
                    "本设备没有登记这个资料库；当前查找范围保持原值",
                )))
            })?;
        if let Some(reason) = &provider.registration.unavailable {
            return Err(CatalogError::Projected(Box::new(reason.clone())));
        }
        Ok(provider)
    }

    /// Resolve the original bytes only within the addressed, available provider.
    /// The normal first page already knows its source coordinates from the browse result.
    fn identity(&self, library_id: &str, image_id: &str) -> Option<&String> {
        let provider = self.providers.iter().find(|p| {
            p.registration.library.id == library_id && p.registration.unavailable.is_none()
        })?;
        Some(&provider.images.by_id(image_id)?.sha256)
    }

    fn status(&self, safe: bool) -> WorkspaceStatus {
        WorkspaceStatus {
            revision: digest(format!("{}:{safe}", self.status.revision).as_bytes()),
            libraries: self.status.libraries.clone(),
        }
    }

    pub(super) fn by_sha256(&self) -> &snapshot::Sources {
        self.by_sha256
            .get_or_init(|| snapshot::Sources::new(&self.providers))
    }
}
/// Durable known-source facts retain an Adult veto across a disconnected provider.
/// Refreshing that provider replaces its facts; explicitly removing its registration forgets them.
/// Cached unavailable tag definitions are never used for browsing or search.
pub struct Workspace {
    conn: Connection,
    offline_version: Option<i64>,
    cache: Option<std::sync::Arc<Snapshot>>,
    browse_cache: BrowseCache,
    colors: ColorPlaces,
    smart_folders: smart_folders::SmartFolderState,
    selections: selection::SelectionStore,
    gate: std::sync::Arc<ImageGate>,
    search_builds: usize,
    /// Libraries whose stored fact groups this workspace has rehashed or written since it
    /// opened; the first live read of any other library rehashes them before trusting them.
    verified_facts: BTreeSet<String>,
    snapshot_patches: usize,
    collection_fact_batches: usize,
}
impl Workspace {
    pub fn open(dir: &Path) -> Result<Self, CatalogError> {
        Self::open_with_gate(dir, Default::default())
    }
    /// 与 [`Self::open`] 相同，快照发布到调用方握着的 `gate`（应用壳的缩略图请求不拿工作区的锁）。
    pub fn open_with_gate(
        dir: &Path,
        gate: std::sync::Arc<ImageGate>,
    ) -> Result<Self, CatalogError> {
        std::fs::create_dir_all(dir)?;
        let conn = crate::sqlite::open(dir.join("workspace.sqlite"))?;
        conn.execute_batch("CREATE TABLE IF NOT EXISTS provider_facts(library_id TEXT PRIMARY KEY, images TEXT NOT NULL);")?;
        conn.execute_batch(
            "CREATE TABLE IF NOT EXISTS snapshot_generation(
                 only INTEGER PRIMARY KEY CHECK (only = 1), store TEXT NOT NULL, seq INTEGER NOT NULL
             );",
        )?;
        wall_index::open(&conn)?;
        Ok(Self {
            conn,
            offline_version: None,
            cache: None,
            browse_cache: BrowseCache::default(),
            colors: ColorPlaces::default(),
            smart_folders: smart_folders::SmartFolderState::default(),
            selections: Default::default(),
            gate,
            search_builds: 0,
            verified_facts: BTreeSet::new(),
            snapshot_patches: 0,
            collection_fact_batches: 0,
        })
    }
    #[doc(hidden)]
    pub fn search_builds(&self) -> usize {
        self.search_builds
    }
    /// How many live inventories were patched from a library's change log instead of read in full.
    #[doc(hidden)]
    pub fn snapshot_patches(&self) -> usize {
        self.snapshot_patches
    }
    /// 放掉长期只读打开的提供方（[`ImageGate::clear`]）。Windows 上握着句柄时资料库文件夹改不了名、
    /// 删不掉；应用壳在切换、登记变化时经它握着的放行清掉，这里给只持有工作区的调用方用。
    pub fn release_readers(&self) {
        self.gate.clear();
    }
}
fn digest(bytes: &[u8]) -> String {
    Sha256::digest(bytes)[..16]
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}
