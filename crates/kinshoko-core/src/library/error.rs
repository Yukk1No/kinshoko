use std::fmt;
use std::path::PathBuf;

use super::types::ImportFailure;
use crate::reference_groups::GroupError;

/// 资料库操作的错误。交给界面时转成错误代码，`Display` 是日志里的中文说明。
#[derive(Debug)]
pub enum Error {
    InvalidName,
    InvalidFolderName,
    InvalidLibraryFileName,
    TagDefinitions(Box<TagDefinitionsCause>),
    NotEmpty(PathBuf),
    NotALibrary(PathBuf),
    UnknownImage,
    /// The selected library/image no longer represents the card the user chose.
    SourceChanged,
    UnknownFolder,
    /// 文件夹不能移进它自己或它的子文件夹。
    FolderCycle,
    UnknownSmartFolder,
    SmartFolderCycle,
    SmartFolderChanged,
    SmartFolderScopeCycle,
    SmartFolderUndoStale,
    SmartFolderQuery(serde_json::Error),
    SmartFolderQueryVersion(u32),
    /// 文件夹（或它的子文件夹）是正在进行的导入的保存位置，导入结束前不能删除。
    FolderReceivingImport,
    InvalidCursor,
    /// 分页游标所依据的结果集已经变了（换了资料库、查询或浏览视角，或可见集合的修订号前进）：
    /// 接着翻会遗漏或重复，调用方应从第一页重新浏览（#77 S4）。
    CursorExpired,
    InvalidDisplaySize,
    UnknownTag,
    UnknownTagGroup,
    InvalidTagName,
    /// 同一命名空间里有多个标签叫这个名字（或别名），需要按 id 指定。
    AmbiguousTag(String),
    /// 同一命名空间里已有标签在这个语言下叫这个名字。
    DuplicateTagName(String),
    /// 这个外部名称已对应到另一个标签。
    ExternalTaken(String),
    /// 命名空间分组的成员由命名空间决定，不能手动设置。
    NamespaceGroup,
    /// 个人近似对应表的一条要两个不同的标签。
    SameTag,
    /// 资料库里没有登记这个 Eagle 来源。
    UnknownEagleSource,
    /// 这个位置已经登记为另一个 Eagle 来源。
    EagleLocationTaken,
    /// 资料库的安全模式与请求所期望的不同（刚切换过），结果按旧视角作废（#76）。
    LensChanged,
    /// Waiting for explicit upgrade, including inactive libraries.
    OutdatedLibrary,
    NewerLibrary,
    LibraryUpgradeVerification,
    /// 参考组包里的原图没能进库（读不出、解码失败或与包内记录不符，#68）。
    PackageImage(Box<ImageNotImported>),
    /// 订阅收进来的原图没能进库（读不出或解码失败，#368）。
    SubscriptionImage(Box<ImageNotImported>),
    /// 导入时按“同库已有相同内容”只合并来源，提交前那份原图却已被永久删除：要重新暂存这份字节（#120）。
    MergeTargetGone,
    /// 永久删除只删回收站里的图。
    NotInTrash,
    /// 永久删除预览之后回收站、受影响的参考组或安全模式变了，要重新预览（#67）。
    DeletePreviewStale,
    /// 无法核对参考组（例如有参考组文件读不懂），不能确认永久删除的影响。
    ReferenceGroups(Box<ReferenceGroupsCause>),
    Io(std::io::Error),
    Db(rusqlite::Error),
    Migration(rusqlite_migration::Error),
    Image(image::ImageError),
    /// 原图无法解码或不再是支持的格式。
    Undecodable(String),
    /// 资料库记着这张图，但原文件已不在（被移走或删除，#105）。
    OriginalMissing(PathBuf),
    /// 从快照恢复出的原文件与快照记录不符；附原图键。
    RestoredOriginalMismatch(String),
    /// 只读打开的资料库（未激活、经参考视角读取）不能写入。
    ReadOnlyProvider,
    /// 资料库已取消登记，保存目标不再可用。
    DestinationRevoked,
    /// 换位置（#149）做不了：这张图的归属变了，或它（这份内容）正在换位置。移动做完或撤回之前，
    /// 不改它的整理、不删它，也不让导入合并进来。
    CaptureMoveConflict,
    /// 剪贴板里的图片无法交给导入（#105）。
    ClipboardImage(Box<super::ClipboardImageError>),
}

impl Error {
    /// 标签定义没保存的原因。
    pub(crate) fn tag_definitions(cause: impl Into<TagDefinitionsCause>) -> Self {
        Error::TagDefinitions(Box::new(cause.into()))
    }

    /// 无法核对参考组的原因。
    pub fn reference_groups(cause: impl Into<ReferenceGroupsCause>) -> Self {
        Error::ReferenceGroups(Box::new(cause.into()))
    }
}

/// 无法核对参考组、因而不能确认永久删除影响的原因（#869）。
#[derive(Debug)]
pub enum ReferenceGroupsCause {
    /// 参考组读不懂或查不了用途。
    Groups(GroupError),
    /// 参考组还没有加载好（应用壳的桌面插件还没装好）。
    NotReady,
}

impl From<GroupError> for ReferenceGroupsCause {
    fn from(error: GroupError) -> Self {
        ReferenceGroupsCause::Groups(error)
    }
}

// 不上界面：原因交给界面时转成错误代码（error_projection），Display 只进日志
impl fmt::Display for ReferenceGroupsCause {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            ReferenceGroupsCause::Groups(error) => error.fmt(f),
            // 与应用壳 `groups_not_ready` 的原文逐字相同，由应用壳的测试守住。
            ReferenceGroupsCause::NotReady => f.write_str("参考组还没有准备好"),
        }
    }
}

/// 标签定义没保存的原因（#870）。
#[derive(Debug)]
pub enum TagDefinitionsCause {
    /// 定义本身无效（#872）。
    Invalid(crate::portable_tags::InvalidTagDefinition),
    /// 同一个本地标签在一批里对应了两次。
    DuplicateMapping,
    /// 同一身份在一批里带着不同的定义。
    ConflictingDefinitions,
    /// 定义的命名空间与本地标签不同。
    NamespaceMismatch,
    /// 快照里标签的命名空间与它的定义不同。
    SnapshotNamespaceMismatch,
    /// 已对应这个身份的本地标签在另一个命名空间。
    IdentityNamespaceConflict,
    /// 定义无法写成 JSON。
    Data(serde_json::Error),
    /// 统一标签目录给不出这个资料库的定义（备份恢复时）。
    Catalog(Box<crate::tag_catalog::CatalogError>),
}

impl From<crate::portable_tags::InvalidTagDefinition> for TagDefinitionsCause {
    fn from(problem: crate::portable_tags::InvalidTagDefinition) -> Self {
        TagDefinitionsCause::Invalid(problem)
    }
}

impl From<crate::tag_catalog::CatalogError> for TagDefinitionsCause {
    fn from(error: crate::tag_catalog::CatalogError) -> Self {
        TagDefinitionsCause::Catalog(Box::new(error))
    }
}

impl From<serde_json::Error> for TagDefinitionsCause {
    fn from(error: serde_json::Error) -> Self {
        TagDefinitionsCause::Data(error)
    }
}

// 不上界面：原因交给界面时转成错误代码（error_projection），Display 只进日志
impl fmt::Display for TagDefinitionsCause {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            TagDefinitionsCause::Invalid(error) => error.fmt(f),
            TagDefinitionsCause::DuplicateMapping => f.write_str("本地标签对应重复"),
            TagDefinitionsCause::ConflictingDefinitions => f.write_str("同一身份包含不同定义"),
            TagDefinitionsCause::NamespaceMismatch => f.write_str("命名空间不一致"),
            TagDefinitionsCause::SnapshotNamespaceMismatch => f.write_str("快照命名空间与定义不同"),
            TagDefinitionsCause::IdentityNamespaceConflict => f.write_str("同一身份命名空间冲突"),
            TagDefinitionsCause::Data(error) => error.fmt(f),
            TagDefinitionsCause::Catalog(error) => error.fmt(f),
        }
    }
}

/// 参考组包或订阅收进来的原图没能进库的原因（#870）。
#[derive(Debug)]
pub enum ImageNotImported {
    /// 读取或核对失败，附原因。
    ReadFailed(ImportFailure),
    /// 文件为空。
    EmptyFile,
    /// 不是支持的图片格式。
    Unsupported,
}

// 不上界面：原因交给界面时转成错误代码（error_projection），Display 只进日志
impl fmt::Display for ImageNotImported {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            ImageNotImported::ReadFailed(reason) => reason.fmt(f),
            ImageNotImported::EmptyFile => f.write_str("Empty file"),
            ImageNotImported::Unsupported => f.write_str("不是支持的图片格式"),
        }
    }
}

// 不上界面：领域错误交给界面时转成错误代码（error_projection），Display 只进日志，所以不写文件位置与标签名称
impl fmt::Display for Error {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Error::TagDefinitions(why) => write!(f, "标签定义未保存：{why}"),
            Error::InvalidName => write!(f, "资料库名称不能为空"),
            Error::InvalidLibraryFileName => write!(f, "资料库名称不能用作文件夹名"),
            Error::InvalidFolderName => write!(f, "文件夹名称不能为空"),
            Error::NotEmpty(_) => write!(f, "所选位置不是空文件夹"),
            Error::NotALibrary(_) => write!(f, "这里没有 Kinshoko 资料库"),
            Error::UnknownImage => write!(f, "资料库中没有这张参考图"),
            Error::SourceChanged => write!(f, "来源记录已变化，请重新选择资料库来源"),
            Error::UnknownFolder => write!(f, "资料库中没有这个文件夹"),
            Error::FolderCycle => write!(f, "文件夹不能移进它自己或它的子文件夹"),
            Error::UnknownSmartFolder => f.write_str("Unknown smart folder"),
            Error::SmartFolderCycle => f.write_str("A smart folder cannot contain itself"),
            Error::SmartFolderChanged => f.write_str("Smart folder changed"),
            Error::SmartFolderScopeCycle => f.write_str("Circular smart folder scope"),
            Error::SmartFolderUndoStale => {
                f.write_str("The smart folder deletion receipt is stale")
            }
            Error::SmartFolderQuery(error) => write!(f, "Invalid smart folder conditions: {error}"),
            Error::SmartFolderQueryVersion(version) => {
                write!(f, "Unsupported smart folder conditions version {version}")
            }
            Error::FolderReceivingImport => write!(
                f,
                "这个文件夹（或它的子文件夹）正在接收导入，导入结束后再删除"
            ),
            Error::InvalidCursor => write!(f, "浏览位置无效"),
            Error::CursorExpired => write!(f, "浏览结果已变化，请从头重新浏览"),
            Error::InvalidDisplaySize => write!(f, "显示尺寸必须大于零"),
            Error::UnknownTag => write!(f, "资料库中没有这个标签"),
            Error::UnknownTagGroup => write!(f, "资料库中没有这个标签分组"),
            Error::InvalidTagName => write!(f, "标签名称不能为空"),
            Error::AmbiguousTag(_) => write!(f, "有多个同名标签，请从候选中选择"),
            Error::DuplicateTagName(_) => write!(f, "同一命名空间里已有同名标签"),
            Error::ExternalTaken(_) => write!(f, "外部名称已对应到另一个标签"),
            Error::SameTag => write!(f, "相近标签要选另一个标签"),
            Error::UnknownEagleSource => write!(f, "资料库里没有登记这个 Eagle 来源"),
            Error::EagleLocationTaken => write!(f, "这个位置已经登记为另一个 Eagle 来源"),
            Error::LensChanged => write!(f, "安全模式刚切换过，请重新查找"),
            Error::OutdatedLibrary => write!(f, "需要升级资料库"),
            Error::LibraryUpgradeVerification => write!(f, "unsound pre-upgrade SQLite snapshot"),
            Error::NewerLibrary => write!(f, "资料库版本较新，请更新 Kinshoko"),
            Error::PackageImage(why) => write!(f, "参考组包里的原图没能导入：{why}"),
            Error::SubscriptionImage(why) => write!(f, "订阅收进来的图没能导入：{why}"),
            Error::MergeTargetGone => write!(f, "同一内容的参考图已被永久删除"),
            Error::NamespaceGroup => write!(f, "这个分组按命名空间列出标签，不能手动调整成员"),
            Error::NotInTrash => write!(f, "只能永久删除回收站里的图"),
            Error::DeletePreviewStale => {
                write!(
                    f,
                    "回收站或参考组在确认前有变化，请重新查看将受影响的参考组"
                )
            }
            Error::ReferenceGroups(e) => write!(f, "无法核对参考组，未删除：{e}"),
            Error::Io(e) => write!(f, "读写文件失败：{e}"),
            Error::Db(e) => write!(f, "资料库数据库出错：{e}"),
            Error::Migration(e) => write!(f, "资料库格式无法升级：{e}"),
            Error::Image(e) => write!(f, "图片解码失败：{e}"),
            Error::Undecodable(e) => write!(f, "原图无法解码：{e}"),
            Error::OriginalMissing(_) => write!(f, "原文件不在了，可能被移走或删除"),
            Error::RestoredOriginalMismatch(key) => write!(f, "恢复的原文件内容不符：{key}"),
            Error::ReadOnlyProvider => write!(f, "此资料库为只读提供方"),
            Error::DestinationRevoked => write!(f, "资料库已取消登记，保存目标不可用"),
            Error::CaptureMoveConflict => write!(f, "这张图不能换位置：归属已变，或正在换位置"),
            Error::ClipboardImage(why) => write!(f, "剪贴板里的图片无法导入：{why}"),
        }
    }
}

impl std::error::Error for Error {}

impl From<std::io::Error> for Error {
    fn from(e: std::io::Error) -> Self {
        Error::Io(e)
    }
}

impl From<rusqlite::Error> for Error {
    fn from(e: rusqlite::Error) -> Self {
        Error::Db(e)
    }
}

impl From<rusqlite_migration::Error> for Error {
    fn from(e: rusqlite_migration::Error) -> Self {
        Error::Migration(e)
    }
}

impl From<image::ImageError> for Error {
    fn from(e: image::ImageError) -> Self {
        Error::Image(e)
    }
}
