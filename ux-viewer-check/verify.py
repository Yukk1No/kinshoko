"""核验原始 PNG、稳定色卡、标题边界、键盘回程与命令。只读输入，结果送标准输出。"""
import hashlib
import json
import math
from pathlib import Path

import numpy as np
from PIL import Image

root = Path(__file__).resolve().parent
old = root.parent / "ux-viewer"
summary = {"cases": {}, "palette": {}, "photos": {}}
files = set()
sources = {}
versions = set()
commands = set()


def read(folder, name):
    data = json.loads((root / folder / (name + ".json")).read_text(encoding="utf-8"))
    if name in ("file", "sub", "sparse"):
        data["captures"] = []
        for lang in ("cn", "en"):
            path = root / folder / f"{name}-{lang}.json"
            data["captures"].extend(json.loads(path.read_text(encoding="utf-8")))
    assert all(v == [] for v in data["diagnostics"].values()), (folder, name)
    versions.add(data["browser"])
    assert sources.setdefault(data["phase"], data["source"]) == data["source"]
    for entry in data["calls"]:
        assert not entry["missing"]
        commands.update(entry["commands"])
    for item in data["captures"]:
        if "png" not in item:
            continue
        path = root / folder / (item["id"] + ".png")
        assert hashlib.sha256(path.read_bytes()).hexdigest() == item["png"], path
        with Image.open(path) as im:
            assert im.format == "PNG" and im.size == tuple(2 * w for w in item["viewport"]), path
        files.add(path)
    return data


def rgb(folder, key):
    with Image.open(root / folder / (key + ".png")) as im:
        return np.array(im.convert("RGB"))


def count(a, b):
    assert a.shape == b.shape
    return int(np.any(a != b, axis=2).sum())


def differences(left, right, a, b):
    name = a["id"]
    image1, image2 = rgb(left, name), rgb(right, name)
    diff = np.any(image1 != image2, axis=2)
    n = int(diff.sum())
    # 仅剔除两个标题文字框的并集，取整到设备像素。导航、末页提示和图像全部参与核验。
    for title in [a["titleBox"], b["titleBox"]]:
        if title and title[2] > 1:
            x, y, w, h = title
            diff[math.floor(2*y):math.ceil(2*(y+h)), math.floor(2*x):math.ceil(2*(x+w))] = False
    extra = int(diff.sum())
    if name == "details-640-cn":
        # 首轮看见两处 SVG 笔画有差，保留全部差异计数。只允许落在实测图标内，另用顺序实验验证。
        observed = read("order/after", "measurement")["icons"]["resize-first"]
        for icon in observed:
            if icon.get("name") in ("看明度", "在 pixiv 打开"):
                x, y, w, h = [2 * n for n in icon["box"]]
                diff[y:y+h, x:x+w] = False
    if diff.any():
        ys, xs = np.where(diff)
        raise AssertionError((name, extra, int(xs.min()), int(ys.min()), int(xs.max()), int(ys.max())))
    return {"diffPixels": n, "outsideTitle": extra}


def compare(a, b):
    assert a["id"] == b["id"]
    ignore = {"titleBox", "head", "suffix", "tail", "png", "accessibility"}
    for key in (set(a) | set(b)) - ignore:
        assert a.get(key) == b.get(key), (a["id"], key, a.get(key), b.get(key))
    if "accessibility" in b:
        assert "".join(b["title"].split()) in "".join(b["accessibility"].split()), b["id"]
    if b.get("tip"):
        assert b["tip"] == b["title"]
    if b.get("tail") and b["titleBox"][2] > 1:
        x, _, w, _ = b["titleBox"]
        tx, _, tw, _ = b["tail"]
        assert tx >= x and tx + tw <= x + w + 0.01, b["id"]
        assert b["head"][2] == 0 or b["head"][2] >= 24, b["id"]
        assert b["title"].endswith(b["suffix"])


def same_inputs(a, b):
    for key in a["inputs"].keys() & b["inputs"].keys():
        assert a["inputs"][key] == b["inputs"][key], key
    for first, second in zip(a["calls"], b["calls"], strict=True):
        for k in ("case", "commands", "edits", "missing"):
            assert first[k] == second[k], (k, first["case"], second["case"])
    for key in ("restored", "returns"):
        assert a.get(key) == b.get(key)


for group in ("file", "sub", "sparse", "capture", "errors", "undo", "return"):
    base, changed = [read(folder, group) for folder in ("before", "after")]
    same_inputs(base, changed)
    items = changed["captures"]
    summary["cases"][group] = {
        "states": len(items), "pngPairs": sum("png" in i for i in items),
        "fullTips": sum("tip" in i for i in items),
        "focus": changed.get("restored", changed.get("returns")),
    }
    for a, b in zip(base["captures"], items, strict=True):
        compare(a, b)
        if "png" in a:
            summary["photos"][a["id"]] = differences("before", "after", a, b)


def lookup(data, key):
    return next(i for i in data["captures"] if i["id"] == key)


runs = {key: read("palette/" + key, "measurement") for key in ("a", "b", "seek", "final")}
for run in runs.values():
    same_inputs(runs["a"], run)
    for pair in run["transitions"].values():
        assert [e["event"] for e in pair["events"]] == ["transitionrun", "transitionend"]
        assert pair["events"][-1]["opacity"] == "1"

for key in ("07-details", "18-info"):
    a, b, seek, final = [lookup(run, key) for run in runs.values()]
    compare(a, final)
    for other in (a, b, seek, final):
        assert other["palette"] == a["palette"]
        assert other["pointer"] == a["pointer"]
        assert other["palette"]["opacity"] == 1 and not other["palette"]["running"]
        assert other["natural"] == [2400, 1600]
    assert a["png"] == b["png"] == seek["png"]
    for run in runs.values():
        url = a["url"].split("?")[0]
        assert run["inputs"][url] == runs["a"]["inputs"][url]
    x, y, w, h = [2 * v for v in a["palette"]["box"]]

    def crop(folder, image):
        return rgb(folder, image)[y:y+h, x:x+w]

    stable = crop("palette/a", key)
    result = {
        "boxDpr2": [x, y, w, h],
        "stableRgba": a["palette"]["rgba"],
        "baselineRepeatWhole": count(rgb("palette/a", key), rgb("palette/b", key)),
        "baselineFinalPalette": count(stable, crop("palette/final", key)),
        "baselineFinalWindow": differences("palette/a", "palette/final", a, final),
        "replay": {},
    }
    assert result["baselineFinalPalette"] == 0
    bg = stable[0, 0].astype(float)
    target = stable - bg
    old_pair, replay_pair = [], []
    for phase in ("before", "after"):
        saved = crop(old / phase, key)
        replay = crop("palette/seek", key + "-" + phase)
        old_pair.append(saved)
        replay_pair.append(replay)
        frame = lookup(runs["seek"], key + "-" + phase)
        assert frame["palette"]["rgba"] == a["palette"]["rgba"] and frame["pointer"] == a["pointer"]
        assert frame["title"] == a["title"] and frame["titleBox"] == a["titleBox"]
        assert count(saved, replay) == 0
        result["replay"][phase] = {
            "fit": round(float(((saved-bg)*target).sum() / (target*target).sum()), 6),
            "ms": round(frame["timeMs"], 4),
            "opacity": frame["palette"]["opacity"],
            "oldVsReplayPalette": count(saved, replay),
        }
    result["oldDifference"] = count(*old_pair)
    result["replayedWithoutTitleChange"] = count(*replay_pair)
    assert result["oldDifference"] == result["replayedWithoutTitleChange"] > 0
    summary["palette"][key] = result

# 在不改任何源码的同一次运行里重现 640 窗口的两种图标栅格。
order = {phase: read("order/" + phase, "measurement") for phase in ("before", "after")}
same_inputs(order["before"], order["after"])
order_images = set()
for a, b in zip(order["before"]["captures"], order["after"]["captures"], strict=True):
    compare(a, b)
    assert a["png"] == b["png"], a["id"]
    assert order["before"]["icons"][a["id"]] == order["after"]["icons"][b["id"]]
    order_images.add(a["png"])
for phase in ("before", "after"):
    selected = lookup(read(phase, "sub"), "details-640-cn")
    assert selected["png"] in order_images
    assert selected["palette"] == order[phase]["captures"][0]["palette"]
for directory in ("repeat1", "repeat2"):
    repeat = lookup(read(directory, "measurement"), "details-640-cn")
    assert repeat["png"] in order_images
summary["detail640"] = {
    "sameOrderWholeWindow": {row["id"]: 0 for row in order["after"]["captures"]},
    "withinEachVersion": {k: count(rgb("order/" + k, "open-first"), rgb("order/" + k, "resize-first"))
                          for k in ("before", "after")},
    "firstPassWholeWindow": summary["photos"]["details-640-cn"]["diffPixels"],
}
assert files == set(root.rglob("*.png"))
summary["pngFiles"] = len(files)
summary["statesPerPhase"] = sum(group["states"] for group in summary["cases"].values())
summary["sourceSha256"] = sources
summary["chromium"] = sorted(versions)
summary["commands"] = sorted(commands)
print(json.dumps(summary, ensure_ascii=False, indent=2))
