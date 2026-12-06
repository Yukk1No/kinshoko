//! 参考组包损坏的原因换成错误代码（#876），代码与参数和迁移前相同。

use crate::error_projection::ErrorKind;
use crate::reference_groups::PackageDamage;

project_error!(PackageDamage as E {
    unit {
        WrongFormatVersion => WrongFormatVersion, NoDefinitions => PackageNoDefinitions,
        NoLocalMappings => PackageNoLocalMappings, DefinitionNamespace => PackageDefinitionNamespace,
        ConflictingDefinitions => PackageConflictingDefinitions,
    }
    // 与其他底层库错误一样，按系统错误附上原文。
    detail { Archive => System }
    fields {
        ImageMissing => PackageImageMissing { file }, ImageMismatch => PackageImageMismatch { file },
        CaptureFileInvalid => CaptureFileInvalid { file },
        CaptureDuplicate => PackageCaptureDuplicate { file },
        MemberNoImage => PackageMemberNoImage { member },
        CaptureMissing => PackageCaptureMissing { file },
        CaptureMismatch => PackageCaptureMismatch { file },
    }
    forward { InvalidDefinition }
    map {
        E::OriginalMismatch { path } => Self::PackageOriginalMismatch { path: super::path(&path) },
        E::Group(why) => why.kind,
    }
});
