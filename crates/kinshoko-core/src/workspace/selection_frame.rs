use super::{SelectionChunk, WorkspaceCard};
use crate::tag_catalog::CatalogError;
use serde::Serialize;
use std::collections::HashMap;
use std::io::{BufWriter, Write};

#[derive(Serialize)]
#[serde(untagged)]
enum Leaf<'a> {
    Single(&'a str, u32, u32, bool, usize, &'a str),
    Full(&'a WorkspaceCard),
}

impl SelectionChunk {
    pub fn encode(&self) -> Result<Vec<u8>, CatalogError> {
        gzip(Vec::new(), self)
    }

    /// Store each library label once per frame. Only an available, matching
    /// single source can be reconstructed from the card's display identity.
    pub fn encode_compact(&self) -> Result<Vec<u8>, CatalogError> {
        self.compact_frame(Vec::new())
    }

    /// Prefix a continuing frame with its JSON position and a newline so the
    /// reader can fetch one frame ahead while inflating the ordinary gzip body.
    pub fn encode_with_continuation(&self) -> Result<Vec<u8>, CatalogError> {
        let mut prefix = Vec::new();
        if let Some(position) = self.0 {
            serde_json::to_writer(&mut prefix, &position)?;
            prefix.push(b'\n');
        }
        self.compact_frame(prefix)
    }

    fn compact_frame(&self, prefix: Vec<u8>) -> Result<Vec<u8>, CatalogError> {
        let mut libraries = Vec::new();
        let mut indices = HashMap::new();
        let rows: Vec<_> = self
            .1
            .iter()
            .map(|card| {
                let [source] = card.sources.as_slice() else {
                    return Leaf::Full(card);
                };
                if card.set.is_some()
                    || card.placeholder.is_some()
                    || source.library_id != card.library_id
                    || source.image_id != card.image_id
                    || !source.matches
                    || source.deleted
                    || source.unavailable.is_some()
                {
                    return Leaf::Full(card);
                }
                let library = (source.library_id.as_str(), source.library_name.as_str());
                let index = *indices.entry(library).or_insert_with(|| {
                    libraries.push(library);
                    libraries.len() - 1
                });
                Leaf::Single(
                    &card.id,
                    card.width,
                    card.height,
                    card.adult,
                    index,
                    &card.image_id,
                )
            })
            .collect();
        gzip(prefix, &(self.0, libraries, rows))
    }
}

fn gzip(output: Vec<u8>, frame: &impl Serialize) -> Result<Vec<u8>, CatalogError> {
    let mut encoder = flate2::write::GzEncoder::new(output, flate2::Compression::fast());
    let mut buffer = BufWriter::with_capacity(16 * 1024, &mut encoder);
    serde_json::to_writer(&mut buffer, frame)?;
    buffer.flush()?;
    drop(buffer);
    Ok(encoder.finish()?)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::workspace::WorkspaceSource;
    use serde_json::{Value, json};

    fn single() -> WorkspaceCard {
        WorkspaceCard {
            id: "bytes".into(),
            width: 23,
            height: 41,
            adult: true,
            placeholder: None,
            library_id: "a".into(),
            image_id: "row".into(),
            sources: vec![WorkspaceSource {
                library_id: "a".into(),
                library_name: "Artist".into(),
                image_id: "row".into(),
                unavailable: None,
                matches: true,
                deleted: false,
            }],
            set: None,
        }
    }

    fn read(bytes: Vec<u8>) -> Value {
        serde_json::from_reader(flate2::read::GzDecoder::new(bytes.as_slice())).unwrap()
    }

    #[test]
    fn reuses_library_labels_and_preserves_exceptional_leaves_and_the_legacy_frame() {
        let first = single();
        let mut second = first.clone();
        second.id = "more-bytes".into();
        let mut other = first.clone();
        other.library_id = "b".into();
        other.sources[0].library_id = "b".into();
        let mut shared = first.clone();
        shared.sources.push(other.sources[0].clone());
        let mut deleted = single();
        deleted.sources[0].deleted = true;
        let mut nonmatching = single();
        nonmatching.sources[0].matches = false;
        let mut foreign = single();
        foreign.sources[0].image_id = "other".into();
        let mut placeholder = single();
        placeholder.placeholder = Some("data:image/png;base64,example".into());
        let chunk = SelectionChunk(
            Some([3, 2]),
            vec![
                first,
                second,
                other,
                shared,
                deleted,
                nonmatching,
                foreign,
                placeholder,
            ],
        );
        let legacy = read(chunk.encode().unwrap());
        assert_eq!(legacy, json!([[3, 2], chunk.1]));
        let compact = chunk.encode_compact().unwrap();
        let prefixed = chunk.encode_with_continuation().unwrap();
        assert_eq!(prefixed.strip_prefix(b"[3,2]\n"), Some(compact.as_slice()));
        let finished = SelectionChunk(None, Vec::new());
        assert_eq!(
            finished.encode_with_continuation().unwrap(),
            finished.encode_compact().unwrap()
        );
        let packed = read(compact);
        assert_eq!(packed[0], legacy[0]);
        assert_eq!(packed[1], json!([["a", "Artist"], ["b", "Artist"]]));
        let rows = packed[2].as_array().unwrap();
        assert_eq!(rows[0], json!(["bytes", 23, 41, true, 0, "row"]));
        assert_eq!(rows[1], json!(["more-bytes", 23, 41, true, 0, "row"]));
        assert_eq!(rows[2], json!(["bytes", 23, 41, true, 1, "row"]));
        assert_eq!(rows[3..], legacy[1].as_array().unwrap()[3..]);
    }
}
