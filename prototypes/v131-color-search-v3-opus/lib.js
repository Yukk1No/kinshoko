// 颜色换算、起名、找图与样图资料；色卡笔触。界面上出现的每一个张数都由这里的 find 算出。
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

  /** 常用色：左八种鲜艳，中间三种灰调，右边白和黑。点一下就找，再点一下去掉。 */
  const PRESETS = [
    ["樱粉", "#f0a3b8"], ["朱红", "#d2453a"], ["肤色", "#f3c2a4"], ["暖黄", "#f3b53f"], ["草绿", "#7ea55a"], ["青", "#48aeb8"], ["天蓝", "#78bbec"], ["蓝", "#3661ad"],
    ["灰粉", "#c9a3a7"], ["灰紫", "#94859f"], ["冷灰", "#8492ad"],
    ["纸白", "#faf8f3"], ["墨黑", "#17161d"],
  ].map(([name, hex], i) => ({ name, hex, part: i < 8 ? 0 : i < 11 ? 1 : 2 }));
  const HUES = [[14, "粉"], [40, "红"], [72, "橙"], [102, "黄"], [128, "黄绿"], [168, "绿"], [222, "青"], [284, "蓝"], [326, "紫"], [361, "粉"]];
  const nameOf = (hex) => {
    const own = PRESETS.find((p) => p.hex === hex);
    if (own) return own.name;
    const { L, C, h } = lch(hex);
    if (C < GREY) return L > 0.95 ? "纸白" : L > 0.78 ? "浅灰" : L > 0.45 ? "灰" : L > 0.26 ? "深灰" : "墨黑";
    const hue = HUES.find(([to]) => h < to)[1];
    if (C < MUTED && (hue === "红" || hue === "橙" || hue === "黄")) return L > 0.78 ? (hue === "红" ? "浅灰粉" : "米色") : L < 0.42 ? "深棕" : "灰棕";
    if (C < MUTED) return `${L > 0.8 ? "浅" : L < 0.42 ? "深" : ""}灰${hue === "黄绿" ? "绿" : hue}`;
    if (hue === "橙" && L < 0.7) return L > 0.62 ? "浅棕" : L < 0.42 ? "深棕" : "棕";
    if (hue === "黄" && L < 0.66) return "赭黄";
    if (hue === "粉" && L < 0.6) return "紫红";
    return `${L > 0.82 ? "浅" : L < 0.42 ? "深" : ""}${hue}`;
  };

  // ---- 找多宽。尺上画的框和算张数用的是同一组数：框里有什么，就找到什么。
  const GREY = 0.03; // 鲜艳程度不到这么多，算黑白灰
  const MUTED = 0.066; // 不到这么多，算灰调
  const TOL = [
    { key: "near", name: "很接近", h: 15, L: 0.09, step: 0 },
    { key: "about", name: "差不多", h: 26, L: 0.17, step: 1 },
    { key: "family", name: "同色系", h: 38, L: 1, step: 3 },
  ];
  const bandOf = (hex) => {
    const { C } = lch(hex);
    return C < GREY ? "grey" : C < MUTED ? "muted" : "vivid";
  };
  /** 黑白灰按十格明度算，和色卡里的明度尺一样：0 是最黑的一格，9 是最白的一格。 */
  const stepOf = (L) => Math.min(9, Math.max(0, Math.floor((116 * L - 16) / 10)));
  /** 一种颜色在某一档找到哪里。 */
  const reachOf = (hex, tol) => {
    const { L, C, h } = lch(hex);
    const t = TOL[tol];
    const band = C < GREY ? "grey" : C < MUTED ? "muted" : "vivid";
    if (band === "grey") {
      const s = stepOf(L);
      return { band, from: Math.max(0, s - t.step), to: Math.min(9, s + t.step), at: s };
    }
    // 灰调之间色相本来就挨得近，同一档放宽一点；同色系不分深浅，也不分鲜艳还是灰调
    return { band, h, L, C, dh: band === "muted" ? t.h * 1.3 : t.h, dL: t.L, both: tol === 2 };
  };
  const inReach = (r, L, C, h) => {
    if (r.band === "grey") {
      if (C >= GREY) return false;
      const s = stepOf(L);
      return s >= r.from && s <= r.to;
    }
    if (C < GREY || Math.abs(L - r.L) > r.dL) return false;
    if (!r.both && (r.band === "muted" ? C >= 0.082 : C < 0.056)) return false;
    const d = Math.abs(h - r.h);
    return Math.min(d, 360 - d) <= r.dh;
  };
  /** 至少占这么多才算有：鲜艳的点缀色小也算，灰调和黑白灰要成片。 */
  const LEAST = { vivid: 0.012, muted: 0.035, grey: 0.07 };
  /** 这张图里有多少这种颜色；不够时是 0。 */
  const amount = (art, r) => {
    let sum = 0;
    for (const [L, C, h, s] of art.found) if (inReach(r, L, C, h)) sum += s;
    return sum >= LEAST[r.band] ? sum : 0;
  };
  /** 几种都要有时，每种各认图里不同的一处：两种挨得近的颜色，不会由同一块颜色顶两份。 */
  const distinct = (art, reaches) => {
    const lists = reaches.map((r) => art.found.flatMap(([L, C, h], i) => (inReach(r, L, C, h) ? [i] : [])));
    const taken = new Map();
    const seat = (k, tried) => lists[k].some((i) => {
      if (tried.has(i)) return false;
      tried.add(i);
      if (taken.has(i) && !seat(taken.get(i), tried)) return false;
      taken.set(i, k);
      return true;
    });
    return lists.every((_, k) => seat(k, new Set()));
  };
  /**
   * 唯一的找法，墙上的图和界面上所有张数都从这里来。colors：[{ hex, any }]，any 是“任选其一”里的。
   * 没有颜色时原样返回；有颜色时，这种颜色占得多的排前面。
   */
  const find = (pool, colors, tol) => {
    if (!colors.length) return pool;
    const all = colors.filter((c) => !c.any).map((c) => reachOf(c.hex, tol));
    const any = colors.filter((c) => c.any).map((c) => reachOf(c.hex, tol));
    const hit = [];
    for (const art of pool) {
      const must = all.map((r) => amount(art, r));
      if (must.some((v) => !v) || (all.length > 1 && !distinct(art, all))) continue;
      const either = any.length ? Math.max(...any.map((r) => amount(art, r))) : 1;
      if (!either) continue;
      hit.push([art, Math.min(1, ...must.map(Math.sqrt)) * Math.sqrt(either)]);
    }
    return hit.sort((a, b) => b[1] - a[1]).map(([art]) => art);
  };
  /** 两种颜色有多远；太近的当成同一种，不重复加。 */
  const apart = (a, b) => {
    const [p, q] = [lch(a), lch(b)];
    const d = ((p.h - q.h) * Math.PI) / 180;
    return Math.hypot(p.L - q.L, Math.sqrt(Math.max(0, p.C ** 2 + q.C ** 2 - 2 * p.C * q.C * Math.cos(d))));
  };
  const MOST = 6; // 最多几种，同核心的 SLOTS

  // ---- 样图资料。作者、作品名都是编的；画来自第一轮的两组原型。
  const I = (id, author, line, folder, tags, extra = {}) => ({ id, author, line, folder, tags: tags.split(" "), ...extra, ...window.ART[id] });
  const [DY, XT, BZ, XM, NF, YJ] = ["灯野", "汐町", "白泽", "小满", "南风画室", "雨脚"];
  const [REN, YE, TQ, HUA] = ["人物", "夜景与灯光", "天气与天空", "花与衣纹"];
  const IMAGES = [
    I("night-lantern", DY, "石阶上的夏祭", YE, "夜景 灯笼 石阶 光影"),
    I("rose-sakura", XM, "落花时节", REN, "粉发 和服 樱花 光影"),
    I("w01", NF, "落日航线", TQ, "海 黄昏 帆船 光影"),
    I("blue-ref", XT, "站台灯下", REN, "夜景 蓝瞳 长发 水手服 逆光 光影", { set: "blue", of: 3 }),
    I("blue-set-2", XT, "站台灯下", REN, "夜景 长发 闭眼 光影", { set: "blue", of: 3 }),
    I("blue-set-3", XT, "站台灯下", REN, "夜景 蓝瞳 长发 光影", { set: "blue", of: 3 }),
    I("night-window", DY, "雨夜的书桌", YE, "夜景 台灯 雨 室内 光影"),
    I("g01", YJ, "夏日窗边", REN, "银发 蓝瞳 水手服 发饰 光影"),
    I("s02", YJ, "粉色傍晚", TQ, "积雨云 黄昏 背影 光影"),
    I("dusk-mauve", NF, "退潮", TQ, "海 灰紫 背影 光影"),
    I("amber-dusk", XM, "放学以后", REN, "短发 琥珀瞳 黄昏 光影"),
    I("c02", YJ, "青色便利店", YE, "夜景 雨 霓虹 倒影 光影"),
    I("day-sakura", XM, "上坡", TQ, "樱花 坡道 背影 光影"),
    I("g07", YJ, "紫藤花下", REN, "紫发 闭眼 紫藤"),
    I("night-station", XT, "末班车", YE, "夜景 站台 列车 光影"),
    I("e01", YJ, "瞳孔练习 蓝", REN, "蓝瞳 特写 睫毛"),
    I("day-classroom", DY, "值日", TQ, "教室 黄昏 窗帘 光影"),
    I("c03", YJ, "暖灯小巷", YE, "夜景 雨 霓虹 倒影 光影"),
    I("s05", YJ, "晨雾山丘", TQ, "山 雾 清晨 光影"),
    I("blue-silver", BZ, "满月", REN, "夜景 蓝瞳 银发 月亮 光影"),
    I("n02", YJ, "满月雪原", YE, "夜景 雪 月亮 光影"),
    I("b03", YJ, "粉月季", HUA, "花 特写"),
    I("night-vending", DY, "雪夜贩卖机", YE, "夜景 雪 围巾 光影"),
    I("g02", YJ, "黄昏回头", REN, "棕发 琥珀瞳 毛衣 黄昏 光影"),
    I("night-fireworks", DY, "对岸的花火", YE, "夜景 烟花 倒影 光影"),
    I("day-cumulus", NF, "积雨云来之前", TQ, "海 积雨云 草帽 光影"),
    I("e02", YJ, "瞳孔练习 琥珀", REN, "琥珀瞳 特写 睫毛"),
    I("f02", YJ, "秋径", TQ, "森林 秋 背影 光影"),
    I("g03", YJ, "樱色耳机", REN, "粉发 耳机 毛衣"),
    I("night-tent", NF, "湖边露营", YE, "夜景 银河 帐篷 光影"),
    I("white-rabbit", BZ, "白", REN, "白发 红瞳 留白"),
    I("w02", YJ, "蓝色时刻", TQ, "海 帆船 傍晚 光影"),
    I("day-forest", NF, "林间小路", TQ, "森林 光束 背影 光影"),
    I("blue-twin", BZ, "双马尾", REN, "夜景 蓝瞳 双马尾 光影"),
    I("d03", YJ, "裙褶 绯红", HUA, "裙子 衣纹 蝴蝶结"),
    I("night-firefly", NF, "萤川", YE, "夜景 萤火虫 芦苇 光影"),
    I("g05", YJ, "午后短发", REN, "金发 绿瞳 水手服 光影"),
    I("n01", YJ, "极光小镇", YE, "夜景 极光 雪 光影"),
    I("b02", YJ, "白山茶", HUA, "花 特写"),
    I("ink-moon", BZ, "墨", REN, "黑发 暗调 轮廓光 光影"),
    I("g09", YJ, "赤发", REN, "红发 和服 发饰 光影"),
    I("blue-close", BZ, "眼睛练习", REN, "蓝瞳 特写 睫毛"),
    I("k01", YJ, "金鱼 夏池", HUA, "金鱼 水面 荷叶"),
    I("night-rooftop", XT, "天台", YE, "夜景 月亮 背影 光影"),
    I("g08", YJ, "海风", REN, "青发 水手服 晴天 光影"),
    I("gold-noon", XM, "向日葵", REN, "金发 绿瞳 夏 光影"),
    I("s04", YJ, "花田", TQ, "草地 花 晴天"),
    I("d01", YJ, "裙褶 靛蓝", HUA, "裙子 衣纹 蝴蝶结"),
    I("blue-rain", XT, "忘带伞", REN, "夜景 蓝瞳 短发 雨 光影"),
    I("b01", YJ, "红山茶", HUA, "花 特写"),
    I("f03", YJ, "萤火", TQ, "森林 夜 背影 光影"),
    I("snow-white", NF, "初雪", TQ, "雪 红衣 背影 留白"),
    I("g06", YJ, "霓虹雨夜", REN, "黑发 紫瞳 耳机 夜景 光影"),
    I("e03", YJ, "瞳孔练习 绿", REN, "绿瞳 特写 睫毛"),
    I("s01", YJ, "积雨云", TQ, "积雨云 草地 背影"),
    I("green-shade", XM, "树影", REN, "绿发 绿瞳 林间 光影"),
    I("k02", YJ, "金鱼 墨池", HUA, "金鱼 水面 夜"),
    I("c01", YJ, "雨夜霓虹", YE, "夜景 雨 霓虹 倒影 光影"),
    I("blue-wind", XT, "起风了", REN, "青瞳 长发 水手服 积雨云 光影"),
    I("d02", YJ, "裙褶 白裙", HUA, "裙子 衣纹 蝴蝶结"),
    I("w03", YJ, "晴海", TQ, "海 帆船 晴天"),
    I("g04", YJ, "雪夜狐耳", REN, "白发 狐耳 和服 光影"),
    I("b04", YJ, "蓝夜花", HUA, "花 特写"),
    I("f01", YJ, "林间光", TQ, "森林 光束 背影 光影"),
    I("e04", YJ, "瞳孔练习 紫", REN, "紫瞳 特写 睫毛"),
    I("d04", YJ, "裙褶 墨黑", HUA, "裙子 衣纹 蝴蝶结"),
    I("s03", YJ, "银河坡", YE, "夜景 银河 背影 光影"),
    I("g08-gray", YJ, "海风 灰阶", REN, "灰阶 练习"),
    I("g08-line", YJ, "海风 线稿", REN, "线稿 练习"),
    I("g01-line", YJ, "夏日窗边 线稿", REN, "线稿 练习"),
  ];
  const FOLDERS = [REN, YE, TQ, HUA];
  /** 存好的智能文件夹：名称、收图范围和条件，写在查找框最前面的纸签上。 */
  const SMART = { name: "光影参考", scope: "整个图库", tag: "光影" };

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

  window.Lib = { lch, maxC, rgbOf, hexOf, PRESETS, nameOf, TOL, MOST, bandOf, stepOf, reachOf, amount, find, apart, IMAGES, FOLDERS, SMART, paint };
})();
