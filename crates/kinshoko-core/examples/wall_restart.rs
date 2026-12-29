//! Open the same real workspace four times, dropping every in-memory index between opens.
use kinshoko_core::DeviceLibraries;
use kinshoko_core::tag_catalog::TagCatalog;
use kinshoko_core::workspace::{Workspace, WorkspaceQuery};
use std::error::Error;
use std::time::Instant;

fn main() -> Result<(), Box<dyn Error>> {
    use sha2::{Digest, Sha256};

    let root = std::env::args_os().nth(1).ok_or("missing fixture path")?;
    let app = std::path::Path::new(&root).join("app");
    let q = WorkspaceQuery {
        scope: Default::default(),
        conditions: Default::default(),
        cursor: None,
        limit: 35,
        known_placeholders: vec![],
        stack_sets: true,
        ..Default::default()
    };
    let mut previous = None;
    for label in ["initial", "restart_1", "restart_2", "restart_3"] {
        let device = DeviceLibraries::open(&app)?;
        let mut catalog = TagCatalog::open(&app)?;
        let mut workspace = Workspace::open(&app)?;
        let started = Instant::now();
        workspace.status(&device, &mut catalog, true)?;
        let snapshot = started.elapsed();
        let page = workspace.browse(&device, &mut catalog, &q, true)?;
        let payload = serde_json::to_vec(&page)?;
        println!(
            "{label}: snapshot_ms={:.3} first_page_ms={:.3} bytes={} page_sha256={:x} order_builds={}",
            snapshot.as_secs_f64() * 1000.0,
            started.elapsed().as_secs_f64() * 1000.0,
            payload.len(),
            Sha256::digest(&payload),
            workspace.browse_builds()
        );
        assert_eq!(page.images, Some(100_000));
        if let Some(prev) = previous.as_ref() {
            assert_eq!(prev, &payload);
        }
        previous = Some(payload);
    }
    Ok(())
}
