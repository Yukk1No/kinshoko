//! 参考组包损坏的原因换成错误代码（#876），代码与参数和迁移前相同。

use crate::error_projection::ErrorKind;
use crate::reference_groups::PackageDamage;

impl From<PackageDamage> for ErrorKind {
    fn from(damage: PackageDamage) -> Self {
        use PackageDamage as D;
        match damage {
            D::ImageMissing { file } => ErrorKind::PackageImageMissing { file },
            D::ImageMismatch { file } => ErrorKind::PackageImageMismatch { file },
            D::OriginalMismatch { path } => ErrorKind::PackageOriginalMismatch {
                path: super::path(&path),
            },
            D::WrongFormatVersion => ErrorKind::WrongFormatVersion,
            D::NoDefinitions => ErrorKind::PackageNoDefinitions,
            D::NoLocalMappings => ErrorKind::PackageNoLocalMappings,
            D::InvalidDefinition(problem) => problem.into(),
            D::DefinitionNamespace => ErrorKind::PackageDefinitionNamespace,
            D::ConflictingDefinitions => ErrorKind::PackageConflictingDefinitions,
            D::CaptureFileInvalid { file } => ErrorKind::CaptureFileInvalid { file },
            D::CaptureDuplicate { file } => ErrorKind::PackageCaptureDuplicate { file },
            D::MemberNoImage { member } => ErrorKind::PackageMemberNoImage { member },
            D::CaptureMissing { file } => ErrorKind::PackageCaptureMissing { file },
            D::CaptureMismatch { file } => ErrorKind::PackageCaptureMismatch { file },
            // 与其他底层库错误一样，按系统错误附上原文。
            D::Archive(detail) => ErrorKind::System { detail },
            D::Group(why) => why.kind,
        }
    }
}
