//! 标签定义没保存、包或订阅原图没能进库的原因换成错误代码（#870），代码与迁移前相同。

use crate::error_projection::ErrorKind;
use crate::library::{ImageNotImported, TagDefinitionsCause};
use crate::portable_tags::InvalidTagDefinition;

project_error!(TagDefinitionsCause as E {
    unit {
        DuplicateMapping => DuplicateTagMapping, ConflictingDefinitions => ConflictingTagDefinitions,
        NamespaceMismatch => TagNamespaceMismatch, SnapshotNamespaceMismatch => SnapshotNamespaceMismatch,
        IdentityNamespaceConflict => IdentityNamespaceConflict,
    }
    // 与其他底层库错误一样，按系统错误附上原文。
    detail { Data => System }
    forward { Invalid }
    map { E::Catalog(error) => (*error).into() }
});

project_error!(InvalidTagDefinition as E {
    unit {
        Identity => InvalidTagIdentity, DefaultNames => InvalidDefaultNames,
        Alias => InvalidTagAlias, ExternalMapping => InvalidExternalMapping,
    }
});

project_error!(ImageNotImported as E {
    unit { EmptyFile => ImportEmptyFile, Unsupported => PackageImageUnsupported }
    map { E::ReadFailed(reason) => reason.kind }
});
