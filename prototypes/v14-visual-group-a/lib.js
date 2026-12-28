// 颜色换算、起名与匹配；样图资料；色卡笔触。两套方案共用。
(() => {
  const rad = Math.PI / 180;
  const lin = (v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  const gam = (v) => (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);
  const lch = (hex) => {
    const [r, g, b] = [1, 3, 5].map((i) => lin(parseInt(hex.slice(i, i + 2), 16) / 255));
    const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
    const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
    const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
    const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
    const B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
    return { L: 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, C: Math.hypot(A, B), h: (Math.atan2(B, A) / rad + 360) % 360 };
  };
  const raw = (L, C, h) => {
    const [a, b] = [C * Math.cos(h * rad), C * Math.sin(h * rad)];
    const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
    const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
    const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
    return [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s];
  };
  const inside = (c) => c.every((v) => v >= -0.0005 && v <= 1.0005);
  /** 显示得出来的最鲜艳的那一档。 */
  const maxC = (L, h) => {
    let [lo, hi] = [0, 0.34];
    for (let i = 0; i < 14; i++) {
      const mid = (lo + hi) / 2;
      if (inside(raw(L, mid, h))) lo = mid;
      else hi = mid;
    }
    return lo;
  };
  const rgbOf = (L, C, h) => raw(L, Math.min(C, maxC(L, h)), h).map((v) => Math.round(255 * gam(Math.min(1, Math.max(0, v)))));
  const hexOf = (L, C, h) => `#${rgbOf(L, C, h).map((v) => v.toString(16).padStart(2, "0")).join("")}`;

  /** 画师常用的十二种颜色。 */
  const PRESETS = [
    ["暖黄", "#f3b53f"], ["朱红", "#d2453a"], ["樱粉", "#f0a3b8"], ["肤色", "#f2c6b0"],
    ["草绿", "#7ea55a"], ["青", "#48aeb8"], ["天蓝", "#78bbec"], ["蓝", "#3661ad"],
    ["灰紫", "#8d7f9c"], ["焦茶", "#5b3a2b"], ["纸白", "#faf8f3"], ["墨黑", "#17161d"],
  ].map(([name, hex]) => ({ name, hex }));
  const HUES = [[14, "粉"], [40, "红"], [72, "橙"], [102, "黄"], [128, "黄绿"], [168, "绿"], [222, "青"], [284, "蓝"], [326, "紫"], [361, "粉"]];
  const nameOf = (hex) => {
    const own = PRESETS.find((p) => p.hex === hex);
    if (own) return own.name;
    const { L, C, h } = lch(hex);
    if (C < 0.028) return L > 0.95 ? "纸白" : L > 0.78 ? "浅灰" : L > 0.45 ? "灰" : L > 0.26 ? "深灰" : "墨黑";
    let hue = HUES.find(([to]) => h < to)[1];
    if (C < 0.075 && (hue === "红" || hue === "橙" || hue === "黄")) return L > 0.78 ? (hue === "红" ? "浅粉" : "米色") : L < 0.42 ? "深棕" : "灰棕";
    if (C < 0.075) return `${L > 0.8 ? "浅" : L < 0.38 ? "深" : ""}灰${hue === "黄绿" ? "绿" : hue}`;
    if (hue === "橙" && L < 0.7) return L > 0.62 ? "浅棕" : L < 0.42 ? "深棕" : "棕";
    if (hue === "黄" && L < 0.66) return "赭黄";
    if (hue === "粉" && L < 0.6) return "紫红";
    return `${L > 0.82 ? "浅" : L < 0.42 ? "深" : ""}${hue}`;
  };

  /** 三档宽窄：色相差、深浅差、鲜艳差各放到多少。只在代码里，界面上只有名字。 */
  const TOL = [
    { key: "near", name: "很接近", h: 15, L: 0.13, C: 0.07 },
    { key: "about", name: "差不多", h: 27, L: 0.24, C: 0.12 },
    { key: "family", name: "同色系", h: 40, L: 1, C: 1 },
  ];
  const share = (art, hex, tol) => {
    const t = lch(hex);
    const k = TOL[tol];
    let sum = 0;
    for (const [L, C, h, s] of art.found) {
      if (Math.abs(L - t.L) > (t.C < 0.028 ? [0.09, 0.15, 0.26][tol] : k.L)) continue;
      if (t.C < 0.028) { if (C < 0.03) sum += s; continue; }
      if (C < 0.03 || Math.abs(C - t.C) > k.C + 0.05) continue;
      const d = Math.abs(h - t.h);
      if (Math.min(d, 360 - d) <= k.h) sum += s;
    }
    return sum;
  };
  /** 组与组之间都要有，一组里面任一就行。 */
  const matches = (art, groups) => groups.every((g) => g.some((c) => share(art, c.hex, c.tol) >= (lch(c.hex).C < 0.028 ? 0.1 : 0.006)));

  // ---- 样图资料。作者、作品名都是编的。
  const I = (id, author, line, tags, near, extra = {}) => ({ id, author, line, tags, near, ...extra, ...window.ART[id] });
  const SET = { set: "blue", of: 3 };
  const IMAGES = [
    I("night-lantern", "灯野", "石阶上的夏祭", ["夜景", "灯笼", "石阶", "背影", "神社"], 0.2),
    I("blue-ref", "汐町", "站台灯下", ["夜景", "蓝瞳", "长发", "水手服", "逆光"], 1, { ...SET, page: 1 }),
    I("blue-set-2", "汐町", "站台灯下", ["夜景", "长发", "水手服", "闭眼"], 0.94, { ...SET, page: 2 }),
    I("blue-set-3", "汐町", "站台灯下", ["夜景", "蓝瞳", "长发", "水手服"], 0.95, { ...SET, page: 3 }),
    I("day-cumulus", "南风画室", "积雨云来之前", ["海", "积雨云", "草帽", "夏"], 0.16),
    I("night-window", "灯野", "雨夜的书桌", ["夜景", "台灯", "雨", "室内", "窗"], 0.12),
    I("rose-sakura", "小满", "落花时节", ["粉发", "和服", "樱花"], 0.52),
    I("night-station", "汐町", "末班车", ["夜景", "站台", "列车", "背影", "水手服"], 0.26),
    I("blue-silver", "白泽", "满月", ["夜景", "蓝瞳", "银发", "月亮"], 0.83),
    I("day-forest", "南风画室", "林间小路", ["森林", "光束", "背影"], 0.1),
    I("night-vending", "灯野", "雪夜贩卖机", ["夜景", "雪", "围巾", "贩卖机"], 0.18),
    I("amber-dusk", "小满", "放学以后", ["短发", "琥珀瞳", "黄昏"], 0.63),
    I("blue-close", "白泽", "眼睛练习", ["蓝瞳", "特写", "睫毛"], 0.88),
    I("night-rooftop", "汐町", "天台", ["夜景", "月亮", "背影", "楼群"], 0.24),
    I("white-rabbit", "白泽", "白", ["白发", "红瞳", "留白"], 0.5),
    I("night-fireworks", "灯野", "对岸的花火", ["夜景", "烟花", "倒影", "两个人"], 0.14),
    I("dusk-mauve", "南风画室", "退潮", ["灰紫", "海", "背影"], 0.11),
    I("blue-rain", "汐町", "忘带伞", ["夜景", "蓝瞳", "短发", "雨", "连帽衫"], 0.9),
    I("gold-noon", "小满", "向日葵", ["金发", "绿瞳", "夏"], 0.47),
    I("night-firefly", "南风画室", "萤川", ["夜景", "萤火虫", "芦苇", "背影"], 0.13),
    I("day-classroom", "灯野", "值日", ["教室", "黄昏", "窗帘"], 0.17),
    I("blue-twin", "白泽", "双马尾", ["夜景", "蓝瞳", "双马尾", "连帽衫"], 0.85),
    I("ink-moon", "白泽", "墨", ["黑发", "暗调", "轮廓光"], 0.66),
    I("day-sakura", "小满", "上坡", ["樱花", "坡道", "背影"], 0.15),
    I("night-tent", "南风画室", "湖边露营", ["夜景", "银河", "帐篷"], 0.09),
    I("green-shade", "小满", "树影", ["绿发", "绿瞳", "林间"], 0.55),
    I("blue-wind", "汐町", "起风了", ["青瞳", "长发", "水手服", "积雨云"], 0.76),
    I("snow-white", "南风画室", "初雪", ["雪", "红衣", "背影", "留白"], 0.08),
  ];
  // 只看眼睛那一块时的相像程度
  const EYES = { "blue-ref": 1, "blue-close": 0.97, "blue-set-3": 0.95, "blue-silver": 0.93, "blue-twin": 0.91, "blue-rain": 0.89, "blue-wind": 0.8, "ink-moon": 0.67, "green-shade": 0.62, "gold-noon": 0.6, "rose-sakura": 0.58, "amber-dusk": 0.57, "blue-set-2": 0.46, "white-rabbit": 0.45 };
  for (const it of IMAGES) it.eyes = EYES[it.id] ?? it.near * 0.8;
  const EYE_RECT = { x: 0.225, y: 0.425, w: 0.5, h: 0.135 };
  const SIM = [["很像", 0.81], ["比较像", 0.6], ["有点像", 0.44]];

  // ---- 色卡笔触：应用里同一份画法。
  const cache = new Map();
  const paint = (canvas, { id = "x", medium, seed, colors, width, height = 48, focus = -1, values = false }) => {
    const S = window.Stroke;
    const style = S.strokeStyle(id);
    const own = getComputedStyle(canvas.parentElement).getPropertyValue("--ground").trim();
    const probe = document.createElement("i");
    probe.style.color = own || "var(--surface)";
    canvas.parentElement.append(probe);
    const paper = getComputedStyle(probe).color;
    probe.remove();
    const scene = { medium: medium ?? style.medium, seed: seed ?? style.seed, colors: colors.map(({ hex, share: s }) => ({ hex: values ? S.grayOf(hex) : hex, share: s })), width: Math.round(width), height, scale: Math.max(2, window.devicePixelRatio || 1), night: document.documentElement.dataset.theme === "dark", paper, focus };
    const key = JSON.stringify(scene);
    let image = cache.get(key);
    if (!image) {
      const size = S.sizeOf(scene);
      image = new ImageData(size.width, size.height);
      S.render(scene, image.data);
      cache.set(key, image);
    }
    canvas.width = image.width;
    canvas.height = image.height;
    canvas.getContext("2d").putImageData(image, 0, 0);
  };

  window.Lib = { lch, maxC, rgbOf, hexOf, PRESETS, nameOf, TOL, share, matches, IMAGES, EYE_RECT, SIM, paint };
})();
