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

#[cfg(test)]
mod tests {
    use super::*;
    use crate::library::Error;

    fn projected(error: EagleError) -> (ErrorKind, String) {
        let text = error.to_string();
        (error.into(), text)
    }

    /// 经公开接口触发不了的读库、写库与编码失败：原文原样作为系统错误，
    /// 写来源记录的资料库错误不用它自己的 `database` 代码。
    #[test]
    fn database_write_and_encoding_failures_stay_system_errors_with_their_text() {
        let write = Error::Db(rusqlite::Error::QueryReturnedNoRows);
        let write_text = write.to_string();
        let encode = serde_json::from_str::<u8>("x").unwrap_err();
        let encode_text = encode.to_string();
        for (error, text) in [
            (
                EagleError::Db(rusqlite::Error::QueryReturnedNoRows),
                rusqlite::Error::QueryReturnedNoRows.to_string(),
            ),
            (EagleError::Write(write), write_text),
            (EagleError::Encode(encode), encode_text),
        ] {
            assert_eq!(
                projected(error),
                (
                    ErrorKind::System {
                        detail: text.clone()
                    },
                    text
                )
            );
        }
    }
}
