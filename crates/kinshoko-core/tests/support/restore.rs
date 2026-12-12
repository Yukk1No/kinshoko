//! 测试里的恢复和生产走同一个入口（`BackupSource::restore`），也带上一份统一标签目录：生产每次
//! 恢复都拿本机的目录核对快照里的标签定义。

#![allow(dead_code)]

use kinshoko_core::tag_catalog::{CatalogInspection, TagCatalog};

/// 新设备的统一标签目录。测试没有自己的目录时用它。
pub fn fresh_catalog() -> CatalogInspection {
    let dir = tempfile::tempdir().unwrap();
    let catalog = TagCatalog::open(dir.path()).unwrap();
    catalog.inspect().unwrap()
}
