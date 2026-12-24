//! 改写测试用的 ZIP：重新压缩条目，或把目录里记下的解压后大小改成假的。

#![allow(dead_code)]

use std::io::Write;
use std::path::Path;

use zip::CompressionMethod;
use zip::write::SimpleFileOptions;

/// 按 Deflate 写出全部条目。
pub fn write_zip(to: &Path, entries: &[(String, Vec<u8>)]) {
    let mut writer = zip::ZipWriter::new(std::fs::File::create(to).unwrap());
    let options = SimpleFileOptions::default().compression_method(CompressionMethod::Deflated);
    for (name, bytes) in entries {
        writer.start_file(name.as_str(), options).unwrap();
        writer.write_all(bytes).unwrap();
    }
    writer.finish().unwrap();
}

/// 把条目 `name` 在本地头与目录里记下的解压后大小都改成 `size`，压缩数据不动：解压出来的比记下的多。
pub fn forge_size(path: &Path, name: &str, size: u32) {
    let mut raw = std::fs::read(path).unwrap();
    let mut forged = 0;
    // 签名、大小字段的偏移、名字长度的偏移、名字的偏移。
    for (signature, size_at, len_at, name_at) in
        [(b"PK\x03\x04", 22, 26, 30), (b"PK\x01\x02", 24, 28, 46)]
    {
        for at in 0..raw.len().saturating_sub(name_at + name.len()) {
            let len = || u16::from_le_bytes([raw[at + len_at], raw[at + len_at + 1]]) as usize;
            if &raw[at..at + 4] == signature
                && len() == name.len()
                && &raw[at + name_at..at + name_at + name.len()] == name.as_bytes()
            {
                raw[at + size_at..at + size_at + 4].copy_from_slice(&size.to_le_bytes());
                forged += 1;
                break;
            }
        }
    }
    assert_eq!(forged, 2, "{name}");
    std::fs::write(path, raw).unwrap();
}
