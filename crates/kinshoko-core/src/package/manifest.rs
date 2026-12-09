//! 根清单：容器格式、包类型、必需能力与段。

use super::{FORMAT, FORMAT_VERSION, PackageError, damaged};
use serde::{Deserialize, Serialize};

/// 包类型。根清单里按字符串存，不认识的类型读出来是 [`PackageError::NeedsUpdate`]。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PackageKind {
    /// 备份包：画师本人防丢或换电脑用的恢复点（ADR 0019）。
    Backup,
    /// 分享包：交给别人的整份图库（ADR 0019）。
    Library,
}

impl PackageKind {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Backup => "backup",
            Self::Library => "library",
        }
    }

    fn parse(kind: &str) -> Option<PackageKind> {
        match kind {
            "backup" => Some(Self::Backup),
            "library" => Some(Self::Library),
            _ => None,
        }
    }
}

/// 根清单里的一段内容。`required` 的段读不了时整包不读；可选段读不了时跳过并在预览里说明。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Section {
    /// 段名，由包类型定义（如备份包的 `snapshot`、`settings`）。
    pub name: String,
    pub required: bool,
    /// 段的条目：单个条目名，或以 `/` 结尾的条目前缀。
    pub entry: String,
    /// 单个条目的字节数与 SHA-256；前缀段不记。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub size: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sha256: Option<String>,
}

/// 包内根清单 `manifest.json`。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RootManifest {
    pub format: String,
    pub format_version: u32,
    /// 包类型，见 [`PackageKind`]。
    pub kind: String,
    pub package_id: String,
    /// 写出时间（Unix 毫秒）与当时的本地时区偏移（分钟）。
    pub created_at: i64,
    #[serde(default)]
    pub offset_minutes: i32,
    /// 读这个包必须认识的能力；有一项不认识就整包不读。
    pub required_features: Vec<String>,
    pub sections: Vec<Section>,
}

impl RootManifest {
    /// 新的根清单：本版本的格式，新的包身份。
    pub fn new(
        kind: PackageKind,
        created_at: i64,
        offset_minutes: i32,
        required_features: Vec<String>,
        sections: Vec<Section>,
    ) -> RootManifest {
        RootManifest {
            format: FORMAT.into(),
            format_version: FORMAT_VERSION,
            kind: kind.as_str().into(),
            package_id: uuid::Uuid::new_v4().to_string(),
            created_at,
            offset_minutes,
            required_features,
            sections,
        }
    }

    /// 解析根清单：不是 Kinshoko 包时是 [`PackageError::NotAPackage`]，格式版本更新时是
    /// [`PackageError::NeedsUpdate`]（只要 `format` 认得出，其余字段读不懂也按需要更新算）。
    pub(super) fn parse(bytes: &[u8]) -> Result<RootManifest, PackageError> {
        #[derive(Deserialize)]
        #[serde(rename_all = "camelCase")]
        struct Marker {
            format: String,
            format_version: u32,
        }
        let marker: Marker =
            serde_json::from_slice(bytes).map_err(|_| PackageError::NotAPackage)?;
        if marker.format != FORMAT {
            return Err(PackageError::NotAPackage);
        }
        if marker.format_version > FORMAT_VERSION {
            return Err(PackageError::NeedsUpdate);
        }
        serde_json::from_slice(bytes).map_err(|e| damaged(format!("manifest.json: {e}")))
    }

    /// 包类型；不认识时是 [`PackageError::NeedsUpdate`]。
    pub fn package_kind(&self) -> Result<PackageKind, PackageError> {
        PackageKind::parse(&self.kind).ok_or(PackageError::NeedsUpdate)
    }

    /// 必需能力都在 `features` 里、必需段都在 `sections` 里；有不认识的就是
    /// [`PackageError::NeedsUpdate`]。
    pub fn require(&self, features: &[&str], sections: &[&str]) -> Result<(), PackageError> {
        let known_features = self
            .required_features
            .iter()
            .all(|f| features.contains(&f.as_str()));
        let known_sections = self
            .sections
            .iter()
            .filter(|s| s.required)
            .all(|s| sections.contains(&s.name.as_str()));
        if known_features && known_sections {
            Ok(())
        } else {
            Err(PackageError::NeedsUpdate)
        }
    }

    /// 不认识、可以跳过的可选段名。
    pub fn unknown_optional_sections(&self, sections: &[&str]) -> Vec<String> {
        self.sections
            .iter()
            .filter(|s| !s.required && !sections.contains(&s.name.as_str()))
            .map(|s| s.name.clone())
            .collect()
    }

    /// 名为 `name` 的段。
    pub fn section(&self, name: &str) -> Option<&Section> {
        self.sections.iter().find(|s| s.name == name)
    }
}
