// 色谱尺：顶栏下面推开的一条，不盖在画上。
// 上面一句写着在找什么；尺子是三条试色笔触，自上而下鲜艳、灰调、黑白，越往下越灰；笔触往外洇开的淡色是有多少图；最下面一排常用色。
(() => {
  const { lch, maxC, rgbOf, hexOf, PRESETS, nameOf, TOL, stepOf, reachOf, paint } = window.Lib;
  const { st, $, $$, icon, tip, pip, dab, clamp, pool, alone, together, twin, groupName, groups } = window.App;

  // ---------------------------------------------------------------- 条件：两只托盘，一只“同时有”，一只“任选其一”
  const slip = (c) => {
    const i = st.colors.indexOf(c);
    const name = nameOf(c.hex);
    return `<span class="slip" draggable="true" data-i="${i}" ${i === st.cur ? "data-on" : ""}><button class="slip-main" data-act="cur" data-i="${i}" aria-pressed="${i === st.cur}">${dab(c.hex)}<span>${name}</span></button><button class="k-token-action is-20" data-act="color-x" data-i="${i}" ${tip(`去掉${name}`)}>${icon("X", 12)}</button></span>`;
  };
  const take = (any) => {
    const c = st.colors[st.cur];
    return `<button class="tray-take" data-act="move" data-i="${st.cur}" ${tip(any ? `${nameOf(c.hex)}改成任选其一` : `${nameOf(c.hex)}改成一定要有`)}>${icon("Plus", 12, 2)}<span>放入${nameOf(c.hex)}</span></button>`;
  };
  const trays = () => {
    const n = st.colors.length;
    if (!n) return '<span class="cond-say">点一种颜色就开始找，可以接着点几种</span>';
    if (n === 1) return `<span class="tray"><span class="tray-name">画里有</span>${slip(st.colors[0])}</span><span class="cond-say">再点一种，就找两种都有的图</span>`;
    const all = st.colors.filter((c) => !c.any);
    const any = st.colors.filter((c) => c.any);
    const cur = st.colors[st.cur];
    const box = (name, list, isAny) => `<span class="tray" data-any="${isAny ? 1 : 0}" ${list.length ? "" : "data-empty"}><span class="tray-name">${name}</span>${list.map(slip).join("")}${cur.any !== isAny ? take(isAny) : ""}</span>`;
    return `${all.length || cur.any ? box("同时有", all, false) : ""}${all.length && any.length ? '<span class="tray-and">并且</span>' : ""}${box("任选其一", any, true)}`;
  };
  const tolSeg = () => `<div class="k-seg is-paper tol-seg" role="radiogroup" aria-label="找多宽">${TOL.map((t, i) => `<button type="button" class="k-seg-item" role="radio" data-act="tol" data-v="${i}" aria-checked="${i === st.tol}" ${i === st.tol ? "data-checked" : ""}><span>${t.name}</span></button>`).join("")}</div>`;
  const pickButton = () => `<button class="k-icon-btn" data-act="pick" aria-pressed="${st.picking}" ${tip("从图上取色")}>${icon("Pipette", 16)}</button>`;

  const presets = () => {
    const here = pool();
    return `<div class="presets" role="group" aria-label="常用色">${PRESETS.map((p, i) => {
      const on = st.colors.some((c) => c.hex === p.hex);
      const n = alone(p.hex, here).length;
      return `<button class="preset" ${i && PRESETS[i - 1].part !== p.part ? "data-first" : ""} data-act="preset" data-hex="${p.hex}" data-ink="${lch(p.hex).L > 0.66 ? "light" : "dark"}" aria-pressed="${on}" ${n ? "" : "data-none"} aria-label="${p.name}，${n ? `有 ${n} 张` : "没有图"}">${dab(p.hex, st.fold ? 24 : 48, 18)}<span>${p.name}</span>${on ? icon("Check", 12, 2.4) : ""}</button>`;
    }).join("")}</div>`;
  };

  const panel = (count) => {
    if (!st.panel) return st.fold && st.colors.length ? strip(count) : "";
    const tools = `<div class="cond-tools">${tolSeg()}${pickButton()}</div>`;
    // 极窄时张数、清空和收起都在顶栏（shell.js），三档挪到常用色那一行，画作多露一截
    return `<section class="ruler-panel" aria-label="按颜色找"><div class="cond"><div class="trays">${trays()}</div>${st.fold ? "" : tools}</div>
      <div class="ruler"><div class="lane-names" aria-hidden="true"><span>张数</span><span>鲜艳</span><span>灰调</span><span>黑白</span></div>
      <div class="hue" data-role="hue"><canvas class="have"></canvas><canvas class="vivid"></canvas><canvas class="muted"></canvas><div class="frames"></div></div>
      <div class="grey" data-role="grey"><canvas class="steps"></canvas><canvas class="have"></canvas><div class="frames"></div></div>
      <div class="ruler-tip" role="status" hidden></div></div>
      <div class="foot">${presets()}${st.fold ? tools : ""}</div></section>`;
  };
  /** 最窄的窗口：平时只留一条，写着在找什么；每种都能直接去掉，点别处展开微调。 */
  const strip = (count) => {
    const list = groups();
    const words = list.map((g, i) => `${i ? "<em>和</em>" : ""}<span class="bits">${g.map((c, j) => `${j ? "<em>或</em>" : ""}<span class="bit"><button class="bit-main" data-act="chip" data-i="${st.colors.indexOf(c)}" aria-label="微调${nameOf(c.hex)}">${dab(c.hex, st.colors.length > 4 ? 16 : 20)}<span>${nameOf(c.hex)}</span></button><button class="k-token-action is-20" data-act="color-x" data-i="${st.colors.indexOf(c)}" ${tip(`去掉${nameOf(c.hex)}`)}>${icon("X", 12)}</button></span>`).join("")}</span>`).join("");
    return `<div class="strip" data-many="${st.colors.length > 4 ? 1 : 0}"><div class="strip-words">${words}</div><span class="strip-count">${count} 张</span><button class="k-btn is-quiet is-sm" data-act="colors-clear">清空</button><button class="k-btn is-sm strip-open" data-act="panel" aria-expanded="false">微调${icon("ChevronDown", 12, 2)}</button></div>`;
  };

  // ---------------------------------------------------------------- 尺子上的位置
  const H0 = 335; // 从紫红处断开，常用的几种都离两头远
  const xOf = (h) => ((h - H0 + 360) % 360) / 360;
  const hAt = (x) => (H0 + x * 360) % 360;
  /** 两条笔触各自从多亮到多暗。不落到底：再往下颜色都掉进黑里，分不出色相，只剩一片脏。 */
  const SPAN = { vivid: [0.92, 0.34], muted: [0.93, 0.3] };
  /** 笔触上下各有一点毛边，颜色从毛边里面开始排，框也跟着量，不会飘在颜料外。 */
  const RIM = 0.07;
  const inner = (y) => clamp((y - RIM) / (1 - 2 * RIM), 0, 1);
  const yOf = (L, lane) => clamp((SPAN[lane][0] - L) / (SPAN[lane][0] - SPAN[lane][1]), 0, 1);
  const LAt = (y, lane) => SPAN[lane][0] - (SPAN[lane][0] - SPAN[lane][1]) * clamp(y, 0, 1);
  const MUTE = 0.048;
  const GREYS = Array.from({ length: 10 }, (_, s) => hexOf((s * 10 + 5 + 16) / 116, 0.004, 90));
  GREYS[9] = "#faf8f3";
  GREYS[0] = "#17161d";
  const stepHex = (s) => GREYS[s];
  /**
   * 鲜艳那一条的颜色表，先算好再查。鲜艳程度不贴着屏幕能显示的最外沿走：那条边在红、绿、蓝处有棱角，
   * 画出来是硬折痕和荧光色。这里取左右邻近色相都够得着的共同水平，再抹平，得到颜料那样均匀的一圈。
   */
  const [ROWS, COLS] = [25, 120];
  const field = (() => {
    const around = (row, k) => row[(k + COLS) % COLS];
    return Array.from({ length: ROWS }, (_, j) => {
      const L0 = LAt(j / (ROWS - 1), "vivid");
      const edge = Array.from({ length: COLS }, (_, k) => maxC(L0, hAt(k / COLS)));
      const low = edge.map((_, k) => Math.min(...[-5, -3, -1, 0, 1, 3, 5].map((d) => around(edge, k + d))));
      const even = low.map((_, k) => { let [sum, all] = [0, 0]; for (let d = -9; d <= 9; d++) { const w = Math.exp(-(d * d) / 32); sum += w * around(low, k + d); all += w; } return sum / all; });
      return even.map((c, k) => {
        const h = hAt(k / COLS);
        // 最亮和最暗处本来就淡，往中间收一点，免得点在鲜艳里却得到灰调
        let L = L0;
        let C = Math.min(0.158, c * 0.96);
        for (let i = 0; i < 30 && C < 0.078; i++) { L += (0.64 - L) * 0.1; C = Math.min(0.09, maxC(L, h) * 0.92); }
        return rgbOf(L, C, h);
      });
    });
  })();
  /** 查表：画出来的和点下去得到的是同一个颜色。 */
  const vividRgb = (x, y) => {
    const [u, v] = [(((x % 1) + 1) % 1) * COLS, clamp(y, 0, 1) * (ROWS - 1)];
    const [i, j] = [Math.floor(u), Math.min(ROWS - 2, Math.floor(v))];
    const [p, q] = [u - i, v - j];
    const [a, b, c, d] = [field[j][i], field[j][(i + 1) % COLS], field[j + 1][i], field[j + 1][(i + 1) % COLS]];
    return a.map((_, k) => Math.round((a[k] * (1 - p) + b[k] * p) * (1 - q) + (c[k] * (1 - p) + d[k] * p) * q));
  };
  const toHex = (rgb) => `#${rgb.map((v) => v.toString(16).padStart(2, "0")).join("")}`;
  const vividAt = (L, h) => toHex(vividRgb(xOf(h), yOf(L, "vivid")));
  /** 指针所在的颜色。 */
  const colorAt = (role, box, x, y) => {
    if (role === "grey") return stepHex(9 - clamp(Math.floor(((x - box.left) / box.width) * 10), 0, 9));
    const [v, m] = [$(".hue .vivid"), $(".hue .muted")];
    const u = clamp((x - box.left) / box.width, 0, 0.999);
    const py = y - box.top;
    if (py >= m.offsetTop - 1) return hexOf(LAt(inner((py - m.offsetTop) / m.clientHeight), "muted"), MUTE, hAt(u));
    return toHex(vividRgb(u, inner((py - v.offsetTop) / v.clientHeight)));
  };

  /** 一个框在尺上的位置，直接由找的范围算出来。 */
  const place = (hex, tol) => {
    const r = reachOf(hex, tol);
    if (r.band === "grey") {
      const box = $(".grey");
      const s = $(".steps");
      const w = box.clientWidth / 10;
      return { role: "grey", r, left: (9 - r.to) * w, width: (r.to - r.from + 1) * w, top: s.offsetTop, height: s.clientHeight, x: (9 - r.at + 0.5) * w, y: s.offsetTop + s.clientHeight / 2 };
    }
    const W = $(".hue").clientWidth;
    const [v, m] = [$(".hue .vivid"), $(".hue .muted")];
    const lane = r.band === "vivid" ? v : m;
    const at = (L) => lane.offsetTop + (RIM + yOf(L, r.band) * (1 - 2 * RIM)) * lane.clientHeight;
    const y = at(r.L);
    const half = (r.dh / 360) * W;
    const x = xOf(r.h) * W;
    const [top, bottom] = r.both ? [v.offsetTop, m.offsetTop + m.clientHeight] : [at(r.L + r.dL), at(r.L - r.dL)];
    return { role: "hue", r, left: x - half, width: half * 2, top, height: Math.max(14, bottom - top), x, y };
  };
  const box = (p, cls, attr, inner = "") => {
    const W = p.role === "hue" ? $(".hue").clientWidth : 0;
    const one = (dx) => `<div class="${cls}" ${attr} style="left:${(p.left + dx).toFixed(1)}px;width:${p.width.toFixed(1)}px;top:${p.top.toFixed(1)}px;height:${p.height.toFixed(1)}px">${inner}</div>`;
    // 色相是一圈，框跨过两头时另一头接着画
    return one(0) + (W && p.left < 0 ? one(W) : "") + (W && p.left + p.width > W ? one(-W) : "");
  };

  let peek = null; // 指针底下的那一种：{ hex, own?, tol?, free? }
  let pulling = false;
  const frames = () => {
    if (!$(".hue")) return;
    const html = { hue: "", grey: "" };
    st.colors.forEach((c, i) => {
      const p = place(c.hex, st.tol);
      const on = i === st.cur;
      if (on && pulling) TOL.forEach((_, t) => { if (t !== st.tol) html[p.role] += box(place(c.hex, t), "detent", `data-t="${t}"`); });
      const grips = '<i class="grip is-l"></i><i class="grip is-r"></i>';
      html[p.role] += box(p, "frame", `data-i="${i}" ${on ? "data-on" : ""} tabindex="0" role="slider" aria-label="${nameOf(c.hex)}，${TOL[st.tol].name}" aria-valuetext="${nameOf(c.hex)}"`, grips);
      // 圆点画在所有框的上面，挨着的两种都看得全
      html[p.role] += box(p, "frame-dot", "", `<i class="frame-at" ${on ? "data-on" : ""} style="--own:${c.hex};left:${(p.x - p.left).toFixed(1)}px;top:${(p.y - p.top).toFixed(1)}px"></i>`);
    });
    if (peek && !peek.own) {
      const p = place(peek.hex, st.tol);
      html[p.role] += box(p, "ghost", "");
    }
    $(".hue .frames").innerHTML = html.hue;
    $(".grey .frames").innerHTML = html.grey;
    have();
    say();
  };

  // ---------------------------------------------------------------- 每种颜色有多少图
  const N = 90;
  let counts = null;
  let countsKey = "";
  const count = () => {
    const here = pool();
    const key = here.map((a) => a.id).join();
    if (key === countsKey) return counts;
    const hue = Array.from({ length: N }, (_, k) => {
      const h = hAt((k + 0.5) / N);
      return here.filter((a) => a.found.reduce((s, [, C, ah, share]) => { const d = Math.abs(ah - h); return C >= 0.03 && Math.min(d, 360 - d) <= 10 ? s + share : s; }, 0) >= 0.08).length;
    });
    const grey = Array.from({ length: 10 }, (_, s) => here.filter((a) => a.found.reduce((sum, [L, C, , share]) => (C < 0.03 && stepOf(L) === s ? sum + share : sum), 0) >= 0.07).length);
    countsKey = key;
    counts = { hue, grey, most: Math.max(1, ...hue, ...grey) };
    return counts;
  };
  const size = () => Math.max(2, window.devicePixelRatio || 1);
  /** 从笔触边上洇出来的一层淡色：洇得高，这种颜色的图就多。鲜艳灰调往上洇，黑白往下洇。 */
  const bloom = (canvas, list, colour, inRange, down) => {
    const [w, h, k] = [canvas.clientWidth, canvas.clientHeight, size()];
    if (!w || !h) return;
    canvas.width = Math.round(w * k);
    canvas.height = Math.round(h * k);
    const c = canvas.getContext("2d");
    c.scale(k, k);
    if (down) { c.translate(0, h); c.scale(1, -1); }
    const step = w / list.length;
    const top = (v) => (v ? h - 3 - (v / counts.most) * (h - 5) : h + 1);
    // 过每一段的正中，段和段之间平着过渡，不会冒出比真数更高的尖
    const line = () => {
      c.beginPath();
      c.moveTo(0, top(list[0]));
      list.forEach((v, i) => {
        const [x, y] = [(i + 0.5) * step, top(v)];
        const [px, py] = [i ? (i - 0.5) * step : 0, top(list[Math.max(0, i - 1)])];
        c.bezierCurveTo((px + x) / 2, py, (px + x) / 2, y, x, y);
      });
      c.lineTo(w, top(list.at(-1)));
    };
    const wash = (strong) => {
      const g = c.createLinearGradient(0, 0, w, 0);
      const stops = list.length > 20 ? 45 : list.length;
      for (let i = 0; i < stops; i++) g.addColorStop((i + 0.5) / stops, colour((i + 0.5) / stops, strong));
      line();
      c.save();
      c.strokeStyle = g;
      c.lineWidth = strong ? 1.5 : 1;
      c.globalAlpha = strong ? 1 : 0.62;
      c.stroke();
      c.lineTo(w, h);
      c.lineTo(0, h);
      c.closePath();
      c.fillStyle = g;
      c.globalAlpha = strong ? 0.72 : 0.34;
      c.fill();
      c.restore();
    };
    /** 两头化开，不是齐齐切断。 */
    const fade = () => {
      const g = c.createLinearGradient(0, 0, w, 0);
      const e = 9 / w;
      for (const [at, a] of [[0, 1], [e, 0], [1 - e, 0], [1, 1]]) g.addColorStop(at, `rgba(0,0,0,${a})`);
      c.save();
      c.globalCompositeOperation = "destination-out";
      c.fillStyle = g;
      c.fillRect(0, -2, w, h + 4);
      c.restore();
    };
    wash(false);
    if (!inRange) return fade();
    // 指着的那一段颜料更浓，别的不变
    c.save();
    c.beginPath();
    list.forEach((_, i) => { if (inRange(i)) c.rect(i * step, -2, step + 0.3, h + 4); });
    c.clip();
    c.clearRect(0, -2, w, h + 4);
    wash(true);
    c.restore();
    fade();
  };
  const have = () => {
    const { hue, grey } = count();
    const night = st.theme === "dark";
    const on = peek ? reachOf(peek.hex, st.tol) : null;
    bloom($(".hue .have"), hue, (x, strong) => hexOf(night ? (strong ? 0.74 : 0.62) : strong ? 0.72 : 0.76, strong ? 0.12 : 0.1, hAt(x)), on && on.band !== "grey" ? (i) => { const d = Math.abs(hAt((i + 0.5) / N) - on.h); return Math.min(d, 360 - d) <= on.dh; } : null);
    bloom($(".grey .have"), grey.map((_, i) => grey[9 - i]), (_, strong) => (night ? (strong ? "#b8b3c4" : "#8a8699") : strong ? "#6d6980" : "#8f8b9c"), on?.band === "grey" ? (i) => 9 - i >= on.from && 9 - i <= on.to : null, true);
  };
  /** 落点附近有几张，写在直方图旁边，不伸到画上。 */
  const say = () => {
    const el = $(".ruler-tip");
    if (!el) return;
    el.hidden = !peek;
    if (!peek) return;
    const { hex, own } = peek;
    const n = alone(hex).length;
    const others = st.colors.filter((c) => c !== own).length;
    const left = others ? together(hex, own).length : n;
    const name = own && pulling ? TOL[st.tol].name : nameOf(hex);
    el.innerHTML = `${pip(hex)}<b>${name}</b><span class="tip-n">${n ? `${n} 张` : "没有图"}</span>${others && n ? `<span class="tip-left" ${left ? "" : "data-none"}>${own ? "一起找" : "加上后"}${left ? `剩 ${left} 张` : "没有图"}</span>` : ""}`;
    // 贴着高亮的那一段，放不下就换到另一边
    const p = place(hex, st.tol);
    const ruler = $(".ruler");
    const host = $(p.role === "hue" ? ".hue" : ".grey");
    const x0 = host.offsetLeft;
    const right = x0 + Math.min(host.clientWidth, p.left + p.width) + 6;
    const w = el.offsetWidth;
    const l = right + w <= ruler.clientWidth ? right : x0 + Math.max(0, p.left) - w - 6;
    // 黑白那一条离上边远，牌子就放在它旁边；别的贴着上边，不挡正在选的颜料
    el.style.top = p.role === "grey" ? `${host.offsetTop + p.y - 12}px` : "";
    el.style.left = `${clamp(l, 0, ruler.clientWidth - w)}px`;
  };
  const setPeek = (next) => {
    if (next?.hex === peek?.hex && next?.own === peek?.own) return;
    peek = next;
    frames();
  };

  // ---------------------------------------------------------------- 色谱
  const cache = new Map();
  /** 一笔中灰的刮刀厚涂，只取它的肌理和刀口：把色谱压进去，就是这把刀刮出来的一条。 */
  const NEUTRAL = 138;
  const TALL = 44;
  /** 收笔利落的几种刀口：小颜料缩小以后，右端不会凹成小旗子。 */
  const ENDS = [4, 10, 12, 19, 27, 28];
  const texture = (w, h, seed) => {
    const S = window.Stroke;
    const scene = { medium: "knife", seed, colors: [{ hex: "#8a8a8a", share: 1 }], width: w, height: h, scale: size(), night: st.theme === "dark", paper: getComputedStyle($(".ruler-panel")).backgroundColor, focus: -1 };
    const { width, height } = S.sizeOf(scene);
    const img = new ImageData(width, height);
    S.render(scene, img.data);
    return img;
  };
  const lane = (canvas, key, seed, at) => {
    const [w, h] = [canvas.clientWidth, canvas.clientHeight];
    if (!w || !h) return; // 特写里没露出来的那一条
    const k = `${key}/${w}/${h}/${st.theme}`;
    let img = cache.get(k);
    if (!img) {
      // 画法按 48 像素高的一笔定的，矮了刀口会被裁平，所以先画够高再缩
      const tall = Math.max(TALL, h);
      img = texture(Math.round((w * tall) / h), tall, seed);
      const [W, H, d] = [img.width, img.height, img.data];
      for (let y = 0; y < H; y++)
        for (let x = 0; x < W; x++) {
          const o = (y * W + x) * 4;
          if (!d[o + 3]) continue;
          const rgb = at((x + 0.5) / W, inner((y + 0.5) / H));
          // 肌理只调明暗，压轻一些，颜色仍认得准
          const lift = (d[o] - NEUTRAL) / NEUTRAL;
          for (const c of [0, 1, 2]) d[o + c] = lift > 0 ? rgb[c] + (255 - rgb[c]) * Math.min(1, lift * 0.62) : rgb[c] * (1 + lift * 0.72);
        }
      cache.set(k, img);
    }
    canvas.width = img.width;
    canvas.height = img.height;
    canvas.getContext("2d").putImageData(img, 0, 0);
  };
  const dabs = () => {
    for (const el of $$("[data-paint]")) {
      if (el.firstChild) continue;
      const { h, paint: hex } = el.dataset;
      // 常用色跟着窗口长短，窗口宽了就抹长一点，不留大片空
      const own = st.fold ? null : el.closest(".preset");
      if (own && !own.clientWidth) continue; // 特写里没露出来的常用色
      const w = own ? own.clientWidth - 10 : +el.dataset.w;
      const canvas = document.createElement("canvas");
      el.append(canvas);
      el.style.width = `${w}px`;
      el.style.height = `${h}px`;
      const seed = ENDS[parseInt(hex.slice(1), 16) % ENDS.length];
      const tall = Math.max(TALL, +h);
      paint(canvas, { id: hex, medium: "knife", seed, colors: [{ hex, share: 1 }], width: (w * tall) / h, height: tall });
    }
  };
  const rulerPaint = () => {
    dabs();
    if (!$(".ruler-panel")) return;
    lane($(".hue .vivid"), "vivid", 7, vividRgb);
    lane($(".hue .muted"), "muted", 15, (x, y) => rgbOf(LAt(y, "muted"), MUTE, hAt(x)));
    const steps = $(".grey .steps");
    if (steps.clientWidth) paint(steps, { id: "steps", medium: "knife", seed: 5, colors: Array.from({ length: 10 }, (_, i) => ({ hex: stepHex(9 - i), share: 0.1 })), width: (steps.clientWidth * TALL) / steps.clientHeight, height: TALL });
    frames();
  };

  // ---------------------------------------------------------------- 手势：点空处加一种，拖框改颜色，拖框边改宽窄
  const hoverRuler = (e) => {
    if (pulling || window.App.dragging) return;
    const p = e.target.closest?.(".preset");
    if (p) {
      const own = st.colors.find((c) => c.hex === p.dataset.hex);
      return setPeek({ hex: p.dataset.hex, own });
    }
    const f = e.target.closest?.(".frame");
    if (f) return setPeek({ hex: st.colors[+f.dataset.i].hex, own: st.colors[+f.dataset.i] });
    const host = e.target.closest?.("[data-role]");
    if (host && ["hue", "grey"].includes(host.dataset.role)) return setPeek({ hex: colorAt(host.dataset.role, host.getBoundingClientRect(), e.clientX, e.clientY) });
    if (!window.App.q.has("hover") && !window.App.q.has("pull")) setPeek(null);
  };
  const drag = (e, move, end) => {
    e.preventDefault();
    window.App.dragging = true;
    const go = (ev) => move(ev);
    const stop = () => { removeEventListener("pointermove", go); removeEventListener("pointerup", stop); window.App.dragging = false; end?.(); };
    addEventListener("pointermove", go);
    addEventListener("pointerup", stop);
  };
  /** 框边拖到哪里，落在哪一档。mid 是抓住的那个框的正中：按它算，拖过头也不会绕到色相另一头又变窄。 */
  const tolAt = (hex, host, clientX, mid) => {
    const b = host.getBoundingClientRect();
    const r = reachOf(hex, 0);
    if (r.band === "grey") {
      const off = Math.abs((clientX - b.left) / (b.width / 10) - (9 - r.at + 0.5));
      return off < 1 ? 0 : off < 2.5 ? 1 : 2;
    }
    const off = (Math.abs(clientX - b.left - mid) / b.width) * 360;
    const [a, m, z] = [0, 1, 2].map((t) => reachOf(hex, t).dh);
    return off < (a + m) / 2 ? 0 : off < (m + z) / 2 ? 1 : 2;
  };
  const refresh = () => { frames(); window.App.drawResults(); };
  const press = (e) => {
    const host = e.target.closest("[data-role]");
    if (!host || !["hue", "grey"].includes(host.dataset.role)) return false;
    const role = host.dataset.role;
    const frame = e.target.closest(".frame");
    if (e.target.closest(".grip")) {
      st.cur = +frame.dataset.i;
      const c = st.colors[st.cur];
      const mid = parseFloat(frame.style.left) + parseFloat(frame.style.width) / 2;
      pulling = true;
      peek = { hex: c.hex, own: c };
      frames();
      drag(e, (ev) => { const t = tolAt(c.hex, host, ev.clientX, mid); if (t !== st.tol) { st.tol = t; refresh(); window.App.drawTol(); } }, () => { pulling = false; peek = null; window.App.draw(); });
      return true;
    }
    const box = host.getBoundingClientRect();
    let c;
    if (frame) {
      // 按住框只是选中它，挪开几像素才算改颜色
      st.cur = +frame.dataset.i;
      c = st.colors[st.cur];
    } else {
      c = window.App.add(colorAt(role, box, e.clientX, e.clientY));
      if (!c) return true;
    }
    peek = { hex: c.hex, own: c };
    refresh();
    const from = [e.clientX, e.clientY];
    let moved = false;
    drag(e, (ev) => {
      if (!moved && Math.hypot(ev.clientX - from[0], ev.clientY - from[1]) < 4) return;
      moved = true;
      const over = document.elementFromPoint(ev.clientX, ev.clientY)?.closest?.("[data-role=hue],[data-role=grey]") ?? host;
      const hex = colorAt(over.dataset.role, over.getBoundingClientRect(), ev.clientX, ev.clientY);
      if (twin(hex, c)) return; // 不和已有的一种重叠成同一种
      c.hex = hex;
      peek = { hex, own: c };
      refresh();
    }, () => { peek = null; window.App.draw(); });
    return true;
  };
  /** 键盘：框得到焦点后，方向键一点点挪。 */
  const nudge = (e) => {
    const f = e.target.closest?.(".frame");
    const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }[e.key];
    if (!f || !step) return false;
    e.preventDefault();
    st.cur = +f.dataset.i;
    const c = st.colors[st.cur];
    const { L, h } = lch(c.hex);
    const r = reachOf(c.hex, 0);
    c.hex = r.band === "grey" ? stepHex(clamp(r.at - step[0] + step[1], 0, 9)) : r.band === "muted" ? hexOf(clamp(L + step[1] * 0.03, SPAN.muted[1], SPAN.muted[0]), MUTE, h + step[0] * 4) : vividAt(L + step[1] * 0.03, (h + step[0] * 4 + 360) % 360);
    window.App.draw();
    $(`.frame[data-i="${st.cur}"]`)?.focus();
    return true;
  };

  /** 截图用：把指针停在某处，或者停在拖框边的半路。 */
  const hold = () => {
    const { q, parse } = window.App;
    if (q.has("hover")) setPeek({ hex: parse(q.get("hover"))[0].hex });
    if (q.has("pull")) { pulling = true; peek = { hex: st.colors[st.cur].hex, own: st.colors[st.cur] }; frames(); }
  };

  Object.assign(window.App, { panel, rulerPaint, dabs, colorAt, hoverRuler, press, nudge, hold, drag, tolSeg, clearPeek: () => { peek = null; } });
})();
