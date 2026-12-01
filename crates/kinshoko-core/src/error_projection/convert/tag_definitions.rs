//! 标签定义没保存、包或订阅原图没能进库的原因换成错误代码（#870），代码与迁移前相同。

use crate::error_projection::ErrorKind;
use crate::library::{ImageNotImported, TagDefinitionsCause};
use crate::portable_tags::InvalidTagDefinition;

impl From<TagDefinitionsCause> for ErrorKind {
    fn from(cause: TagDefinitionsCause) -> Self {
        use TagDefinitionsCause as C;
        match cause {
            C::Invalid(problem) => problem.into(),
            C::DuplicateMapping => ErrorKind::DuplicateTagMapping,
            C::ConflictingDefinitions => ErrorKind::ConflictingTagDefinitions,
            C::NamespaceMismatch => ErrorKind::TagNamespaceMismatch,
            C::SnapshotNamespaceMismatch => ErrorKind::SnapshotNamespaceMismatch,
            C::IdentityNamespaceConflict => ErrorKind::IdentityNamespaceConflict,
            // 与其他底层库错误一样，按系统错误附上原文。
            C::Data(error) => ErrorKind::System {
                detail: error.to_string(),
            },
            C::Catalog(error) => (*error).into(),
        }
    }
}

impl From<InvalidTagDefinition> for ErrorKind {
    fn from(problem: InvalidTagDefinition) -> Self {
        match problem {
            InvalidTagDefinition::Identity => ErrorKind::InvalidTagIdentity,
            InvalidTagDefinition::DefaultNames => ErrorKind::InvalidDefaultNames,
            InvalidTagDefinition::Alias => ErrorKind::InvalidTagAlias,
            InvalidTagDefinition::ExternalMapping => ErrorKind::InvalidExternalMapping,
        }
    }
}

impl From<ImageNotImported> for ErrorKind {
    fn from(cause: ImageNotImported) -> Self {
        match cause {
            ImageNotImported::ReadFailed(reason) => reason.kind,
            ImageNotImported::EmptyFile => ErrorKind::ImportEmptyFile,
            ImageNotImported::Unsupported => ErrorKind::PackageImageUnsupported,
        }
    }
}
