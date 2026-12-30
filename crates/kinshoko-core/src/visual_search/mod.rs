//! Indexing and retrieval over an already authorized, content-deduplicated page snapshot.
//! Callers supply upright SDR luma and recheck visibility before publishing hits.
mod cache;
mod indexer;
pub use cache::{Cache, CacheUnavailable, Features, Key, Rows};
pub use indexer::{Cancel, Progress};
pub mod session;
pub mod similar_ref;
pub mod source_match;
#[cfg(test)]
mod tests;

use sha2::{Digest, Sha256};

// The versioned domain fixes the sampling policy and record layout. A miss
// (including a stale source or damaged record) means recompute from pixels.
fn proof(domain: &[u8], sha: &[u8; 32], payload: &[u8]) -> [u8; 32] {
    Sha256::new()
        .chain_update(domain)
        .chain_update(sha)
        .chain_update(payload)
        .finalize()
        .into()
}

fn checked<'a>(domain: &[u8], sha: &[u8; 32], bytes: &'a [u8]) -> Option<&'a [u8]> {
    let (payload, digest) = bytes.split_at_checked(bytes.len().checked_sub(32)?)?;
    (digest == proof(domain, sha, payload)).then_some(payload)
}

/// Decode once on a worker using the shared memory budget, colour policy and
/// orientation. Unsupported, over-budget or nonopaque samples are ineligible.
pub fn sample(bytes: &[u8]) -> Option<image::GrayImage> {
    use crate::fidelity::{inspect::inspect, profiles::srgb_oetf, render::colour_sample};
    let inspection = inspect(bytes).ok()??;
    let pixels = colour_sample(bytes, &inspection, 480).ok()?.average;
    let mut luma = Vec::with_capacity(pixels.len() / 4);
    for pixel in pixels.pixels() {
        let [r, g, b, alpha] = pixel.0;
        if alpha < 1.0 - 1e-5 {
            return None;
        }
        let y = 0.2126 * srgb_oetf(r) + 0.7152 * srgb_oetf(g) + 0.0722 * srgb_oetf(b);
        luma.push((255.0 * y).round() as u8);
    }
    image::GrayImage::from_raw(pixels.width(), pixels.height(), luma)
}
