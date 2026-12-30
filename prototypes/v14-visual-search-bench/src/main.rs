mod fidelity;
mod fixtures;
mod palette;
mod reference;
mod source;
use fixtures::*;
#[cfg(test)]
use image::GrayImage;
use reference::*;
use source::*;
mod bench;
fn main() {
    bench::run()
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn crop_recovers_parent_and_flat_query_abstains() {
        let bank: Vec<_> = (0..32).map(|i| extract(&scene(i))).collect();
        let index = Index::build(&bank);
        let query = transform(&scene(13), 13, "crop40");
        assert_eq!(
            index.search(&bank, &query, true).hits.first().map(|r| r.1),
            Some(13)
        );
        assert!(
            index
                .search(&bank, &GrayImage::new(200, 200), true)
                .hits
                .is_empty()
        );
    }
    #[test]
    fn reference_is_compact_and_self_matches() {
        let r = reference(&scene(7), 7);
        assert_eq!(std::mem::size_of_val(&r.spatial), 80);
        assert!((score(&r, &r) - 1.0).abs() < 1e-5);
    }
}

#[test]
fn reject_unrelated_geometry() {
    let bank: Vec<_> = (0..512).map(|id| extract(&scene(id))).collect();
    let index = Index::build(&bank);
    let mut false_positives = vec![];
    for i in 0..100 {
        let id = (i * 137 + 19) % bank.len();
        let result = index.search(&bank, &scene(100000 + id), true).hits;
        if !result.is_empty() {
            false_positives.push((id, result));
        }
    }
    assert!(false_positives.is_empty(), "{false_positives:?}");
}

#[test]
fn geometry_needs_distinct_positions_in_both_images() {
    let a = extract(&scene(29));
    assert!(verify(&a, &a) >= 8);
    let mut collapsed = a.clone();
    for p in &mut collapsed {
        p.x = 50;
        p.y = 60;
    }
    assert_eq!(verify(&a, &collapsed), 0);
    assert_eq!(verify(&collapsed, &a), 0);
}

#[test]
fn reference_renormalizes_missing_tags_and_excludes_query() {
    let a = reference(&scene(9), 9);
    let mut b = a.clone();
    b.tags = 0;
    assert!((score(&a, &b) - 1.0).abs() < 1e-5);
    b.tags = 1 << 45;
    assert!((score(&a, &b) - 0.7).abs() < 1e-5);
    let rows = vec![a.clone(); 55];
    let ids: Vec<_> = scan(&rows, 3).iter().map(|v| v.1.0).collect();
    assert_eq!(ids, (0..51).filter(|i| *i != 3).collect::<Vec<_>>());
}

#[test]
fn spatial_preserves_grid_location_and_gradient_axis() {
    let left = GrayImage::from_fn(64, 64, |x, _| image::Luma([if x < 14 { 255 } else { 0 }]));
    let top = image::imageops::rotate90(&left);
    let (x, y) = (spatial(&left), spatial(&top));
    assert_eq!((x[0], x[7], x[64], x[66]), (255, 0, 255, 0));
    assert_eq!((y[0], y[7], y[64], y[66]), (255, 255, 0, 255));
}
