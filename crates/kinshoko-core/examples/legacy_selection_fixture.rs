use kinshoko_core::workspace::{SelectionChunk, WorkspaceCard, WorkspaceSource};

fn leaf(id: &str, library: &str, width: u32, adult: bool) -> WorkspaceCard {
    let source = WorkspaceSource {
        library_id: library.into(),
        library_name: format!("Library {library}"),
        image_id: format!("source-{id}"),
        unavailable: None,
        matches: true,
        deleted: false,
    };
    WorkspaceCard {
        id: id.into(), width, height: 27, placeholder: None, adult,
        library_id: source.library_id.clone(), image_id: source.image_id.clone(),
        sources: vec![source], set: None,
    }
}

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let mut shared = leaf("shared", "L2", 31, true);
    let mut duplicate = leaf("other", "L1", 31, false).sources.remove(0);
    duplicate.matches = false;
    duplicate.deleted = true;
    shared.sources.push(duplicate);
    std::fs::create_dir("legacy-frames")?;
    for (name, frame) in [
        ("empty", SelectionChunk(None, vec![])),
        ("first", SelectionChunk(Some([2, 1]), vec![leaf("cover", "L1", 13, false), shared])),
        ("last", SelectionChunk(None, vec![leaf("last", "L2", 19, false)])),
    ] {
        std::fs::write(format!("legacy-frames/{name}.gz"), frame.encode()?)?;
    }
    Ok(())
}
