//! 建库、造图与导入的共用帮手。各测试文件用
//! `#[path = "support/library.rs"] mod support_library;` 引入。

#![allow(dead_code)]

use std::path::{Path, PathBuf};

use image::{Rgba, RgbaImage};
use kinshoko_core::Library;
use kinshoko_core::library::{
    ContentRating, FactSource, ImageEdit, ImportReport, ImportSource, RatingFact,
};

/// 在 `path` 写一张 `w`×`h` 的 PNG，像素随 `seed` 变化，返回 `path`。
pub fn write_png(path: &Path, w: u32, h: u32, seed: u8) -> PathBuf {
    std::fs::create_dir_all(path.parent().unwrap()).unwrap();
    RgbaImage::from_fn(w, h, |x, y| Rgba([seed, x as u8, y as u8, 255]))
        .save(path)
        .unwrap();
    path.to_path_buf()
}

/// 导入一张图，返回它的图片 id。
pub fn import_one(library: &Library, path: &Path) -> String {
    import_all(library, &[path.to_path_buf()]).items[0]
        .outcome
        .image_id()
        .unwrap()
        .to_owned()
}

/// 导入若干张图，返回导入报告。
pub fn import_all(library: &Library, paths: &[PathBuf]) -> ImportReport {
    library
        .import(ImportSource {
            paths: paths.to_vec(),
        })
        .wait()
}

/// 按种子在 `dir/in/` 下各造一张 4×4 的图并导入，按种子顺序返回图片 id。
pub fn import_seeded(
    library: &Library,
    dir: &Path,
    seeds: impl IntoIterator<Item = u8>,
) -> Vec<String> {
    let paths: Vec<_> = seeds
        .into_iter()
        .map(|i| write_png(&dir.join(format!("in/{i}.png")), 4, 4, i))
        .collect();
    import_all(library, &paths)
        .items
        .into_iter()
        .map(|item| item.outcome.image_id().unwrap().to_owned())
        .collect()
}

/// 新建资料库并按种子导入 `n` 张图（见 [`import_seeded`]），返回资料库与参考图 id。
pub fn library_with_images(dir: &Path, n: u8) -> (Library, Vec<String>) {
    let library = Library::create(&dir.join("lib"), "库").unwrap();
    let ids = import_seeded(&library, dir, 0..n);
    (library, ids)
}

/// 记一条模型给出的分级建议（来源 `model:test`，置信度 0.9）。
pub fn rate_by_model(library: &Library, id: &str, rating: ContentRating) {
    library
        .replace_source_rating(
            &FactSource::model("test"),
            id,
            Some(RatingFact {
                rating,
                score: Some(0.9),
            }),
        )
        .unwrap();
}

/// 关掉安全模式后手动设定分级。
pub fn set_rating(library: &Library, id: &str, rating: ContentRating) {
    library.set_safe_mode(false);
    library
        .edit(&[id.to_owned()], &[ImageEdit::SetRating { rating }])
        .unwrap();
}

/// 分级标签在界面上的写法：“R18”，或按顺序列出的分级名。
pub fn shown_name(label: &kinshoko_core::search::RatingLabel) -> String {
    if label.r18 {
        return "R18".into();
    }
    label
        .ratings
        .iter()
        .map(|r| match r {
            ContentRating::General => "全年龄",
            ContentRating::Sensitive => "轻度",
            ContentRating::Questionable => "敏感",
            ContentRating::Explicit => "成人",
        })
        .collect::<Vec<_>>()
        .join("、")
}

/// 在 `link` 建一个指向 `target` 的目录链接（Windows 用目录联接，其他系统用符号链接）。
pub fn link_dir(target: &Path, link: &Path) {
    #[cfg(windows)]
    {
        let status = std::process::Command::new("cmd")
            .args(["/C", "mklink", "/J"])
            .arg(link)
            .arg(target)
            .stdout(std::process::Stdio::null())
            .status()
            .unwrap();
        assert!(status.success(), "mklink /J 失败");
    }
    #[cfg(not(windows))]
    std::os::unix::fs::symlink(target, link).unwrap();
}
