"""Run only in the disposable tree made by prepare.py. Compare original assertions."""
import sys
from pathlib import Path

root = Path(sys.argv[1])
p = root / "crates/kinshoko-core/src/library/palette"
assert not (root / ".git").exists() and (p / "fast.rs").exists()
source = (p / "tests.rs").read_text()
for name in ["thumb192", "thumb384", "grid48", "exact192"]:
    if name.startswith("thumb"):
        body = f"""
        let Ok(thumb) = crate::fidelity::render_sdr(bytes, {name[5:]}, crate::fidelity::DEFAULT_DOWNSCALE) else {{
            return super::extract_palette(bytes);
        }};
        super::extract_palette(&thumb.bytes)
        """
    else:
        body = f"""
        let Ok(Some(inspection)) = inspect(bytes) else {{ return super::extract_palette(bytes) }};
        let Ok(sample) = colour_sample(bytes, &inspection, {48 if name=='grid48' else 192}) else {{
            return super::extract_palette(bytes);
        }};
        Ok(fast::extract(&sample))
        """
    (p / (name + ".rs")).write_text(source + """
fn extract_palette(bytes: &[u8]) -> Result<ImagePalette, PaletteError> {
""" + body + "}\n")
    with (p / "mod.rs").open("a") as output:
        output.write(f"\n#[cfg(test)]\nmod {name};\n")
