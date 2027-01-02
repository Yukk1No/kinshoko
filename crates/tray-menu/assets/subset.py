"""Cut the tray menu's fonts out of the app's own (public/fonts). Run from the repo root:
`pip install fonttools brotli && python crates/tray-menu/assets/subset.py`

han.txt lists every Chinese character the menu can show; a test in src-tauri compares it with the labels.
"""
from pathlib import Path
from fontTools.subset import Options, Subsetter
from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont

HERE = Path(__file__).parent
FONTS = HERE.parents[2] / "public/fonts"
LATIN = "".join(map(chr, range(0x20, 0x7F))) + "–—…’+−←↑→↓"


def cut(font, text, family, style, weight, out, hinting):
    options = Options()
    options.hinting = hinting
    options.layout_features = ["kern", "ccmp", "locl", "mark", "calt", "tnum"]
    options.name_IDs = [0, 13, 14]
    options.notdef_outline = True
    s = Subsetter(options)
    s.populate(text=text)
    s.subset(font)
    font["OS/2"].usWeightClass = weight
    names = font["name"]
    for i, v in {1: family, 2: "Regular", 3: f"{family} {style}", 4: f"{family} {style}", 6: f"{family}-{style}".replace(" ", ""), 16: family, 17: style}.items():
        names.setName(v, i, 3, 1, 0x409)
    font.flavor = None
    font.save(HERE / out)
    print(out, (HERE / out).stat().st_size)


for style, weight in (("Regular", 400), ("Medium", 500)):
    cut(TTFont(FONTS / f"Inter-{style}-hinted.woff2"), LATIN, "Kinshoko Menu Latin", style, weight, f"latin-{weight}.ttf", True)
han = TTFont(FONTS / "SourceHanSansSC-VF.ttf.woff2")
chars = (HERE / "han.txt").read_text("utf-8").strip()
pre = Subsetter(Options())
pre.populate(text=chars)
pre.subset(han)
cut(instantiateVariableFont(han, {"wght": 500}), chars, "Kinshoko Menu Han", "Medium", 500, "han-500.ttf", False)
