"""Build the production extractor, codec and scorer without GUI or third-party crates.
For a separate sRGB microbenchmark only. Input: RGB8, already decoded by Pillow.
"""
import sys
from pathlib import Path
import subprocess

here = Path(__file__).resolve().parent
core = Path(sys.argv[1]) / "crates/kinshoko-core/src"
src = core / "library/palette"
out = core.parents[2] / "micro"
out.mkdir()
for name in ["codec", "oklab", "query", "grouped", "spread", "extract", "fast"]:
    code = (src / (name + ".rs")).read_text()
    code = code.replace(", Serialize, Deserialize, TS", "")
    code = "\n".join(line for line in code.splitlines()
                     if not line.startswith(("use serde", "use ts_rs", "#[serde", "#[ts(")))
    (out / (name + ".rs")).write_text(code.replace("image::Rgba", "crate::Rgba"))
mod = (src / "mod.rs").read_text()
profiles = (core / "fidelity/profiles.rs").read_text()
transfer = profiles[profiles.index("pub(crate) fn srgb_eotf"):profiles.index("pub(crate) fn linear_of")]
quality = (here / "quality.rs").read_text()
code = (mod[mod.index("mod codec;"):mod.index("use crate::fidelity::budget")] +
        mod[mod.index("use oklab::Oklab;"):mod.index("pub enum PaletteError")].rsplit("#[derive",1)[0] +
        mod[mod.index("fn separation("):mod.index("#[cfg(test)]")] +
        quality[quality.index("fn contrast("):quality.index("pub fn compare(")])
(out / "main.rs").write_text(code + """
mod fast;
mod meter;
mod fidelity {
    pub mod profiles {
""" + transfer.rsplit("///",1)[0] + """
    }
    pub mod render {
        pub struct ColourSample {
            pub average: crate::Plane,
            pub points: crate::Plane,
        }
    }
}
""" + (here/"micro.rs").read_text())
(out/"meter.rs").write_text((here/"meter.rs").read_text())
subprocess.run(["rustc", "--edition=2024", "-O", "-A", "warnings", "main.rs"], cwd=out, check=True)
