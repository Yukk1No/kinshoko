"""Generate local inputs. No downloaded images, no library access."""
from pathlib import Path
from time import perf_counter
from statistics import median
import io
import sys
import numpy as np
from PIL import Image, features

root = Path(sys.argv[1])
root.mkdir(parents=True, exist_ok=True)
rng = np.random.default_rng(132)
shots = sorted(Path("design/prototype/main-window-material/shots").glob("*.webp"))
images = [Image.open(p).convert("RGB") for p in
          [Path("docs/readme/search.png"), Path("docs/readme/pin.jpg"), *shots[::3]]]
print("jpeg turbo", features.version_feature("libjpeg_turbo"), "bases", len(images))


def make(i, size):
    im = images[i % len(images)].resize(size, Image.Resampling.BICUBIC)
    data = np.array(im)
    data = np.roll(data, i * 13, axis=1)
    data[:size[1]//6, :size[0]//4] = rng.integers(0, 256, 3)
    if i % 4 == 0:
        data[::7] = 0
    if i % 4 == 1:
        data[:, ::11] = [245, 30, 50]
    return Image.fromarray(data)


def draft(path):
    b = path.read_bytes()
    for shrink in (False, True):
        times = []
        for _ in range(8):
            start = perf_counter()
            im = Image.open(io.BytesIO(b))
            if shrink:
                im.draft("RGB", (480, 270))
            im.load()
            times.append((perf_counter()-start)*1000)
        print(path.name, len(b), im.size, round(median(times), 3))
    assert im.size == (480, 270)
    im.save(path.with_suffix(".draft.png"))


for i in range(8):
    im = make(i, (3840, 2160))
    if i == 0:
        data = np.array(im).astype(np.int16)
        data += rng.integers(-12, 13, data.shape, dtype=np.int16)
        im = Image.fromarray(data.clip(0, 255).astype(np.uint8))
    path = root / f"large{i}.jpg"
    im.save(path, quality=94)
    draft(path)
    im.save(root / f"large{i}.png")

for i in range(1000):
    ext = "png" if i % 5 == 0 else "jpg"
    make(i, (768, 432)).save(root / f"wall{i}.{ext}", quality=90)
