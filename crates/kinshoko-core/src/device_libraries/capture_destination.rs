//! 主窗口截图收藏固定一次目标（#149，ADR-0016）：显式目标只核对，直存按记忆与登记顺序兜底。

use std::sync::Arc;

use super::{DeviceLibraries, DeviceLibraryError};
use crate::Library;
use crate::library::{Error as LibraryError, SaveDestination};

/// 这次收藏实际写进哪里，以及怎样选出来的。
#[derive(Clone)]
pub struct FixedCaptureDestination {
    pub destination: SaveDestination,
    /// 按身份核对过的可写句柄；收藏到结束都用它，中途不再换库。
    pub library: Arc<Library>,
    pub basis: CaptureDestinationBasis,
}

impl std::fmt::Debug for FixedCaptureDestination {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("FixedCaptureDestination")
            .field("destination", &self.destination)
            .field("basis", &self.basis)
            .finish_non_exhaustive()
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CaptureDestinationBasis {
    /// 画师在对话框里亲手选的；成功后记进截图收藏的记忆。
    Explicit,
    /// 直存用了截图收藏的记忆（文件夹已删时为那个库的未归类）。
    Remembered,
    /// 直存没有可用的记忆：登记最早的可用图库的未归类。
    Earliest,
}

impl DeviceLibraries {
    /// 截图收藏的目标。`explicit` 给出时只核对它，失效时报它自己的错误，不改存别处；
    /// 缺省时先用截图收藏的记忆，再按登记顺序找第一个能写的图库的未归类（不看侧栏顺序或上次打开）。
    /// 一个都不能写时为 [`DeviceLibraryError::NoAvailableSaveDestination`]。
    pub fn capture_destination(
        &mut self,
        explicit: Option<&SaveDestination>,
    ) -> Result<FixedCaptureDestination, DeviceLibraryError> {
        if let Some(destination) = explicit {
            let library = self.fixed(destination)?;
            return Ok(FixedCaptureDestination {
                destination: destination.clone(),
                library,
                basis: CaptureDestinationBasis::Explicit,
            });
        }
        if let Some(remembered) = self.device.save_memory().capture_destination.clone()
            && let Some(fixed) = self.remembered(remembered)
        {
            return Ok(fixed);
        }
        let registered: Vec<String> = self.libraries().iter().map(|l| l.id.clone()).collect();
        for library_id in registered {
            let destination = SaveDestination {
                library_id,
                folder_id: None,
            };
            if let Ok(library) = self.fixed(&destination) {
                return Ok(FixedCaptureDestination {
                    destination,
                    library,
                    basis: CaptureDestinationBasis::Earliest,
                });
            }
        }
        Err(DeviceLibraryError::NoAvailableSaveDestination)
    }

    /// 记住的位置此刻能不能直存：文件夹明确已删时落到那个库的未归类，库不可写时交给兜底。
    fn remembered(&mut self, remembered: SaveDestination) -> Option<FixedCaptureDestination> {
        let basis = CaptureDestinationBasis::Remembered;
        match self.fixed(&remembered) {
            Ok(library) => Some(FixedCaptureDestination {
                destination: remembered,
                library,
                basis,
            }),
            Err(DeviceLibraryError::Library(LibraryError::UnknownFolder)) => {
                let destination = SaveDestination {
                    library_id: remembered.library_id,
                    folder_id: None,
                };
                let library = self.fixed(&destination).ok()?;
                Some(FixedCaptureDestination {
                    destination,
                    library,
                    basis,
                })
            }
            Err(_) => None,
        }
    }

    fn fixed(&mut self, destination: &SaveDestination) -> Result<Arc<Library>, DeviceLibraryError> {
        let library = self.write(&destination.library_id)?;
        library
            .validate_destination(destination)
            .map_err(DeviceLibraryError::Library)?;
        Ok(library)
    }
}
