"""32x18 scheduling fixtures for the native session probe."""
from pathlib import Path
import sys
from PIL import Image

root = Path(sys.argv[1])
root.mkdir()
for i in range(1000):
    im = Image.new("RGB",(32,18),(i%256,(i//256)*55,128))
    im.putpixel((1,1),(i%256,i//256,12))
    if i%5:
        im.save(root/f"wall{i}.jpg",quality=95,comment=str(i).encode())
    else:
        im.save(root/f"wall{i}.png")
assert len({p.read_bytes() for p in root.iterdir()}) == 1000
