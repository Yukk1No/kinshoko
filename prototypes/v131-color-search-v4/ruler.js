// 选色区：顶栏下面推开的一条，不盖在画上。
// 上面一句话写着在找什么；中间一幅水彩：远山是每种颜色有多少图，山下鲜艳一笔、灰调一笔，右边墨分十色；最下面一排试色。
// 选中的地方颜料是足的，别处加水冲淡，和详情色卡“看其中一种”是同一个办法。记号怎么画在 mark.js。
(() => {
  const { lch, PRESETS, nameOf, TOL, stepOf, reachOf } = window.Lib;
  const { st, $, $$, icon, tip, clamp, pool, alone, together, twin, groups } = window.App;
  const { BLEED, GREYS, xOf, yOf, hAt, washHex, washAt, spectrum, inks, compose, dabTag, dabs, paperOf } = window.Wash;

  // ---------------------------------------------------------------- 条件是一句话：散在纸上的每种都要有，盛在同一只碟里的有一种就行
  const slip = (c) => {
    const i = st.colors.indexOf(c);
    const name = nameOf(c.hex);
    return `<span class="slip" draggable="true" data-i="${i}" ${i === st.cur ? "data-on" : ""}><button class="slip-main" data-act="cur" data-i="${i}" aria-pressed="${i === st.cur}" ${tip(`微调${name}`)}>${dabTag(c.hex, 22, 15)}<span>${name}</span></button><button class="k-token-action is-20" data-act="color-x" data-i="${i}" ${tip(`去掉${name}`)}>${icon("X", 12)}</button></span>`;
  };
  /** 换一边：碟里是“＋灰紫”，碟外写“改为任选其一”或“也要有”。写明动的是哪一种。 */
  const take = (any, empty) => {
    const name = nameOf(st.colors[st.cur].hex);
    return `<button class="tray-take" data-act="move" data-i="${st.cur}" ${tip(any ? `${name}放进任选其一` : `${name}改为一定要有`)}>${empty || !any ? "" : icon("Plus", 12, 2)}<span>${any ? (empty ? `${st.fold ? "" : name}改为任选其一` : name) : `${name}也要有`}</span></button>`;
  };
  const join = (list, word) => list.map((c, i) => `${i ? `<em>${word}</em>` : ""}${slip(c)}`).join("");
  const trays = () => {
    const n = st.colors.length;
    if (!n) return '<span class="cond-say">点一种颜色就开始找，可以接着点几种</span>';
    if (n === 1) return `<span class="tray"><span class="tray-name">画里有</span>${slip(st.colors[0])}</span><span class="cond-say">再点一种，就找两种都有的图</span>`;
    const all = st.colors.filter((c) => !c.any);
    const any = st.colors.filter((c) => c.any);
    const cur = st.colors[st.cur];
    const must = all.length ? `<span class="tray" data-any="0">${st.fold && n > 2 ? "" : '<span class="tray-name">同时有</span>'}${join(all, "和")}</span>` : "";
    const dish = any.length
      ? `${all.length ? `<em class="tray-and">${st.fold ? "和" : "并且"}</em>` : ""}<span class="tray is-dish" data-any="1"><span class="tray-name">任选其一</span>${join(any, "或")}${cur.any ? "" : take(true)}</span>`
      : `<span class="tray is-offer" data-any="1">${take(true, true)}</span>`;
    return `${must}${dish}${cur.any ? `<span class="tray is-offer" data-any="0">${take(false)}</span>` : ""}`;
  };
  const tolSeg = () => `<div class="k-seg is-paper tol-seg" role="radiogroup" aria-label="找多宽">${TOL.map((t, i) => `<button type="button" class="k-seg-item" role="radio" data-act="tol" data-v="${i}" aria-checked="${i === st.tol}" ${i === st.tol ? "data-checked" : ""}><span>${t.name}</span></button>`).join("")}</div>`;
  const pickButton = () => `<button class="k-icon-btn" data-act="pick" aria-pressed="${st.picking}" ${tip("从图上取色")}>${icon("Pipette", 16)}</button>`;

  /** 常用色：试色纸上的十三笔，名字写在下面。选中的一笔底下划一道墨。 */
  const presets = () => {
    const here = pool();
    return `<div class="presets" role="group" aria-label="常用色">${PRESETS.map((p, i) => {
      const on = st.colors.some((c) => c.hex === p.hex);
      const n = alone(p.hex, here).length;
      return `${i && PRESETS[i - 1].part !== p.part ? '<span class="preset-gap"></span>' : ""}<button class="preset" data-act="preset" data-hex="${p.hex}" aria-pressed="${on}" ${n ? "" : "data-none"} aria-label="${p.name}，${n ? `有 ${n} 张` : "没有图"}">${dabTag(p.hex, 0, st.fold ? 18 : 20)}<span class="preset-name">${p.name}</span></button>`;
    }).join("")}</div>`;
  };

  const panel = (count) => {
    if (!st.panel) return st.fold && st.colors.length ? strip(count) : "";
    const tools = st.fold
      ? `${st.colors.length ? `<span class="cond-count">${count} 张</span><button class="k-btn is-quiet is-sm" data-act="colors-clear">清空</button>` : ""}${pickButton()}<button class="k-icon-btn is-up" data-act="panel" ${tip("收起")}>${icon("ChevronDown", 16)}</button>`
      : `${tolSeg()}${pickButton()}`;
    return `<section class="ruler-panel" aria-label="按颜色找" data-many="${st.colors.length > 3 ? 1 : 0}"><div class="cond"><div class="trays">${trays()}</div><div class="cond-tools">${tools}</div></div>
      <div class="ruler"><div class="lane-names" aria-hidden="true"><span>张数</span><span>鲜艳</span><span>灰调</span></div>
      <div class="hue" data-role="hue"><canvas class="wash"></canvas><i class="ridge"></i><i class="vivid"></i><i class="muted"></i><canvas class="mark"></canvas><div class="frames"></div></div>
      <div class="grey" data-role="grey"><canvas class="wash"></canvas><i class="ridge"></i><i class="steps"></i><canvas class="mark"></canvas><div class="frames"></div></div>
      <div class="ruler-tip" role="status" hidden></div></div>
      <div class="ruler-foot">${presets()}${st.fold ? tolSeg() : ""}</div></section>`;
  };
  /** 最窄的窗口：平时只留一条，写着在找什么；每种都能直接去掉，点别处展开微调。 */
  const strip = (count) => {
    const list = groups();
    const words = list.map((g, i) => `${i ? "<em>和</em>" : ""}<span class="bits" ${g.length > 1 ? "data-any" : ""}>${g.map((c, j) => `${j ? "<em>或</em>" : ""}<span class="bit"><button class="bit-main" data-act="chip" data-i="${st.colors.indexOf(c)}" aria-label="微调${nameOf(c.hex)}">${dabTag(c.hex, 22, 15)}<span>${nameOf(c.hex)}</span></button><button class="k-token-action is-20" data-act="color-x" data-i="${st.colors.indexOf(c)}" ${tip(`去掉${nameOf(c.hex)}`)}>${icon("X", 12)}</button></span>`).join("")}</span>`).join("");
    return `<div class="strip" data-many="${st.colors.length > 4 ? 1 : 0}"><div class="strip-words">${words}</div><span class="strip-count">${count} 张</span><button class="k-btn is-quiet is-sm" data-act="colors-clear">清空</button><button class="k-btn is-quiet is-sm strip-open" data-act="panel" aria-expanded="false">微调${icon("ChevronDown", 12, 2)}</button></div>`;
  };

  // ---------------------------------------------------------------- 尺子上的位置
  const stepHex = (s) => GREYS[s];
  /** 指针所在的颜色：和画色谱用的是同一个 washColor。 */
  const colorAt = (role, box, x, y) => {
    if (role === "grey") return stepHex(9 - clamp(Math.floor(((x - box.left) / box.width) * 10), 0, 9));
    const [v, m] = [$(".hue .vivid"), $(".hue .muted")];
    const u = (x - box.left) / box.width;
    const py = y - box.top;
    const low = py >= (v.offsetTop + v.clientHeight + m.offsetTop) / 2;
    const lane = low ? m : v;
    return washHex(low ? "muted" : "vivid", u, (py - lane.offsetTop) / lane.clientHeight);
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
    const y = lane.offsetTop + yOf(r.L, r.band) * lane.clientHeight;
    const half = (r.dh / 360) * W;
    const x = xOf(r.h) * W;
    const [top, bottom] = r.both ? [v.offsetTop, m.offsetTop + m.clientHeight] : [lane.offsetTop + yOf(r.L + r.dL, r.band) * lane.clientHeight, lane.offsetTop + yOf(r.L - r.dL, r.band) * lane.clientHeight];
    return { role: "hue", r, left: x - half, width: half * 2, top, height: Math.max(12, bottom - top), x, y };
  };
  /** 色相是一圈，框跨过两头时另一头接着画。 */
  const lapsOf = (p) => {
    const W = p.role === "hue" ? $(".hue").clientWidth : 0;
    return [0, ...(W && p.left < 0 ? [W] : []), ...(W && p.left + p.width > W ? [-W] : [])];
  };
  const box = (p, cls, attr, inner = "") => lapsOf(p).map((dx) => `<div class="${cls}" ${attr} style="left:${(p.left + dx).toFixed(1)}px;width:${p.width.toFixed(1)}px;top:${p.top.toFixed(1)}px;height:${p.height.toFixed(1)}px">${inner}</div>`).join("");

  let peek = null; // 指针底下的那一种：{ hex, own?, side? }，side 是指着哪一头的把手
  let pulling = false;
  let grown = ""; // 墨横已经写给了哪一种
  const frames = () => {
    if (!$(".hue")) return;
    const html = { hue: "", grey: "" };
    const none = () => ({ ridges: [], list: [], detents: [] });
    const marks = { hue: none(), grey: none() };
    /** 选中的地方颜料是足的，正上方那一段山也是。 */
    const soak = (p, kind, seed, hex, more = {}) => {
      const ridge = $(`.${p.role} .ridge`);
      const host = $(`.${p.role}`).clientWidth;
      const lanes = (p.role === "hue" ? [".vivid", ".muted"] : [".steps"]).map((n) => { const el = $(`.${p.role} ${n}`); return [el.offsetTop, el.clientHeight]; });
      const out = marks[p.role];
      for (const dx of lapsOf(p)) {
        const x = p.left + dx;
        const inside = p.x + dx >= 0 && p.x + dx <= host;
        // 离一笔的上下边只差一点点时，就用那一笔自己的毛边
        const o = { x, y: p.top, w: p.width, h: p.height, kind, seed, hex, role: p.role, host, lanes, ...more, flushTop: lanes.some(([y]) => Math.abs(p.top - y) < 3.5), flushBottom: lanes.some(([y, h]) => Math.abs(p.top + p.height - y - h) < 5), dot: inside && kind !== "ghost" && !(p.role === "grey" && host < 200) ? [p.x + dx, p.y] : null };
        if (o.flushBottom) o.h = lanes.find(([y, h]) => Math.abs(p.top + p.height - y - h) < 5).reduce((t, v) => t + v) - o.y;
        if (kind === "detent") { out.detents.push(o); continue; }
        out.list.push(o);
        const [a, b] = [Math.max(-BLEED, x), Math.min(host + BLEED, x + p.width)];
        out.ridges.push({ x: a, y: -BLEED, w: b - a, h: ridge.clientHeight + BLEED });
      }
    };
    st.colors.forEach((c, i) => {
      const p = place(c.hex, st.tol);
      const on = i === st.cur;
      if (on && pulling) TOL.forEach((_, t) => { if (t !== st.tol) soak(place(c.hex, t), "detent", t + 5, c.hex); });
      soak(p, on ? "on" : "set", i * 3 + 1, c.hex, { near: peek?.own === c, hot: peek?.own === c ? peek.side : 0 });
      html[p.role] += box(p, "frame", `data-i="${i}" ${on ? "data-on" : ""} tabindex="0" role="slider" aria-label="${nameOf(c.hex)}，${TOL[st.tol].name}" aria-valuetext="${nameOf(c.hex)}"`, '<i class="grip is-l"></i><i class="grip is-r"></i>');
    });
    if (peek && !peek.own) soak(place(peek.hex, st.tol), "ghost", 40, peek.hex);
    // 正在微调的画在最后，叠着也看得全
    for (const m of Object.values(marks)) m.list.sort((a, b) => (a.kind === "on") - (b.kind === "on"));
    $(".hue .frames").innerHTML = html.hue;
    $(".grey .frames").innerHTML = html.grey;
    soaked = marks;
    // 换了一种来微调，墨横从左到右写一遍；拖着的时候不重写
    const now = st.colors.length ? `${st.cur}/${st.colors.length}/${st.theme}` : "";
    const write = now !== grown;
    grown = now;
    // 还没选时整张都是足料；选了以后别处冲淡；指针回到色谱上要接着挑，颜料回来一半
    soakTo(!st.colors.length ? (peek ? 0.55 : 1) : pulling ? 0.12 : peek ? 0.42 : 0, write);
    say();
  };

  let sheets = null;
  let soaked = null;
  let wet = 1;
  let grow = 1;
  let wetTimer = 0;
  const lay = () => {
    if (!sheets || !soaked || !$(".hue .wash")) return;
    for (const role of ["hue", "grey"]) {
      if (!sheets[role]) continue;
      const [full, thin] = sheets[role];
      const host = $(`.${role}`);
      const e = { ...soaked[role], full, thin, night: st.theme === "dark", grow };
      full.ridge = $(".ridge", host).clientHeight + 0.5;
      compose($(".wash", host), sheets[role], e.ridges, wet, (c) => window.Mark.below(c, st.mark, e));
      window.Mark.above($(".mark", host), st.mark, host.clientWidth, host.clientHeight, e);
    }
  };
  const still = matchMedia("(prefers-reduced-motion: reduce)").matches || window.App.q.has("embed");
  const soakTo = (goal, write) => {
    cancelAnimationFrame(wetTimer);
    if (still || (!write && grow === 1 && Math.abs(goal - wet) < 0.01)) { wet = goal; grow = 1; return lay(); }
    const [from, t0, g0] = [wet, performance.now(), write ? 0 : grow];
    const go = (t) => {
      const k = (ms) => 1 - (1 - clamp((t - t0) / ms, 0, 1)) ** 3;
      wet = from + (goal - from) * k(180);
      grow = g0 + (1 - g0) * k(260);
      lay();
      if (t - t0 < 260) wetTimer = requestAnimationFrame(go);
    };
    grow = g0;
    lay();
    wetTimer = requestAnimationFrame(go);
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
    counts = { hue, grey, key, most: Math.max(1, ...hue, ...grey) };
    return counts;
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
    el.innerHTML = `${dabTag(hex, 18, 12)}<b>${name}</b><span class="tip-n">${n ? `${n} 张` : "没有图"}</span>${others && n ? `<span class="tip-left" ${left ? "" : "data-none"}>${own ? "一起找" : "加上后"}${left ? `剩 ${left} 张` : "没有图"}</span>` : ""}`;
    dabs(el);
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
    if (next?.hex === peek?.hex && next?.own === peek?.own && next?.side === peek?.side) return;
    peek = next;
    frames();
  };

  // ---------------------------------------------------------------- 上色
  const lanesIn = (host, names) => Object.fromEntries(names.map((n) => { const el = $(`.${n}`, host); return [n, [el.offsetTop, el.clientHeight]]; }));
  const rulerPaint = () => {
    dabs($(".sub"));
    if (!$(".ruler-panel")) return;
    const night = st.theme === "dark";
    const [hue, grey] = [$(".hue"), $(".grey")];
    const paper = paperOf($(".ruler"));
    const n = count();
    sheets = {
      hue: hue.clientWidth ? spectrum(hue.clientWidth, hue.clientHeight, lanesIn(hue, ["ridge", "vivid", "muted"]), n, night, paper) : null,
      grey: grey.clientWidth ? inks(grey.clientWidth, grey.clientHeight, lanesIn(grey, ["ridge", "steps"]), n, night, paper) : null,
    };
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
    if (f) return setPeek({ hex: st.colors[+f.dataset.i].hex, own: st.colors[+f.dataset.i], side: e.target.matches(".is-l") ? -1 : e.target.matches(".is-r") ? 1 : 0 });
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
      peek = { hex: c.hex, own: c, side: e.target.matches(".is-l") ? -1 : 1 };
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
    c.hex = r.band === "grey" ? stepHex(clamp(r.at - step[0] + step[1], 0, 9)) : washAt(r.band, L + step[1] * 0.03, (h + step[0] * 4 + 360) % 360);
    window.App.draw();
    $(`.frame[data-i="${st.cur}"]`)?.focus();
    return true;
  };

  /** 截图用：把指针停在某处，或者停在拖框边的半路。 */
  const hold = () => {
    const { q, parse } = window.App;
    if (q.has("hover")) setPeek({ hex: parse(q.get("hover"))[0].hex });
    if (q.has("pull")) { pulling = true; peek = { hex: st.colors[st.cur].hex, own: st.colors[st.cur], side: 1 }; frames(); }
  };

  Object.assign(window.App, { panel, rulerPaint, hoverRuler, press, nudge, hold, drag, tolSeg, clearPeek: () => { peek = null; } });
})();
