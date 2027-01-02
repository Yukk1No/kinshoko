// 色谱尺：顶栏下面推开的一条，不盖在画上。
// 上面一句写着在找什么；尺子上边是每种颜色有多少图，中间鲜艳，下面灰调，右边从白到黑；最下面一排常用色。
(() => {
  const { lch, maxC, rgbOf, hexOf, PRESETS, nameOf, TOL, stepOf, reachOf, paint } = window.Lib;
  const { st, $, $$, icon, tip, pip, clamp, pool, alone, together, twin, groupName, groups } = window.App;

  // ---------------------------------------------------------------- 条件：两只托盘，一只“同时有”，一只“任选其一”
  const slip = (c) => {
    const i = st.colors.indexOf(c);
    const name = nameOf(c.hex);
    return `<span class="slip" draggable="true" data-i="${i}" ${i === st.cur ? "data-on" : ""}><button class="slip-main" data-act="cur" data-i="${i}" aria-pressed="${i === st.cur}">${pip(c.hex)}<span>${name}</span></button><button class="k-token-action is-20" data-act="color-x" data-i="${i}" ${tip(`去掉${name}`)}>${icon("X", 12)}</button></span>`;
  };
  const take = (any) => {
    const c = st.colors[st.cur];
    return `<button class="tray-take" data-act="move" data-i="${st.cur}" ${tip(any ? `${nameOf(c.hex)}改成任选其一` : `${nameOf(c.hex)}改成一定要有`)}>${icon("Plus", 12, 2)}放入${pip(c.hex)}${nameOf(c.hex)}</button>`;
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
  // 三档按钮上画着框有多宽，和尺上的框是同一回事
  const glyph = (i) => `<i class="tol-mark" data-t="${i}" aria-hidden="true"></i>`;
  const tolSeg = () => `<div class="k-seg is-paper tol-seg" role="radiogroup" aria-label="找多宽">${TOL.map((t, i) => `<button type="button" class="k-seg-item" role="radio" data-act="tol" data-v="${i}" aria-checked="${i === st.tol}" ${i === st.tol ? "data-checked" : ""}>${glyph(i)}<span>${t.name}</span></button>`).join("")}</div>`;
  const pickButton = () => `<button class="k-icon-btn" data-act="pick" aria-pressed="${st.picking}" ${tip("从图上取色")}>${icon("Pipette", 16)}</button>`;

  const presets = () => {
    const here = pool();
    return `<div class="presets" role="group" aria-label="常用色">${PRESETS.map((p, i) => {
      const on = st.colors.some((c) => c.hex === p.hex);
      const n = alone(p.hex, here).length;
      return `${i && PRESETS[i - 1].part !== p.part ? '<span class="preset-gap"></span>' : ""}<button class="preset" data-act="preset" data-hex="${p.hex}" aria-pressed="${on}" ${n ? "" : "data-none"} aria-label="${p.name}，${n ? `有 ${n} 张` : "没有图"}"><span class="dab" data-paint='["${p.hex}"]' data-w="18" data-h="15"></span><span>${p.name}</span></button>`;
    }).join("")}</div>`;
  };

  const panel = (count) => {
    if (!st.panel) return st.fold && st.colors.length ? strip(count) : "";
    return `<section class="ruler-panel" aria-label="按颜色找"><div class="cond"><div class="trays">${trays()}</div><div class="cond-tools">${st.fold && st.colors.length ? `<span class="cond-count">${count} 张</span><button class="k-btn is-quiet is-sm" data-act="colors-clear">清空</button>` : ""}${tolSeg()}${pickButton()}${st.fold ? `<button class="k-icon-btn is-up" data-act="panel" ${tip("收起")}>${icon("ChevronDown", 16)}</button>` : ""}</div></div>
      <div class="ruler"><div class="lane-names" aria-hidden="true"><span>张数</span><span>鲜艳</span><span>灰调</span></div>
      <div class="hue" data-role="hue"><canvas class="have"></canvas><canvas class="vivid"></canvas><canvas class="muted"></canvas><div class="frames"></div></div>
      <div class="grey" data-role="grey"><canvas class="have"></canvas><div class="steps">${Array.from({ length: 10 }, (_, i) => `<i data-s="${9 - i}" style="background:${stepHex(9 - i)}"></i>`).join("")}</div><div class="frames"></div></div>
      <div class="ruler-tip" role="status" hidden></div></div>
      ${presets()}</section>`;
  };
  /** 最窄的窗口：平时只留一条，写着在找什么；每种都能直接去掉，点别处展开微调。 */
  const strip = (count) => {
    const list = groups();
    const words = list.map((g, i) => `${i ? "<em>和</em>" : ""}<span class="bits">${g.map((c, j) => `${j ? "<em>或</em>" : ""}<span class="bit"><button class="bit-main" data-act="chip" data-i="${st.colors.indexOf(c)}" aria-label="微调${nameOf(c.hex)}">${pip(c.hex)}<span>${nameOf(c.hex)}</span></button><button class="k-token-action is-20" data-act="color-x" data-i="${st.colors.indexOf(c)}" ${tip(`去掉${nameOf(c.hex)}`)}>${icon("X", 12)}</button></span>`).join("")}</span>`).join("");
    return `<div class="strip" data-many="${st.colors.length > 4 ? 1 : 0}"><div class="strip-words">${words}</div><span class="strip-count">${count} 张</span><button class="k-btn is-quiet is-sm" data-act="colors-clear">清空</button><button class="k-btn is-sm strip-open" data-act="panel" aria-expanded="false">微调${icon("ChevronDown", 12, 2)}</button></div>`;
  };

  // ---------------------------------------------------------------- 尺子上的位置
  const H0 = 335; // 从紫红处断开，常用的几种都离两头远
  const [TOP, BOT] = [0.94, 0.24];
  const xOf = (h) => ((h - H0 + 360) % 360) / 360;
  const hAt = (x) => (H0 + x * 360) % 360;
  const yOf = (L) => clamp((TOP - L) / (TOP - BOT), 0, 1);
  const LAt = (y) => TOP - (TOP - BOT) * clamp(y, 0, 1);
  const MUTE = 0.046;
  /** 鲜艳那一带最多这么鲜艳：再高就是颜料调不出的荧光色，也晃眼。 */
  const vividC = (L, h) => Math.min(0.185, maxC(L, h) * 0.94);
  const GREYS = Array.from({ length: 10 }, (_, s) => hexOf((s * 10 + 5 + 16) / 116, 0.004, 90));
  GREYS[9] = "#faf8f3";
  GREYS[0] = "#17161d";
  const stepHex = (s) => GREYS[s];
  /** 鲜艳那一带的最亮和最暗处颜色本来就淡，往中间收一点，免得点在鲜艳里却得到灰调。 */
  const vividAt = (L, h) => {
    let l = L;
    for (let i = 0; i < 30 && vividC(l, h) < 0.074; i++) l += (0.62 - l) * 0.12;
    return hexOf(l, vividC(l, h), h);
  };
  /** 指针所在的颜色。 */
  const colorAt = (role, box, x, y) => {
    if (role === "grey") return stepHex(9 - clamp(Math.floor(((x - box.left) / box.width) * 10), 0, 9));
    const [v, m] = [$(".hue .vivid"), $(".hue .muted")];
    const h = hAt(clamp((x - box.left) / box.width, 0, 0.999));
    const py = y - box.top;
    if (py >= m.offsetTop - 1) return hexOf(LAt((py - m.offsetTop) / m.clientHeight), MUTE, h);
    return vividAt(LAt((py - v.offsetTop) / v.clientHeight), h);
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
    const y = lane.offsetTop + yOf(r.L) * lane.clientHeight;
    const half = (r.dh / 360) * W;
    const x = xOf(r.h) * W;
    const [top, bottom] = r.both ? [v.offsetTop, m.offsetTop + m.clientHeight] : [lane.offsetTop + yOf(r.L + r.dL) * lane.clientHeight, lane.offsetTop + yOf(r.L - r.dL) * lane.clientHeight];
    return { role: "hue", r, left: x - half, width: half * 2, top, height: Math.max(12, bottom - top), x, y };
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
    const lit = new Set();
    st.colors.forEach((c, i) => {
      const p = place(c.hex, st.tol);
      const on = i === st.cur;
      if (p.role === "grey") for (let s = p.r.from; s <= p.r.to; s++) lit.add(s);
      if (on && pulling) TOL.forEach((_, t) => { if (t !== st.tol) html[p.role] += box(place(c.hex, t), "detent", `data-t="${t}"`); });
      const grips = '<i class="grip is-l"></i><i class="grip is-r"></i>';
      html[p.role] += box(p, "frame", `data-i="${i}" ${on ? "data-on" : ""} tabindex="0" role="slider" aria-label="${nameOf(c.hex)}，${TOL[st.tol].name}" aria-valuetext="${nameOf(c.hex)}"`, grips);
      // 圆点画在所有框的上面，挨着的两种都看得全
      html[p.role] += box(p, "frame-dot", "", `<i class="frame-at" ${p.role === "grey" && $(".grey").clientWidth < 200 ? "hidden" : ""} style="--own:${c.hex};left:${(p.x - p.left).toFixed(1)}px;top:${(p.y - p.top).toFixed(1)}px"></i>`);
    });
    if (peek && !peek.own) {
      const p = place(peek.hex, st.tol);
      html[p.role] += box(p, "ghost", "");
      if (p.role === "grey") for (let s = p.r.from; s <= p.r.to; s++) lit.add(s);
    }
    $(".hue .frames").innerHTML = html.hue;
    $(".grey .frames").innerHTML = html.grey;
    $(".steps").toggleAttribute("data-some", lit.size > 0);
    for (const el of $$(".steps > i")) el.toggleAttribute("data-lit", lit.has(+el.dataset.s));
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
  const have = () => {
    const { hue, grey, most } = count();
    const night = st.theme === "dark";
    const on = peek ? reachOf(peek.hex, st.tol) : null;
    const draw = (canvas, list, colour, inRange) => {
      const [w, h, k] = [canvas.clientWidth, canvas.clientHeight, size()];
      canvas.width = w * k;
      canvas.height = h * k;
      const c = canvas.getContext("2d");
      c.scale(k, k);
      const step = w / list.length;
      const gap = list.length > 20 ? 1 : 1.5;
      c.fillStyle = getComputedStyle(canvas).color;
      c.globalAlpha = 0.45;
      c.fillRect(0, h - 1, w, 1);
      list.forEach((v, i) => {
        if (!v) return;
        const bar = 3 + (v / most) * (h - 5);
        c.globalAlpha = !on || inRange(i) ? 1 : 0.28;
        c.fillStyle = colour(i);
        c.beginPath();
        c.roundRect(i * step + gap / 2, h - bar, step - gap, bar, [1.5, 1.5, 0, 0]);
        c.fill();
      });
    };
    draw($(".hue .have"), hue, (i) => { const h = hAt((i + 0.5) / N); return hexOf(night ? 0.74 : 0.7, 0.125, h); }, (i) => { if (on.band === "grey") return false; const d = Math.abs(hAt((i + 0.5) / N) - on.h); return Math.min(d, 360 - d) <= on.dh; });
    draw($(".grey .have"), grey.map((_, i) => grey[9 - i]), () => (night ? "#a39fae" : "#8b8794"), (i) => on.band === "grey" && 9 - i >= on.from && 9 - i <= on.to);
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
    el.style.left = `${clamp(l, 0, ruler.clientWidth - w)}px`;
  };
  const setPeek = (next) => {
    if (next?.hex === peek?.hex && next?.own === peek?.own) return;
    peek = next;
    frames();
  };

  // ---------------------------------------------------------------- 色谱
  const cache = new Map();
  const fill = (canvas, key, at) => {
    const [w, h] = [canvas.clientWidth, canvas.clientHeight];
    if (!w || !h) return; // 特写里没露出来的那一带
    const k = `${key}/${w}/${h}`;
    let img = cache.get(k);
    if (!img) {
      const [W, H] = [Math.round(w * size()), Math.round(h * size())];
      img = new ImageData(W, H);
      // 横着相邻的两点颜色几乎一样，隔一点算一次
      for (let y = 0; y < H; y++)
        for (let x = 0; x < W; x += 2) {
          const rgb = at((x + 1) / W, (y + 0.5) / H);
          for (const d of [0, 1]) if (x + d < W) img.data.set([...rgb, 255], (y * W + x + d) * 4);
        }
      cache.set(k, img);
    }
    canvas.width = img.width;
    canvas.height = img.height;
    canvas.getContext("2d").putImageData(img, 0, 0);
  };
  const dabs = () => {
    for (const el of $$("[data-paint]")) {
      const colors = JSON.parse(el.dataset.paint);
      const canvas = document.createElement("canvas");
      el.replaceChildren(canvas);
      el.style.width = `${el.dataset.w}px`;
      el.style.height = `${el.dataset.h}px`;
      paint(canvas, { id: colors.join(), medium: "watercolor", colors: colors.map((hex) => ({ hex, share: 1 / colors.length })), width: (el.dataset.w * 48) / el.dataset.h, height: 48 });
    }
  };
  const rulerPaint = () => {
    if (!$(".ruler-panel")) return;
    fill($(".hue .vivid"), "vivid", (x, y) => { const h = hAt(x); const L = LAt(y); return rgbOf(L, vividC(L, h), h); });
    fill($(".hue .muted"), "muted", (x, y) => rgbOf(LAt(y), MUTE, hAt(x)));
    dabs();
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
    c.hex = r.band === "grey" ? stepHex(clamp(r.at - step[0] + step[1], 0, 9)) : r.band === "muted" ? hexOf(clamp(L + step[1] * 0.03, BOT, TOP), MUTE, h + step[0] * 4) : vividAt(clamp(L + step[1] * 0.03, BOT, TOP), (h + step[0] * 4 + 360) % 360);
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

  Object.assign(window.App, { panel, rulerPaint, hoverRuler, press, nudge, hold, drag, tolSeg, clearPeek: () => { peek = null; } });
})();
