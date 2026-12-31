use std::fs;
use std::io::{self, Write as _};
use std::path::Path;

use serde::{Deserialize, Serialize};

const FILE_NAME: &str = "main-window.json";

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
struct NormalPosition {
    monitor: String,
    // Physical pixels relative to the work area, not the virtual desktop.
    offset: [i64; 2],
    scale: f64,
}

#[derive(Clone, Copy)]
pub(super) struct WorkArea<'a> {
    pub(super) monitor: &'a str,
    pub(super) origin: [i32; 2],
    pub(super) size: [u32; 2],
    pub(super) scale: f64,
}

#[derive(Clone, Debug, Default, Deserialize, PartialEq, Serialize)]
#[serde(default, rename_all = "camelCase")]
pub(super) struct Placement {
    pub(super) maximized: bool,
    pub(super) normal_size: Option<[f64; 2]>,
    normal_position: Option<NormalPosition>,
}

impl Placement {
    pub(super) fn open(dir: &Path) -> io::Result<Self> {
        let mut placement: Self = match fs::read(dir.join(FILE_NAME)) {
            Ok(bytes) => serde_json::from_slice(&bytes).unwrap_or_default(),
            Err(e) if e.kind() == io::ErrorKind::NotFound => Self::default(),
            Err(e) => return Err(e),
        };
        placement.normal_size = placement.normal_size.filter(|size| valid_size(*size));
        Ok(placement)
    }

    pub(super) fn save(self, dir: &Path) -> io::Result<()> {
        let path = dir.join(FILE_NAME);
        let tmp = path.with_extension("json.tmp");
        let bytes = serde_json::to_vec_pretty(&self).map_err(io::Error::other)?;
        let mut out = fs::File::create(&tmp)?;
        out.write_all(&bytes)?;
        out.sync_all()?;
        drop(out);
        fs::rename(tmp, path)
    }

    pub(super) fn observe(
        &mut self,
        maximized: bool,
        size: [f64; 2],
        position: Option<(WorkArea<'_>, [i32; 2])>,
    ) {
        // A transient empty frame cannot describe a new restore rectangle.
        if !valid_size(size) {
            return;
        }
        self.maximized = maximized;
        if maximized {
            return;
        }
        self.normal_size = Some(size);
        if let Some((work, position)) = position {
            self.normal_position = Some(NormalPosition {
                monitor: work.monitor.to_owned(),
                offset: [0, 1].map(|i| i64::from(position[i]) - i64::from(work.origin[i])),
                scale: work.scale,
            });
        }
    }

    pub(super) fn restore(&self, work: &WorkArea<'_>) -> Option<[i32; 2]> {
        let saved = self.normal_position.as_ref()?;
        let size = self.normal_size?;
        if saved.monitor != work.monitor
            || work.monitor.is_empty()
            || !valid_size([saved.scale, work.scale])
        {
            return None;
        }
        let mut position = work.origin;
        for i in 0..2 {
            let offset = (saved.offset[i] as f64 * (work.scale / saved.scale)).round();
            let extent = (size[i] * work.scale).round();
            if saved.offset[i] < 0
                || !offset.is_finite()
                || extent < 1.0
                || offset + extent > f64::from(work.size[i])
            {
                return None;
            }
            position[i] = position[i].checked_add_unsigned(offset as u32)?;
        }
        Some(position)
    }
}

fn valid_size([width, height]: [f64; 2]) -> bool {
    [width, height]
        .into_iter()
        .all(|value| value.is_finite() && value > 0.0)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn normal_position_tracks_work_area_and_dpi_and_requires_a_full_fit() {
        let mut placement = Placement::default();
        let mut work = WorkArea {
            monitor: "left",
            origin: [-1920, 40],
            size: [1920, 1040],
            scale: 1.5,
        };
        placement.observe(false, [950.0, 640.0], None);
        assert_eq!(placement.restore(&work), None);
        placement.observe(false, [950.0, 640.0], Some((work, [-1800, 130])));
        assert_eq!(placement.restore(&work), None); // bottom outside the work area
        work.size[1] = 1050;
        assert_eq!(placement.restore(&work), Some([-1800, 130]));
        work.origin = [1920, 0];
        work.scale = 1.0;
        assert_eq!(placement.restore(&work), Some([2000, 60]));
        work.monitor = "primary";
        assert_eq!(placement.restore(&work), None);
        work.monitor = "left";
        work.scale = 2.0;
        assert_eq!(placement.restore(&work), None);
        work.scale = 1.0;
        placement.observe(false, [950.0, 640.0], Some((work, [1919, 0])));
        assert_eq!(placement.restore(&work), None);
    }

    #[test]
    fn older_files_and_invalid_scales_keep_size_and_maximization_without_a_position() {
        let dir = tempfile::tempdir().unwrap();
        let work = WorkArea {
            monitor: "left",
            origin: [-1920, 0],
            size: [1920, 1080],
            scale: 1.0,
        };
        for input in [
            r#"{"maximized":true,"normalSize":[950,640]}"#,
            r#"{"maximized":true,"normalSize":[950,640],"normalPosition":{"monitor":"left","offset":[0,0],"scale":0}}"#,
        ] {
            fs::write(dir.path().join(FILE_NAME), input).unwrap();
            let placement = Placement::open(dir.path()).unwrap();
            assert!(placement.maximized);
            assert_eq!(placement.normal_size, Some([950.0, 640.0]));
            assert_eq!(placement.restore(&work), None);
        }
    }

    #[test]
    fn maximizing_keeps_the_normal_position_on_the_secondary_display() {
        let dir = tempfile::tempdir().unwrap();
        let input = serde_json::json!({
            "normalSize": [950, 640],
            "normalPosition": {"monitor": "left", "offset": [120, 90], "scale": 1.5}
        });
        fs::write(dir.path().join(FILE_NAME), input.to_string()).unwrap();
        let mut placement = Placement::open(dir.path()).unwrap();
        placement.observe(true, [1920.0, 1040.0], None);
        placement.save(dir.path()).unwrap();
        let saved: serde_json::Value =
            serde_json::from_slice(&fs::read(dir.path().join(FILE_NAME)).unwrap()).unwrap();
        assert_eq!(saved["normalPosition"], input["normalPosition"]);
    }

    #[test]
    fn maximized_window_reopens_maximized_with_its_last_normal_size() {
        let dir = tempfile::tempdir().unwrap();
        let mut placement = Placement::open(dir.path()).unwrap();
        assert_eq!(placement, Placement::default());

        placement.observe(false, [950.0, 640.0], None);
        placement.observe(true, [1920.0, 1040.0], None);
        placement.save(dir.path()).unwrap();

        let mut restored = Placement::open(dir.path()).unwrap();
        assert!(restored.maximized);
        assert_eq!(restored.normal_size, Some([950.0, 640.0]));

        restored.observe(false, [950.0, 640.0], None);
        restored.save(dir.path()).unwrap();

        assert!(!Placement::open(dir.path()).unwrap().maximized);
    }

    #[test]
    fn empty_frames_keep_the_last_complete_placement() {
        let work = WorkArea {
            monitor: "left",
            origin: [-1920, 0],
            size: [1920, 1080],
            scale: 1.0,
        };
        let mut placement = Placement::default();
        placement.observe(false, [950.0, 640.0], Some((work, [-1800, 90])));
        placement.observe(true, [1920.0, 1080.0], None);
        let before = placement.clone();
        placement.observe(false, [0.0, 0.0], Some((work, [0, 0])));
        assert_eq!(placement, before);
    }

    #[test]
    fn invalid_geometry_does_not_override_the_default_normal_size() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join(FILE_NAME);
        fs::write(&path, "not json").unwrap();
        assert_eq!(Placement::open(dir.path()).unwrap(), Placement::default());

        fs::write(&path, r#"{"maximized":true,"normalSize":[0,640]}"#).unwrap();
        let placement = Placement::open(dir.path()).unwrap();
        assert!(placement.maximized);
        assert_eq!(placement.normal_size, None);
    }
}
