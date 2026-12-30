use std::path::{Path, PathBuf};
use std::{fmt, fs, io};

use crate::atomic_file;
use crate::error_projection::{ErrorKind, Failure};

use super::GuideState;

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
}

impl GuideStore {
    pub fn new(directory: impl AsRef<Path>) -> Self {
        Self {
            path: directory.as_ref().join("onboarding.json"),
        }
    }

    /// Read failures never rewrite the file or prevent startup.
    pub fn load(&self) -> GuideLoad {
        match fs::read(&self.path)
            .map_err(GuideError::Io)
            .and_then(|bytes| serde_json::from_slice(&bytes).map_err(GuideError::Json))
        {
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

    /// Concurrent saves publish whole snapshots. The last rename wins.
    pub fn save(&self, state: &GuideState) -> Result<(), GuideError> {
        let bytes = serde_json::to_vec(state).map_err(GuideError::Json)?;
        if let Some(parent) = self.path.parent() {
            fs::create_dir_all(parent).map_err(GuideError::Io)?;
        }
        atomic_file::replace_shared(&self.path, &bytes).map_err(GuideError::Io)
    }
}
