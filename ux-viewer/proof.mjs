import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync, readdirSync, mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import assert from "node:assert/strict";
process.chdir(fileURLToPath(new URL(".", import.meta.url)));
const phases = ["before", "after"];
const names = (dir) =>
  readdirSync(dir)
    .filter((file) => file.endsWith(".png"))
    .sort();
const files = names("before");
assert.deepEqual(files, names("after"));
const byId = Object.fromEntries(files.map((f) => [parseInt(f), f]));
const read = (phase, group) => JSON.parse(readFileSync(phase + "/" + group + ".json", "utf8"));
const groups = ["sub", "library", "capture", "errors", "extra", "empty"];
function load(phase) {
  const states = {};
  for (const group of [...groups, "edges"]) {
    const data = read(phase, group);
    for (const key of ["missing", "outside", "errors", "console", "pageErrors", "consoleTypes"])
      assert.deepEqual(data[key] || [], [], phase + " " + group + " " + key);
    for (const x of data.results || []) states[x.id] = x;
    for (const x of data.checks || []) if (x.id) states[x.id] = { viewport: [x.width, 560], navigation: x.nav };
  }
  states["46-capture-decode"] = { viewport: [1000, 620] };
  return states;
}
const [old, now] = phases.map(load);
const mismatches = [];
for (const [id, state] of Object.entries(old)) {
  const next = now[id];
  assert(next, id);
  for (const key of [
    "viewport",
    "theme",
    "view",
    "stage",
    "navigation",
    "zoom",
    "counter",
    "focus",
    "image",
    "wallY",
    "inspector",
    "idle",
    "title",
    "tip",
    "alert",
    "menu",
  ]) {
    if (JSON.stringify(state[key]) !== JSON.stringify(next[key])) mismatches.push([id, key, state[key], next[key]]);
  }
}
assert.deepEqual(mismatches, []);
const matrix = phases.map((p) => read(p, "edges").checks);
for (const [i, test] of matrix[1].entries()) {
  const ref = matrix[0][i];
  for (const k of ["width", "lang", "ord", "nav", "boundary", "scrollX", "visible"])
    assert.deepEqual(test[k], ref[k], k + " " + i);
  if (test.visible) assert(test.fits);
}
const crops = {
  2: "954x112+112+16",
  3: "954x234+112+16",
  5: "954x112+112+16",
  6: "954x112+112+16",
  7: "770x112+112+16",
  8: "1152x388+112+16",
  9: "640x112+112+16",
  10: "640x112+112+16",
  11: "954x112+112+16",
  15: "454x204+1664+16",
  18: "980x112+624+16",
  19: "1600x112+624+16",
  42: "660x112+112+16",
  43: "660x112+112+16",
  44: "1032x112+112+16",
  45: "1032x112+112+16",
  46: "680x316+624+16",
};
const titleShots = [2, 4, 5, 6, 7, 9, 10, 11, 14, 18, 42, 43, 44, 45];
const labels = {
  1: "订阅托盘",
  2: "作品第二页与全墙第五张",
  3: "悬停看完整作品名",
  4: "滚轮放大",
  5: "向前翻到第一页",
  6: "停手后",
  7: "展开详情",
  8: "最小窗与详情",
  9: "最小窗第二页",
  10: "最小窗第三页",
  11: "翻至最后一张",
  12: "返回托盘第三格",
  13: "日间图片墙",
  14: "适应窗口",
  15: "倍率按钮提示",
  16: "原始像素",
  17: "保留放大比例翻入图集",
  18: "文件名与详情核对",
  19: "停手时保留观察标记",
  20: "只看画时移到顶边",
  21: "框选局部",
  22: "回到图集外下一格",
  23: "更多工具",
  24: "缩放子菜单",
  25: "截图预览",
  26: "截图原始像素与水平翻转",
  27: "最小窗截图",
  28: "侧栏收起后返焦",
  29: "暂挂显示图请求",
  30: "图库读取失败",
  31: "重试恢复",
  33: "订阅原图失败",
  34: "订阅重试恢复",
  35: "有滚动的图片墙",
  36: "键盘聚焦返回按钮",
  37: "返焦与滚动位置",
  38: "从托盘打开后双击",
  40: "回到图集当前页",
  41: "空图库",
  42: "窄窗与详情",
  43: "英文窄窗",
  44: "中文末页",
  45: "英文末页",
  46: "截图原图解码失败",
};
const im = (...args) => execFileSync("convert", ["-limit", "thread", "1", ...args], { maxBuffer: 32 * 1024 * 1024 });
const hashes = {};
const comparisons = [];
const html = [];
for (const phase of phases) mkdirSync("crops/" + phase, { recursive: true });
for (const f of files) {
  const id = parseInt(f),
    key = f.slice(0, -4);
  const [w, h] = old[key].viewport.map((n) => 2 * n);
  const thumbs = [];
  const rgb = [];
  for (const phase of phases) {
    const src = phase + "/" + f;
    const bytes = readFileSync(src);
    assert.equal(bytes.readUInt32BE(16), w, src);
    assert.equal(bytes.readUInt32BE(20), h, src);
    hashes[src] = createHash("sha256").update(bytes).digest("hex");
    const thumbnail = im(src, "-resize", "520x>", "-strip", "-quality", "84", "webp:-");
    thumbs.push(
      '<a href="' +
        src +
        '"><b>' +
        (phase === "before" ? "基线" : "原型") +
        " · " +
        w +
        " × " +
        h +
        '</b><img alt="' +
        labels[id] +
        '" loading="lazy" src="data:image/webp;base64,' +
        thumbnail.toString("base64") +
        '"></a>',
    );
    if (crops[id]) im(src, "-crop", crops[id], "+repage", "-strip", "crops/" + src);
    if (titleShots.includes(id)) rgb.push(im(src, "-depth", "8", "rgb:-"));
  }
  if (rgb.length) {
    assert.equal(rgb[0].length, w * h * 3);
    assert.equal(rgb[1].length, w * h * 3);
    const paletteBounds = id === 7 ? [1440, 340, 2040, 472] : id === 18 ? [2240, 348, 2840, 480] : null;
    const nameArea = id === 18 || id === 14 ? [716, 50, id === 14 ? 1618 : 1280, 96] : [204, 50, 764, 96];
    let inName = 0,
      inPalette = 0,
      elsewhere = 0;
    let left = w,
      top = h,
      right = -1,
      bottom = -1,
      count = 0;
    for (let i = 0, j = 0; i < rgb[0].length; i += 3, j++) {
      if (rgb[0][i] === rgb[1][i] && rgb[0][i + 1] === rgb[1][i + 1] && rgb[0][i + 2] === rgb[1][i + 2]) continue;
      count++;
      const x = j % w,
        y = Math.floor(j / w);
      if (x >= nameArea[0] && y >= nameArea[1] && x < nameArea[2] && y < nameArea[3]) inName++;
      else if (
        paletteBounds &&
        x >= paletteBounds[0] &&
        y >= paletteBounds[1] &&
        x < paletteBounds[2] &&
        y < paletteBounds[3]
      )
        inPalette++;
      else elsewhere++;
      left = Math.min(left, x);
      top = Math.min(top, y);
      right = Math.max(right, x);
      bottom = Math.max(bottom, y);
    }
    comparisons.push({
      key,
      count,
      inName,
      inPalette,
      elsewhere,
      nameArea,
      paletteBounds,
      bbox: count ? [left, top, right, bottom] : null,
    });
  }
  const links = crops[id]
    ? '<p><a href="crops/before/' + f + '">改前局部</a>　<a href="crops/after/' + f + '">改后局部</a></p>'
    : "";
  html.push(
    '<section id="s' +
      id +
      '"><h2>' +
      f.slice(0, 2) +
      "　" +
      labels[id] +
      "</h2><div>" +
      thumbs.join("") +
      "</div>" +
      links +
      "</section>",
  );
}
const doc =
  '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Kinshoko · 独立查看器原图索引</title><style>body{max-width:1072px;margin:auto;padding:32px 16px 80px;background:#faf8f4;color:#201e27;font:16px/1.6 system-ui,sans-serif}h1{font-size:28px;line-height:1.3}h2{font-size:19px;margin:0 0 12px}a{color:#574333}b{display:block;padding:0 0 8px;font-size:13px}div a{text-decoration:none}div{display:grid;grid-template-columns:1fr 1fr;gap:18px}img{display:block;width:100%;height:auto}section{border-top:1px solid #d6cec2;padding:22px 0 30px}nav{display:flex;flex-wrap:wrap;gap:15px;margin:20px 0 28px}p{margin:8px 0} @media(max-width:650px){div{grid-template-columns:1fr}}</style><body><h1>Kinshoko　独立查看器</h1><p>左侧为基线，右侧为原型。点缩略图查看 2× 原图。窄屏按改前、改后纵向排列。</p><p>缩略图已内嵌。原图和局部请连同同级目录一起解压。32、36b、39 只有操作断言。</p><nav><a href="#s2">订阅</a><a href="#s9">最小窗</a><a href="#s18">图库文件名</a><a href="#s25">截图</a><a href="#s29">失败与重试</a><a href="#s35">回到原位</a><a href="#s42">临界宽度</a><a href="#s46">损坏样例</a></nav>' +
  html.join("\n") +
  "</body></html>\n";
writeFileSync("overview.html", doc);
// 只将已裁下来的标题截图按原顺序排成索引，原始截图不写入任何标记。
execFileSync("montage", [
  "-limit",
  "thread",
  "1",
  ...[2, 9, 10, 18, 42, 44].flatMap((id) => phases.map((p) => "crops/" + p + "/" + byId[id])),
  "-tile",
  "2x6",
  "-geometry",
  "620x84+8+9",
  "-background",
  "#e8e4dc",
  "-gravity",
  "center",
  "-strip",
  "overview.png",
]);
writeFileSync(
  "comparison.json",
  JSON.stringify(
    { pairs: files.length, measure: "2x RGB inclusive [x1,y1,x2,y2]", mismatches, comparisons, crops, hashes },
    null,
    2,
  ) + "\n",
);
console.log(
  "配对",
  files.length,
  "局部",
  Object.keys(crops).length,
  "非标题字段差异",
  mismatches,
  "画面差异边界",
  comparisons.map(({ key, inName, inPalette, elsewhere }) => [key, inName, inPalette, elsewhere]),
);
