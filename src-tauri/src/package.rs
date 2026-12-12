//! `.ksk` 单文件包在应用壳里的共用系统检查：目标卷的剩余空间与单文件上限。
//! 进度、取消与包内容仍归备份包、分享包各自的命令层。

#[cfg(any(windows, test))]
use kinshoko_core::package::FAT32_MAX_FILE;
use kinshoko_core::package::VolumeLimits;
use std::path::Path;

/// `path` 是准备写出的包文件。卷根由 `GetVolumePathNameW` 求出，挂载在 NTFS 文件夹下的卷
/// 也按它自己的文件系统判断。
pub(crate) fn volume_limits(path: &Path) -> VolumeLimits {
    let dir = path
        .parent()
        .filter(|p| !p.as_os_str().is_empty())
        .unwrap_or_else(|| Path::new("."));
    #[cfg(windows)]
    {
        let file_system = crate::desktop::win32::volume_file_system(dir);
        VolumeLimits {
            free_bytes: crate::desktop::win32::available_disk_bytes(dir),
            max_file_size: fat_max_file_size(file_system.as_deref()),
        }
    }
    #[cfg(not(windows))]
    {
        let _ = dir;
        VolumeLimits::default()
    }
}

/// Windows 报告的 FAT 卷名是 `FAT`（12/16 位）或 `FAT32`；`exFAT` 没有 4 GiB 单文件上限。
#[cfg(any(windows, test))]
fn fat_max_file_size(file_system: Option<&str>) -> Option<u64> {
    let file_system = file_system?;
    (file_system.eq_ignore_ascii_case("FAT") || file_system.eq_ignore_ascii_case("FAT32"))
        .then_some(FAT32_MAX_FILE)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_fat_volumes_have_the_four_gibibyte_file_limit() {
        assert_eq!(fat_max_file_size(Some("FAT32")), Some(FAT32_MAX_FILE));
        assert_eq!(fat_max_file_size(Some("fat32")), Some(FAT32_MAX_FILE));
        assert_eq!(fat_max_file_size(Some("FAT")), Some(FAT32_MAX_FILE));
        assert_eq!(fat_max_file_size(Some("exFAT")), None);
        assert_eq!(fat_max_file_size(Some("NTFS")), None);
        assert_eq!(fat_max_file_size(Some("FAT32X")), None);
        assert_eq!(fat_max_file_size(None), None);
    }
}
