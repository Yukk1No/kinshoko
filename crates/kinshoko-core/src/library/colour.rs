//! 参考图色彩描述的读写（`image_colour` 表）。

use rusqlite::{OptionalExtension, Row, params};
use serde::Serialize;
use serde::de::DeserializeOwned;

use super::{Error, Inner};
use crate::fidelity::inspect::inspect;
use crate::fidelity::{Cicp, ColourDescription, IccSummary};

fn to_text<T: Serialize>(v: T) -> String {
    match serde_json::to_value(v) {
        Ok(serde_json::Value::String(s)) => s,
        other => unreachable!("枚举序列化为字符串：{other:?}"),
    }
}

fn from_text<T: DeserializeOwned>(s: String) -> rusqlite::Result<T> {
    serde_json::from_value(serde_json::Value::String(s)).map_err(|e| {
        rusqlite::Error::FromSqlConversionFailure(0, rusqlite::types::Type::Text, e.into())
    })
}

/// 写入（或替换）一张参考图的色彩描述。在调用方的事务里执行。
pub(super) fn record(
    conn: &rusqlite::Connection,
    image_id: &str,
    d: &ColourDescription,
) -> rusqlite::Result<()> {
    // Import writes one row per new image in the same transaction: reuse the parsed statement.
    conn.prepare_cached(
        "INSERT OR REPLACE INTO image_colour (image_id, format, bit_depth, colour_model,
             declaration, icc_sha256, icc_version, icc_kind, cicp, alpha, orientation, hdr,
             hdr_metadata, animated)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14)",
    )?
    .execute(params![
        image_id,
        d.format,
        d.bit_depth,
        to_text(d.colour_model),
        to_text(d.declaration),
        d.icc.as_ref().map(|i| &i.sha256),
        d.icc.as_ref().map(|i| &i.version),
        d.icc.as_ref().map(|i| to_text(i.kind)),
        d.cicp.map(|c| format!(
            "{}/{}/{}/{}",
            c.primaries, c.transfer, c.matrix, c.full_range as u8
        )),
        d.alpha,
        d.orientation,
        d.hdr.map(to_text),
        d.hdr_metadata,
        d.animated,
    ])?;
    Ok(())
}

fn from_row(row: &Row) -> rusqlite::Result<ColourDescription> {
    let icc_sha256: Option<String> = row.get("icc_sha256")?;
    let icc = match icc_sha256 {
        None => None,
        Some(sha256) => Some(IccSummary {
            sha256,
            version: row.get("icc_version")?,
            kind: from_text(row.get("icc_kind")?)?,
        }),
    };
    let cicp: Option<String> = row.get("cicp")?;
    let cicp = cicp.and_then(|s| {
        let mut fields = s.split('/');
        let cicp = Cicp {
            primaries: fields.next()?.parse().ok()?,
            transfer: fields.next()?.parse().ok()?,
            matrix: fields.next()?.parse().ok()?,
            full_range: match fields.next()? {
                "0" => false,
                "1" => true,
                _ => return None,
            },
        };
        fields.next().is_none().then_some(cicp)
    });
    Ok(ColourDescription {
        format: row.get("format")?,
        bit_depth: row.get("bit_depth")?,
        colour_model: from_text(row.get("colour_model")?)?,
        declaration: from_text(row.get("declaration")?)?,
        icc,
        cicp,
        alpha: row.get("alpha")?,
        orientation: row.get("orientation")?,
        hdr: row
            .get::<_, Option<String>>("hdr")?
            .map(from_text)
            .transpose()?,
        hdr_metadata: row.get("hdr_metadata")?,
        animated: row.get("animated")?,
    })
}

/// 参考图的色彩描述及其原文件位置。早于 #45 导入、还没有描述的参考图在这里按原文件补记。
pub(super) fn get(
    inner: &Inner,
    image_id: &str,
) -> Result<(ColourDescription, String, std::path::PathBuf), Error> {
    let (sha, rel_path, recorded): (String, String, Option<ColourDescription>) = {
        let conn = inner.readers.get();
        conn.prepare_cached(
            "SELECT i.sha256, i.rel_path, c.* FROM image i
             LEFT JOIN image_colour c ON c.image_id = i.id WHERE i.id = ?1",
        )?
        .query_row([image_id], |row| {
            let recorded = row.get_ref("image_id")? != rusqlite::types::ValueRef::Null;
            Ok((
                row.get(0)?,
                row.get(1)?,
                recorded.then(|| from_row(row)).transpose()?,
            ))
        })
        .optional()?
        .ok_or(Error::UnknownImage)?
    };
    let path = inner.root.join(&rel_path);
    if let Some(d) = recorded {
        return Ok((d, sha, path));
    }
    let bytes = std::fs::read(&path)?;
    // 不上界面：底层技术原因，作为 detail 原样附在已翻译的说明后面
    let description = inspect(&bytes)
        .map_err(Error::Undecodable)?
        .ok_or_else(|| Error::Undecodable("不支持的格式".into()))?
        .description;
    let (id, d) = (image_id.to_owned(), description.clone());
    // 补记是可重建的缓存：只读打开的资料库（参考组读取未激活的库，#66）记不下也照常显示。
    if let Err(e) = inner.writer.run(move |conn| record(conn, &id, &d))
        && !inner.detached
    {
        return Err(e.into());
    }
    Ok((description, sha, path))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cicp_requires_four_valid_fields_in_position() {
        let conn = rusqlite::Connection::open_in_memory().unwrap();
        let read = |value: &str| {
            conn.query_row(
                "SELECT 'png' AS format, 8 AS bit_depth, 'rgb' AS colour_model,
                        'cicp' AS declaration, NULL AS icc_sha256, ?1 AS cicp,
                        0 AS alpha, 1 AS orientation, NULL AS hdr,
                        0 AS hdr_metadata, 0 AS animated",
                [value],
                from_row,
            )
            .unwrap()
            .cicp
        };
        for invalid in [
            "9/x/16/0/1",
            "9//16/0/1",
            "9/16/0/1/",
            "9/16/0/2",
            "256/16/0/1",
        ] {
            assert_eq!(read(invalid), None, "{invalid}");
        }
        for full_range in [false, true] {
            assert_eq!(
                read(&format!("9/16/0/{}", u8::from(full_range))),
                Some(Cicp {
                    primaries: 9,
                    transfer: 16,
                    matrix: 0,
                    full_range,
                })
            );
        }
    }
}
