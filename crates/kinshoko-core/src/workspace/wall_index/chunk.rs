//! KFC1 contains only offline facts. Tags and folders belong to the live library.
//! A little-endian u16 row count is followed by rows in sequence order. ID and
//! SHA strings share up to 255 leading bytes with the previous row in this bucket.
use super::{CatalogError, ProviderImage, damaged};
use crate::library::{ContentRating, image_set::ImageSetPage};

const MAGIC: &[u8; 4] = b"KFC1";

fn put_text(out: &mut Vec<u8>, bytes: &[u8]) -> Result<(), CatalogError> {
    let len = u32::try_from(bytes.len()).map_err(|_| damaged("overlong provider fact string"))?;
    out.extend_from_slice(&len.to_le_bytes());
    out.extend_from_slice(bytes);
    Ok(())
}

fn put_shared(out: &mut Vec<u8>, text: &str, prior: &str) -> Result<(), CatalogError> {
    let prefix = text
        .bytes()
        .zip(prior.bytes())
        .take(255)
        .take_while(|(a, b)| a == b)
        .count();
    out.push(prefix as u8);
    put_text(out, &text.as_bytes()[prefix..])
}

pub(super) fn encode(images: &[ProviderImage]) -> Result<Vec<u8>, CatalogError> {
    let count = u16::try_from(images.len()).map_err(|_| damaged("oversized provider group"))?;
    let mut out = Vec::with_capacity(6 + images.len() * 64);
    out.extend_from_slice(MAGIC);
    out.extend_from_slice(&count.to_le_bytes());
    let mut prior = ("", "");
    for image in images {
        put_shared(&mut out, &image.id, prior.0)?;
        put_shared(&mut out, &image.sha256, prior.1)?;
        prior = (&image.id, &image.sha256);
        out.extend_from_slice(&image.seq.to_le_bytes());
        out.extend_from_slice(&image.imported_at.to_le_bytes());
        out.extend_from_slice(&image.width.to_le_bytes());
        out.extend_from_slice(&image.height.to_le_bytes());
        let rating = image.effective_rating().map_or(0, |r| r as u8 + 1);
        out.push(rating | (u8::from(image.deleted) << 3));
        match &image.set {
            None => out.push(0),
            Some(set) => {
                out.push(if set.page.is_some() { 2 } else { 1 });
                put_text(&mut out, set.key.as_bytes())?;
                if let Some(page) = set.page {
                    out.extend_from_slice(&page.to_le_bytes());
                }
            }
        }
    }
    Ok(out)
}

struct Reader<'a>(&'a [u8]);

impl<'a> Reader<'a> {
    fn bytes(&mut self, len: usize) -> Result<&'a [u8], CatalogError> {
        let (bytes, rest) = self
            .0
            .split_at_checked(len)
            .ok_or_else(|| damaged("short provider fact chunk"))?;
        self.0 = rest;
        Ok(bytes)
    }

    fn fixed<const N: usize>(&mut self) -> Result<[u8; N], CatalogError> {
        Ok(self.bytes(N)?.try_into().expect("fixed length"))
    }

    fn text_bytes(&mut self) -> Result<&'a [u8], CatalogError> {
        let len = u32::from_le_bytes(self.fixed()?) as usize;
        self.bytes(len)
    }

    fn shared(&mut self, prior: &str) -> Result<String, CatalogError> {
        let [prefix] = self.fixed()?;
        let start = prior
            .as_bytes()
            .get(..usize::from(prefix))
            .ok_or_else(|| damaged("bad provider fact prefix"))?;
        let suffix = self.text_bytes()?;
        String::from_utf8([start, suffix].concat())
            .map_err(|_| damaged("invalid provider fact text"))
    }
}

pub(super) fn decode(bytes: &[u8]) -> Result<Vec<ProviderImage>, CatalogError> {
    let Some(body) = bytes.strip_prefix(MAGIC) else {
        return Ok(serde_json::from_slice(bytes)?);
    };
    let mut input = Reader(body);
    let count = usize::from(u16::from_le_bytes(input.fixed()?));
    if count > 1 << super::CHUNK_BITS {
        return Err(damaged("oversized provider group"));
    }
    let mut images = Vec::<ProviderImage>::with_capacity(count);
    for _ in 0..count {
        let prior = images.last();
        let id = input.shared(prior.map_or("", |i| &i.id))?;
        let sha256 = input.shared(prior.map_or("", |i| &i.sha256))?;
        let seq = i64::from_le_bytes(input.fixed()?);
        let imported_at = i64::from_le_bytes(input.fixed()?);
        let width = u32::from_le_bytes(input.fixed()?);
        let height = u32::from_le_bytes(input.fixed()?);
        let [flags] = input.fixed()?;
        let rank = flags & 7;
        if flags > 15 || rank > 4 {
            return Err(damaged("invalid provider rating flags"));
        }
        let set = match input.fixed()? {
            [0] => None,
            [kind @ (1 | 2)] => {
                let key = std::str::from_utf8(input.text_bytes()?)
                    .map_err(|_| damaged("invalid provider set key"))?
                    .to_owned();
                let page = if kind == 2 {
                    Some(u32::from_le_bytes(input.fixed()?))
                } else {
                    None
                };
                Some(ImageSetPage { key, page })
            }
            _ => return Err(damaged("invalid provider set")),
        };
        images.push(ProviderImage {
            id,
            sha256,
            seq,
            imported_at,
            collected_at: 0,
            width,
            height,
            original_name: String::new(),
            size: 0,
            rating: ContentRating::from_rank(i64::from(rank) - 1),
            legacy_adult: false,
            deleted: flags & 8 != 0,
            // Offline facts never participate in trash browsing.
            deleted_at: None,
            folders: Vec::new(),
            set,
        });
    }
    if !input.0.is_empty() {
        return Err(damaged("trailing provider fact bytes"));
    }
    Ok(images)
}

#[cfg(test)]
mod tests;
