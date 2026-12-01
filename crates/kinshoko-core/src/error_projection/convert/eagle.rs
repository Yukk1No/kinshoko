//! Eagle 导入与打标词表的失败原因换成错误代码。

use crate::error_projection::ErrorKind;
use crate::library::{EagleError, VocabularyError};

impl From<EagleError> for ErrorKind {
    fn from(error: EagleError) -> Self {
        use EagleError as E;
        match error {
            E::ItemPathInvalid => Self::EagleItemPathInvalid,
            E::MetadataInvalid(e) => Self::EagleMetadataInvalid {
                detail: e.to_string(),
            },
            E::RelocationUnconfirmed => Self::EagleRelocationUnconfirmed,
            E::FoldersInvalid => Self::EagleFoldersInvalid,
            E::ItemFieldInvalid(field) => Self::EagleItemFieldInvalid {
                field: field.to_owned(),
            },
            E::ItemIdMismatch => Self::EagleItemIdMismatch,
            E::ItemSizeOrTags => Self::EagleItemSizeOrTags,
            E::ItemUnknownFolder(folder) => Self::EagleItemUnknownFolder { folder },
            // 读写与数据库的原文按系统错误原样附上；写来源记录的资料库错误也不用它自己的代码。
            E::Io(e) => Self::System {
                detail: e.to_string(),
            },
            E::Db(e) => Self::System {
                detail: e.to_string(),
            },
            E::Write(e) => Self::System {
                detail: e.to_string(),
            },
            E::Encode(e) => Self::System {
                detail: e.to_string(),
            },
        }
    }
}

impl From<VocabularyError> for ErrorKind {
    fn from(error: VocabularyError) -> Self {
        match error {
            VocabularyError::Csv(e) => Self::System {
                detail: e.to_string(),
            },
            VocabularyError::NoNameColumn => Self::VocabularyNoNameColumn,
        }
    }
}
