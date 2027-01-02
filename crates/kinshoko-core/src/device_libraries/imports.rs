//! 导入任务的归属与查询。

use super::*;
use crate::error_projection::ErrorKind;
use crate::tag_catalog::CatalogError;

/// Why the library definitions were not published after an import's content was handled.
#[derive(Debug)]
pub enum DefinitionPublicationError {
    /// The destination no longer validated, so the processed content kept its old definitions.
    Processed(crate::library::Error),
    /// The content was saved, but the unified tag catalog could not publish its definitions.
    Saved(CatalogError),
    /// The import started, but the thread that publishes its definitions did not.
    NotStarted(std::io::Error),
}

// 不上界面：交给界面时投影成错误代码（ErrorKind），Display 只进日志
impl fmt::Display for DefinitionPublicationError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Processed(e) => write!(
                f,
                "内容处理结果已保留，资料库标签定义未更新：{e}。可在统一标签目录重试保存定义。"
            ),
            Self::Saved(e) => write!(
                f,
                "内容已保存，资料库标签定义未更新：{e}。可在统一标签目录重试保存定义。"
            ),
            Self::NotStarted(e) => write!(
                f,
                "导入任务已启动，标签定义发布未启动：{e}。内容处理完毕后，可在统一标签目录重试保存定义。"
            ),
        }
    }
}

impl std::error::Error for DefinitionPublicationError {}

// Projected here, where the receipt is assembled (#836 decision 4), so the import phases keep
// one owner of the receipt's wire shape.
impl From<DefinitionPublicationError> for ErrorKind {
    fn from(error: DefinitionPublicationError) -> Self {
        match error {
            DefinitionPublicationError::Processed(e) => Self::ProcessedDefinitionsNotSaved {
                cause: Box::new(e.into()),
            },
            DefinitionPublicationError::Saved(e) => Self::SavedDefinitionsNotSaved {
                cause: Box::new(e.into()),
            },
            DefinitionPublicationError::NotStarted(e) => Self::ImportPublicationNotStarted {
                cause: Box::new(Self::System {
                    detail: e.to_string(),
                }),
            },
        }
    }
}

/// A receipt warning: exports only the shared error data and keeps the log text for `Display`.
/// Projected once when the outcome is recorded, because the typed causes cannot be cloned.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(transparent)]
pub struct PublicationWarning {
    pub kind: ErrorKind,
    #[serde(skip)]
    text: String,
}

impl From<DefinitionPublicationError> for PublicationWarning {
    fn from(error: DefinitionPublicationError) -> Self {
        let text = error.to_string();
        Self {
            kind: error.into(),
            text,
        }
    }
}

impl fmt::Display for PublicationWarning {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.text)
    }
}

pub(super) struct OwnedImport {
    task_id: String,
    destination: SaveDestination,
    library_name: String,
    folder_name: Option<String>,
    // Taken only to move the task or report into the next phase.
    phase: Option<ImportPhase>,
    undo_writer: Option<std::sync::Weak<Library>>,
}

enum ImportPhase {
    Processing {
        task: ImportTask,
        // Retain the writer while the task can still write content.
        _library: Arc<Library>,
        publication: Publication,
    },
    Publishing(ProcessedContent),
    Complete {
        content: ProcessedContent,
        warning: Option<PublicationWarning>,
    },
}

enum Publication {
    Pending,
    // Either publication was unnecessary or its outcome arrived before content finished.
    Resolved(Option<PublicationWarning>),
}

struct ProcessedContent {
    progress: ImportProgress,
    report: ImportReport,
}

enum PublicationUpdate {
    Ignored,
    Recorded,
    Finished,
}

impl OwnedImport {
    fn phase(&self) -> &ImportPhase {
        self.phase.as_ref().expect("import phase")
    }

    pub(super) fn belongs_to(&self, library_id: &str) -> bool {
        self.destination.library_id == library_id
    }

    fn check_owner(&self, library_id: &str) -> Result<(), DeviceLibraryError> {
        if self.belongs_to(library_id) {
            Ok(())
        } else {
            Err(DeviceLibraryError::StaleLibrary)
        }
    }

    pub(super) fn settle(&mut self, wait: bool) {
        let Some(ImportPhase::Processing {
            task,
            _library,
            publication,
        }) = self.phase.take_if(|phase| {
            matches!(phase, ImportPhase::Processing { task, .. } if wait || task.is_finished())
        }) else {
            return;
        };
        let content = ProcessedContent {
            progress: task.progress(),
            report: task.wait(),
        };
        self.phase = Some(match publication {
            Publication::Pending => ImportPhase::Publishing(content),
            Publication::Resolved(warning) => ImportPhase::Complete { content, warning },
        });
    }

    pub(super) fn cancel(&self) {
        if let ImportPhase::Processing { task, .. } = self.phase() {
            task.cancel();
        }
    }

    pub(super) fn finishing_library_name(&self, library_id: &str) -> Option<&str> {
        (self.belongs_to(library_id) && matches!(self.phase(), ImportPhase::Publishing(_)))
            .then_some(&self.library_name)
    }

    pub(super) fn check_dismissible(&mut self) -> Result<(), DeviceLibraryError> {
        self.settle(false);
        match self.phase() {
            ImportPhase::Complete { .. } => Ok(()),
            _ => Err(DeviceLibraryError::StaleLibrary),
        }
    }

    fn complete_publication(&mut self, warning: Option<PublicationWarning>) -> PublicationUpdate {
        self.settle(false);
        let mut phase = self.phase.take().expect("import phase");
        let update = match phase {
            ImportPhase::Processing {
                ref mut publication,
                ..
            } if matches!(publication, Publication::Pending) => {
                *publication = Publication::Resolved(warning);
                PublicationUpdate::Recorded
            }
            ImportPhase::Publishing(content) => {
                phase = ImportPhase::Complete { content, warning };
                PublicationUpdate::Finished
            }
            _ => PublicationUpdate::Ignored,
        };
        self.phase = Some(phase);
        update
    }

    fn snapshot(&self) -> ImportTaskSnapshot {
        let (progress, report, finishing, warning) = match self.phase() {
            ImportPhase::Processing {
                task, publication, ..
            } => {
                // The wire flag means publication is pending, including during processing.
                let (finishing, warning) = match publication {
                    Publication::Pending => (true, None),
                    Publication::Resolved(warning) => (false, warning.as_ref()),
                };
                (task.progress(), None, finishing, warning)
            }
            ImportPhase::Publishing(content) => {
                (content.progress, Some(&content.report), true, None)
            }
            ImportPhase::Complete { content, warning } => (
                content.progress,
                Some(&content.report),
                false,
                warning.as_ref(),
            ),
        };
        ImportTaskSnapshot {
            task_id: self.task_id.clone(),
            destination: self.destination.clone(),
            library_name: self.library_name.clone(),
            folder_name: self.folder_name.clone(),
            progress,
            report: report.cloned(),
            finishing,
            warnings: warning.cloned().into_iter().collect(),
        }
    }
}

impl DeviceLibraries {
    pub fn start_import(
        &mut self,
        library_id: &str,
        source: ImportSource,
    ) -> Result<String, DeviceLibraryError> {
        self.start_import_with_options(library_id, source, ImportOptions::default())
    }

    /// 为这个任务固定导入选择；保持既有 start_import 的默认入口。
    pub fn start_import_with_options(
        &mut self,
        library_id: &str,
        source: ImportSource,
        options: ImportOptions,
    ) -> Result<String, DeviceLibraryError> {
        self.start_import_to(
            SaveDestination {
                library_id: library_id.into(),
                folder_id: None,
            },
            source,
            options,
        )
    }

    /// A task captures one destination and retains that provider until it settles.
    pub fn start_import_to(
        &mut self,
        destination: SaveDestination,
        source: ImportSource,
        options: ImportOptions,
    ) -> Result<String, DeviceLibraryError> {
        self.start_owned_import(
            destination,
            source,
            Vec::new(),
            options,
            Publication::Resolved(None),
            None,
        )
    }

    /// Start a task whose adapter will report the outcome of publishing its library definitions.
    pub fn start_import_to_with_publication(
        &mut self,
        destination: SaveDestination,
        source: ImportSource,
        options: ImportOptions,
    ) -> Result<String, DeviceLibraryError> {
        self.start_publishing_import(destination, source, Vec::new(), options, None)
    }

    pub(crate) fn start_publishing_import(
        &mut self,
        destination: SaveDestination,
        source: ImportSource,
        folders: Vec<crate::library::ImportFolder>,
        options: ImportOptions,
        palettes: Option<crate::library::PaletteSender>,
    ) -> Result<String, DeviceLibraryError> {
        self.start_owned_import(
            destination,
            source,
            folders,
            options,
            Publication::Pending,
            palettes,
        )
    }

    fn start_owned_import(
        &mut self,
        destination: SaveDestination,
        source: ImportSource,
        folders: Vec<crate::library::ImportFolder>,
        options: ImportOptions,
        publication: Publication,
        palettes: Option<crate::library::PaletteSender>,
    ) -> Result<String, DeviceLibraryError> {
        let library = self.write(&destination.library_id)?;
        library
            .validate_destination(&destination)
            .map_err(DeviceLibraryError::Library)?;
        fn folder_path(
            nodes: &[crate::library::FolderNode],
            id: &str,
            prefix: &str,
        ) -> Option<String> {
            for node in nodes {
                let path = if prefix.is_empty() {
                    node.name.clone()
                } else {
                    format!("{prefix} / {}", node.name)
                };
                if node.id == id {
                    return Some(path);
                }
                if let Some(found) = folder_path(&node.children, id, &path) {
                    return Some(found);
                }
            }
            None
        }
        let folder_name = match &destination.folder_id {
            None => None,
            Some(id) => Some(
                folder_path(
                    &library
                        .sidebar()
                        .map_err(DeviceLibraryError::Library)?
                        .folders,
                    id,
                    "",
                )
                .ok_or(DeviceLibraryError::Library(
                    crate::library::Error::UnknownFolder,
                ))?,
            ),
        };
        self.writers
            .insert(destination.library_id.clone(), library.clone());
        let undo_writer = destination
            .folder_id
            .as_ref()
            .map(|_| Arc::downgrade(&library));
        let task = library
            .import_owned(palettes, folders, source, options, &destination)
            .map_err(DeviceLibraryError::Library)?;
        let id = task.id().to_owned();
        self.tasks.insert(
            id.clone(),
            OwnedImport {
                task_id: id.clone(),
                undo_writer,
                destination,
                library_name: library.info().name.clone(),
                folder_name,
                phase: Some(ImportPhase::Processing {
                    task,
                    _library: library,
                    publication,
                }),
            },
        );
        Ok(id)
    }

    /// Consume a completed receipt once. Only the original registered writer
    /// has the transaction-local evidence needed to reverse its contributions.
    pub(crate) fn undo_import_batch(
        &mut self,
        library_id: &str,
        task_id: &str,
        groups: &dyn crate::reference_groups::ReferenceGroupUsage,
        visible: impl Fn(&str) -> bool + Send + 'static,
    ) -> Result<crate::library::ImportUndoResult, DeviceLibraryError> {
        let task = self
            .tasks
            .get_mut(task_id)
            .ok_or(DeviceLibraryError::StaleLibrary)?;
        task.check_owner(library_id)?;
        task.settle(false);
        let ImportPhase::Complete { content, .. } = task.phase() else {
            return Err(DeviceLibraryError::StaleLibrary);
        };
        let writer = task
            .undo_writer
            .as_ref()
            .and_then(std::sync::Weak::upgrade)
            .ok_or(DeviceLibraryError::StaleLibrary)?;
        let ids: Vec<_> = content
            .report
            .items
            .iter()
            .filter_map(|item| item.outcome.image_id().map(str::to_owned))
            .collect();
        let destination = task.destination.clone();
        if !Arc::ptr_eq(&writer, &self.write(library_id)?) {
            return Err(DeviceLibraryError::StaleLibrary);
        }
        let used = groups
            .groups_using(library_id, &ids)
            .map_err(|e| DeviceLibraryError::Library(crate::library::Error::reference_groups(e)))?
            .into_iter()
            .flat_map(|g| g.image_ids)
            .collect();
        writer
            .undo_import(&destination, task_id.to_owned(), used, visible)
            .map_err(DeviceLibraryError::Library)
    }

    pub fn cancel_import(&self, library_id: &str, task_id: &str) -> Result<(), DeviceLibraryError> {
        if let Some(task) = self.tasks.get(task_id) {
            task.check_owner(library_id)?;
            task.cancel();
        }
        Ok(())
    }

    /// Includes completed real receipts until the user dismisses them. Polling never
    /// waits for a running task or changes the active provider.
    pub fn import_tasks(&mut self) -> Vec<ImportTaskSnapshot> {
        let mut snapshots: Vec<_> = self
            .tasks
            .values_mut()
            .map(|task| {
                task.settle(false);
                task.snapshot()
            })
            .collect();
        snapshots.sort_by(|a, b| a.task_id.cmp(&b.task_id));
        snapshots
    }

    pub fn import_task(&mut self, task_id: &str) -> Option<ImportTaskSnapshot> {
        let task = self.tasks.get_mut(task_id)?;
        task.settle(false);
        Some(task.snapshot())
    }

    pub fn dismiss_import(
        &mut self,
        library_id: &str,
        task_id: &str,
    ) -> Result<(), DeviceLibraryError> {
        if let Some(task) = self.tasks.get_mut(task_id) {
            task.check_owner(library_id)?;
            task.check_dismissible()?;
            if let Some(writer) = task.undo_writer.as_ref().and_then(std::sync::Weak::upgrade) {
                writer
                    .forget_import(task_id.to_owned())
                    .map_err(DeviceLibraryError::Library)?;
            }
        }
        if self
            .import_preview
            .as_ref()
            .is_some_and(|preview| preview.task_id == task_id)
        {
            self.close_import_preview(None);
        }
        self.tasks.remove(task_id);
        Ok(())
    }

    /// Record the first publication outcome on the original receipt. Returns whether it was new.
    pub fn complete_import_publication(
        &mut self,
        library_id: &str,
        task_id: &str,
        failure: Option<DefinitionPublicationError>,
    ) -> Result<bool, DeviceLibraryError> {
        let task = self
            .tasks
            .get_mut(task_id)
            .ok_or(DeviceLibraryError::StaleLibrary)?;
        task.check_owner(library_id)?;
        match task.complete_publication(failure.map(PublicationWarning::from)) {
            PublicationUpdate::Ignored => Ok(false),
            PublicationUpdate::Recorded => Ok(true),
            PublicationUpdate::Finished => {
                self.finished.advance();
                Ok(true)
            }
        }
    }
}
