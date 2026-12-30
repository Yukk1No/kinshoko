//! 查看器在“适应窗口”等缩小显示时的文件（#47，ADR-0005）。
//!
//! 缩小不交给 Chromium：按查看器要的设备像素宽度，由还原度管线（`crate::fidelity`，#45）
//! 生成精确尺寸的 `sdr` 派生图，与缩略图共用缓存目录与管线版本（见 `thumbnail.rs`）。
//! 1:1 与放大仍走 [`super::Library::display`]。

use super::{DisplayFile, DisplayRoute, Error, Inner, store, thumbnail};

pub(super) enum Lens {
    Browse,
    Reference,
}

pub(super) fn scaled(
    inner: &Inner,
    image_id: &str,
    target_px: u32,
    lens: Lens,
) -> Result<DisplayFile, Error> {
    if target_px == 0 {
        return Err(Error::InvalidDisplaySize);
    }
    let (width,): (u32,) = {
        let conn = inner.readers.get();
        let sql = match lens {
            Lens::Browse => format!(
                "SELECT width FROM image WHERE id = ?1 AND {}",
                inner.lens_filter()
            ),
            Lens::Reference => "SELECT width FROM image WHERE id = ?1".to_owned(),
        };
        store::image_row(&conn, &sql, [image_id])?
    };
    if target_px >= width {
        return inner.display(image_id);
    }
    Ok(DisplayFile {
        route: DisplayRoute::SdrDerivative,
        path: thumbnail::exact(inner, image_id, target_px)?,
    })
}
