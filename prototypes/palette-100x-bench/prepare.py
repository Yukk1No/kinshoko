"""Instrument a disposable git archive. Never rewrite a checkout."""
import shutil
import subprocess
import sys
from pathlib import Path

here = Path(__file__).resolve().parent
dst = Path(sys.argv[1]).resolve()
dst.mkdir()  # refuse existing trees
archive = subprocess.Popen(["git", "archive", "bf21cfbd"], stdout=subprocess.PIPE)
subprocess.run(["tar", "-x", "-C", dst], stdin=archive.stdout, check=True)
assert archive.wait() == 0
core = dst / "crates/kinshoko-core"
src = core / "src"


def edit(file, old, new):
    path = src / (file + ".rs")
    code = path.read_text()
    assert code.count(old) == 1, (file, old)
    path.write_text(code.replace(old, new))


def wrap(file, index, expr):
    edit(file, expr, f"crate::meter::timed({index}, || {expr})")


def append(file, text):
    with file.open("a") as output:
        output.write("\n" + text + "\n")


shutil.copy(here / "meter.rs", src)
append(src / "lib.rs", "pub mod meter;")
d = "library/thumbnail/derivative"
edit(d, "let mut file = std::fs::File::open(path)?;",
     "let start = std::time::Instant::now(); let mut file = std::fs::File::open(path)?;")
edit(d, "if bytes.len() != capacity", "crate::meter::add(0,start); if bytes.len() != capacity")
wrap(d, 1, "Sha256::digest(&bytes)")
wrap("palette_cache", 2, "Sha256::digest(original)")
edit("fidelity/render/decode", "decode_first_frame(bytes, inspection)?,\n        inspection",
     "crate::meter::timed(3, || decode_first_frame(bytes, inspection))?,\n        inspection")
s = "fidelity/render/sample"
wrap(s, 4, "decode_linear(bytes, inspection, &working)")
wrap(s, 13, "budget::reserve_render(required, None)")
edit(s, "let clamp = |mut image:", """crate::meter::timed(5, || from_frame(&upright, (tw, th)))
}

pub(crate) fn from_frame(upright: &Rgba32FImage, (tw, th): (u32, u32)) -> Result<ColourSample, String> {
    let clamp = |mut image:""")
edit(s, "clamp(upright);", "clamp(upright.clone());")
edit(s, "fn fit_within(", "pub(crate) fn fit_within(")
append(src / "fidelity/render/mod.rs", "pub(crate) use sample::{from_frame, fit_within};")
p = "library/palette/"
wrap(p+"extract", 14, "Pixels::new(sample)")
wrap(p+"extract", 15, "extra_vivid(&kept, &cells, enough)")
edit(p+"mod", "Ok(extract::extract(&sample))", """Ok(crate::meter::timed(6, || {
        if crate::meter::FAST.load(std::sync::atomic::Ordering::Relaxed) == 1 {
            fast::extract(&sample)
        } else { extract::extract(&sample) }
    }))""")
fast = src / (p + "fast.rs")
fast.write_text((src / (p+"extract.rs")).read_text().split("#[cfg(test)]")[0])
# For the mixed mask, accept only an unambiguous upper/lower bound;
# evaluate the original hypot at every borderline.
edit(p+"fast", "separation(Oklab::from_linear(split(point).0), pixel.lab) >= APART",
     """let other = Oklab::from_linear(split(point).0);
                let lab = pixel.lab;
                let sum = (lab.l-other.l).abs() + 1.5*((lab.a-other.a).abs()+(lab.b-other.b).abs());
                sum >= APART * 0.99 && separation(other, lab) >= APART""")
edit(p+"fast", "let chroma = (x.a - y.a).hypot", """if (x.a-y.a).abs() > SHADE || (x.b-y.b).abs() > SHADE || (x.l-y.l).abs() > 2.0*SHADE {
        return false;
    }
    let chroma = (x.a - y.a).hypot""")
edit(p+"fast", "pixel.alpha >= SOLID_ALPHA && separation(pixel.lab, lab) <= reach",
     """if pixel.alpha < SOLID_ALPHA { return false; }
        let bound = (pixel.lab.l-lab.l).abs() + 1.5*((pixel.lab.a-lab.a).abs() + (pixel.lab.b-lab.b).abs());
        bound < reach * 0.99 || separation(pixel.lab, lab) <= reach""")
edit(p+"fast", "pixels.block(index).filter(alike).count() < SOLID",
     "pixels.block(index).filter(alike).take(SOLID).count() < SOLID")
fast.write_text(fast.read_text().replace("Oklab::from_rgb(rgb)", "fast_rgb(rgb)"))
append(fast, """fn fast_rgb(rgb: [u8;3]) -> Oklab {
    use crate::fidelity::profiles::srgb_eotf;
    static LUT: std::sync::LazyLock<[f32;256]> = std::sync::LazyLock::new(||
        std::array::from_fn(|i| srgb_eotf(i as f32 / 255.0)));
    Oklab::from_linear(rgb.map(|v| LUT[v as usize]))
}""")
append(src / (p+"mod.rs"), "mod fast;\n" + (here / "quality.rs").read_text())
append(src / "library/mod.rs", "pub use palette::compare;")
fill = "session/palettes"
wrap(fill, 7, "cache.write(&cards, || false)")
wrap(fill, 8, "self.original(source)")
wrap(fill, 9, "self.publish(batch, report)")
wrap(fill, 10, "lock(&self.palettes.cache)")
wrap("session", 11, "mutex.lock().unwrap_or_else(|e| e.into_inner())")
wrap(fill, 12, "VisibilityPermit::enter_unless_cancelled(self.session, self.cancel)")
edit(fill, """let mut batch = Vec::with_capacity(PALETTE_FILL_BATCH);
            for missing in missing.by_ref().take(PALETTE_FILL_BATCH) {
                let outcome = self.process(&missing)?;
                batch.push(Processed { missing, outcome });
            }""", """let size = crate::meter::BATCH.load(Ordering::Relaxed);
            let workers = crate::meter::WORKERS.load(Ordering::Relaxed);
            let items: Vec<_> = missing.by_ref().take(size).collect();
            let prepare = |missing| {
                let outcome = self.process(&missing)?;
                Ok::<_, Halt>(Processed { missing, outcome })
            };
            let batch = if workers == 1 {
                items.into_iter().map(prepare).collect::<Result<Vec<_>,_>>()?
            } else {
                std::thread::scope(|scope| {
                    let mut lanes: Vec<Vec<_>> = (0..workers).map(|_| Vec::new()).collect();
                    for (i,item) in items.into_iter().enumerate() {
                        lanes[i%workers].push((i,item));
                    }
                    let jobs: Vec<_> = lanes.into_iter().map(|lane| scope.spawn(move ||
                        lane.into_iter().map(|(i,item)| prepare(item).map(|p| (i,p)))
                            .collect::<Result<Vec<_>,_>>())).collect();
                    let mut ordered = Vec::new();
                    for job in jobs { ordered.extend(job.join().unwrap()?); }
                    ordered.sort_unstable_by_key(|(i,_)| *i);
                    Ok::<_, Halt>(ordered.into_iter().map(|(_,p)| p).collect())
                })?
            };""")
append(core/"Cargo.toml", '[[test]]\nname="measure"\npath="tests/measure.rs"')
fixture = (core/"tests/palette_fill.rs").read_text().split("fn original(library:")[0]
(core/"tests/measure.rs").write_text("#![allow(dead_code,unused_imports)]\n" + fixture +
                                    (here/"measure.rs").read_text())
