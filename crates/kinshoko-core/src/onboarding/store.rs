use std::path::{Path, PathBuf};
use std::{fmt, fs, io};

use crate::atomic_file;
use crate::error_projection::{ErrorKind, Failure};

use super::{GuideAction, GuideState, GuideView};

#[derive(Debug)]
pub enum GuideError {
    Io(io::Error),
    Json(serde_json::Error),
}

impl fmt::Display for GuideError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Io(error) => error.fmt(f),
            Self::Json(error) => error.fmt(f),
        }
    }
}

impl std::error::Error for GuideError {}

impl From<GuideError> for ErrorKind {
    fn from(error: GuideError) -> Self {
        Self::System {
            detail: error.to_string(),
        }
    }
}

#[derive(Debug)]
pub struct GuideLoad {
    pub state: GuideState,
    pub failure: Option<Failure>,
}

pub struct GuideStore {
    path: PathBuf,
    requested: bool,
}

impl GuideStore {
    pub fn new(directory: impl AsRef<Path>) -> Self {
        Self::for_launch(directory, false)
    }

    pub fn for_launch(directory: impl AsRef<Path>, first_run: bool) -> Self {
        Self {
            requested: first_run,
            path: directory.as_ref().join("onboarding.json"),
        }
    }

    /// Read failures never rewrite the file or prevent startup.
    pub fn load(&self) -> GuideLoad {
        match self.read() {
            Ok(state) => GuideLoad {
                state,
                failure: None,
            },
            Err(error) => GuideLoad {
                state: GuideState::default(),
                failure: Some(Failure::project(error)),
            },
        }
    }

    fn read(&self) -> Result<GuideState, GuideError> {
        let bytes = fs::read(&self.path).map_err(GuideError::Io)?;
        serde_json::from_slice(&bytes).map_err(GuideError::Json)
    }

    fn current(&self) -> Result<GuideState, GuideError> {
        match self.read() {
            Err(GuideError::Io(e)) if e.kind() == io::ErrorKind::NotFound => {
                Ok(GuideState::default())
            }
            other => other,
        }
    }

    pub fn read_view(&self) -> Result<GuideView, GuideError> {
        Ok(self.current()?.view(self.requested))
    }

    pub fn apply(&mut self, action: GuideAction) -> Result<GuideView, GuideError> {
        let state = self.current()?;
        let next = match action {
            GuideAction::Complete { step } => state.complete(step),
            GuideAction::Skip { step } => state.skip(step),
            GuideAction::Close => state.dismiss(),
            GuideAction::Reopen => state.reopen(),
        };
        self.save(&next)?;
        // Completing a task in the background never opts an upgrade into the guide.
        match action {
            GuideAction::Reopen => self.requested = true,
            GuideAction::Close => self.requested = false,
            _ => {}
        }
        Ok(next.view(self.requested))
    }

    /// Concurrent saves publish whole snapshots. The last rename wins.
    pub fn save(&self, state: &GuideState) -> Result<(), GuideError> {
        let bytes = serde_json::to_vec(state).map_err(GuideError::Json)?;
        if let Some(parent) = self.path.parent() {
            fs::create_dir_all(parent).map_err(GuideError::Io)?;
        }
        atomic_file::replace_shared(&self.path, &bytes).map_err(GuideError::Io)
    }
}
