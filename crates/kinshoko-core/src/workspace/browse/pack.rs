use super::*;
use std::collections::HashMap;

// KBP v1: magic, length-prefixed UTF-8 JSON header, then ordered card records.
// All lengths, indices and dimensions are little-endian u32. Strings are interned
// across the page, including placeholders shared by covers and their inner pages.
impl WorkspacePage {
    pub(crate) fn encode_packed(&self) -> Result<Vec<u8>, CatalogError> {
        let mut frame = Encoder::default();
        frame.cards(&self.cards)?;
        let mut out = b"KBP\x01".to_vec();
        json(
            &mut out,
            &(
                &self.status,
                &self.next_cursor,
                self.total,
                self.images,
                &frame.strings,
                &frame.libraries,
                self.palettes,
            ),
        )?;
        out.extend_from_slice(&frame.rows);
        Ok(out)
    }
}

fn size(n: usize) -> Result<u32, CatalogError> {
    Ok(u32::try_from(n).map_err(|_| std::io::Error::other("Browse frame exceeds u32"))?)
}

fn json(out: &mut Vec<u8>, value: &impl Serialize) -> Result<(), CatalogError> {
    let at = out.len();
    out.extend_from_slice(&[0; 4]);
    serde_json::to_writer(&mut *out, value)?;
    let len = size(out.len() - at - 4)?;
    out[at..at + 4].copy_from_slice(&len.to_le_bytes());
    Ok(())
}

#[derive(Default)]
struct Encoder<'a> {
    rows: Vec<u8>,
    strings: Vec<&'a str>,
    string_ids: HashMap<&'a str, u32>,
    libraries: Vec<[u32; 2]>,
    library_ids: HashMap<(&'a str, &'a str), u32>,
}

impl<'a> Encoder<'a> {
    fn word(&mut self, value: u32) {
        self.rows.extend_from_slice(&value.to_le_bytes());
    }

    fn intern(&mut self, value: &'a str) -> Result<u32, CatalogError> {
        if let Some(&index) = self.string_ids.get(value) {
            return Ok(index);
        }
        let index = size(self.strings.len())?;
        self.strings.push(value);
        self.string_ids.insert(value, index);
        Ok(index)
    }

    fn text(&mut self, value: &'a str) -> Result<(), CatalogError> {
        let index = self.intern(value)?;
        self.word(index);
        Ok(())
    }

    fn library(&mut self, source: &'a WorkspaceSource) -> Result<u32, CatalogError> {
        let pair = (source.library_id.as_str(), source.library_name.as_str());
        if let Some(&index) = self.library_ids.get(&pair) {
            return Ok(index);
        }
        let index = size(self.libraries.len())?;
        let library = [self.intern(pair.0)?, self.intern(pair.1)?];
        self.libraries.push(library);
        self.library_ids.insert(pair, index);
        Ok(index)
    }

    fn cards(&mut self, cards: &'a [WorkspaceCard]) -> Result<(), CatalogError> {
        self.word(size(cards.len())?);
        for card in cards {
            self.rows.push(
                u8::from(card.adult)
                    | (u8::from(card.placeholder.is_some()) << 1)
                    | (u8::from(card.set.is_some()) << 2),
            );
            self.text(&card.id)?;
            self.word(card.width);
            self.word(card.height);
            self.text(&card.library_id)?;
            self.text(&card.image_id)?;
            if let Some(url) = &card.placeholder {
                self.text(url)?;
            }
            self.word(size(card.sources.len())?);
            for source in &card.sources {
                self.rows.push(
                    u8::from(source.matches)
                        | (u8::from(source.deleted) << 1)
                        | (u8::from(source.unavailable.is_some()) << 2),
                );
                let library = self.library(source)?;
                self.word(library);
                self.text(&source.image_id)?;
                if let Some(reason) = &source.unavailable {
                    json(&mut self.rows, reason)?;
                }
            }
            if let Some(set) = &card.set {
                self.text(&set.key)?;
                self.cards(&set.pages)?;
            }
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn matches_the_frontend_wire_fixture() {
        let card = WorkspaceCard {
            id: "sha".into(),
            width: 17,
            height: 24,
            adult: true,
            library_id: "庫".into(),
            image_id: "row".into(),
            placeholder: Some("p".into()),
            sources: vec![WorkspaceSource {
                library_id: "庫".into(),
                library_name: "名".into(),
                image_id: "row".into(),
                matches: true,
                deleted: false,
                unavailable: None,
            }],
            set: None,
        };
        let page = WorkspacePage {
            cards: vec![card],
            next_cursor: None,
            total: 1,
            images: None,
            palettes: Some(PaletteCoverage {
                ready: 7,
                pending: 2,
                version: 3,
            }),
            status: WorkspaceStatus {
                revision: "r".into(),
                libraries: vec![],
            },
        };
        let packet = page.encode_packed().unwrap();
        assert_eq!(&packet[..4], b"KBP\x01");
        let end = 8 + u32::from_le_bytes(packet[4..8].try_into().unwrap()) as usize;
        assert_eq!(
            serde_json::from_slice::<serde_json::Value>(&packet[8..end]).unwrap(),
            serde_json::json!([{"revision":"r","libraries":[]},null,1,null,["sha","庫","row","p","名"],[[1,4]],{"ready":7,"pending":2,"version":3}])
        );
        let mut rows = 1u32.to_le_bytes().to_vec();
        rows.push(3);
        rows.extend(
            [0u32, 17, 24, 1, 2, 3, 1]
                .into_iter()
                .flat_map(u32::to_le_bytes),
        );
        rows.push(1);
        rows.extend([0u32, 2].into_iter().flat_map(u32::to_le_bytes));
        assert_eq!(packet[end..], rows);
    }
}
