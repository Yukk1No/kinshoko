// 画、动作与对照页的控制条。
(() => {
  const { nameOf, TOL, IMAGES, MOST } = window.Lib;
  const A = window.App;
  const { st, q, $, $$, byId, parse, results, colorsOf, icon } = A;
  const app = $("#app");

  function shell() {
    document.documentElement.dataset.theme = st.theme;
    st.narrow = app.clientWidth < 1000;
    app.innerHTML = `<div class="app app-shell">${A.rail()}<div class="app-column"><div class="app-workspace"><div class="app-body">${st.side && !st.narrow ? A.side() : ""}<div class="main-shadow"><main class="app-main main"><header class="k-page-topbar topbar"></header><div class="sub"></div><div class="stage"><div class="wall" role="listbox" aria-label="图片墙"></div></div><div class="view-slot"></div><div class="wall-lens" hidden></div><div class="toasts"></div></main></div>${st.insp ? A.inspector() : ""}</div></div></div></div>`;
    app.style.setProperty("--inspector-width", st.narrow ? "280px" : "320px");
    draw();
  }
  function draw() {
    const main = $(".app-main");
    st.fold = main.clientWidth < 600; // 查找框放不下条件，收成一颗钮，条件写在下面一条里
    app.toggleAttribute("data-fold", st.fold);
    app.toggleAttribute("data-picking", st.picking);
    st.cur = A.clamp(st.cur, 0, Math.max(0, st.colors.length - 1));
    const list = results();
    $(".topbar").innerHTML = A.topbar(list.length);
    $(".sub").innerHTML = A.panel(list.length);
    drawWall(list);
    A.rulerPaint();
    A.lookPaint();
    drawToast();
    controls();
  }
  function drawWall(list = results()) {
    const el = $(".wall");
    el.innerHTML = A.wall(list, el.clientWidth - 24);
  }
  /** 拖着的时候只换墙和张数，尺子自己画自己的。 */
  A.drawResults = () => {
    const list = results();
    drawWall(list);
    for (const el of $$(".result-count, .cond-count")) el.textContent = `${list.length} 张`;
    controls();
  };
  A.drawTol = () => { const old = $(".tol-seg"); if (old) old.outerHTML = A.tolSeg(); };
  A.draw = draw;
  const drawView = () => { $(".view-slot").innerHTML = A.viewer(); A.viewerPaint(); };
  const drawInsp = () => {
    const el = $(".insp-body");
    if (el) el.innerHTML = A.inspBody();
    A.lookPaint();
  };
  /** 色卡只换读数，指针底下的按钮不会被抽走。 */
  const redrawLook = () => {
    const old = $(".insp-look");
    if (!old) return;
    const next = document.createElement("div");
    next.innerHTML = A.look(byId(st.sel));
    $(".insp-reading", old).replaceWith($(".insp-reading", next));
    $(".insp-values", old).setAttribute("aria-pressed", st.values);
    $(".insp-stroke", old).toggleAttribute("data-values", st.values);
    A.lookPaint();
  };
  const drawToast = () => {
    const el = $(".toasts");
    if (el) el.innerHTML = st.toast ? `<div class="mini-toast" role="status"><span>${st.toast.text}</span>${st.toast.undo ? '<button class="k-btn is-quiet is-sm" data-act="undo">撤销</button>' : ""}</div>` : "";
  };
  let toastTimer = 0;
  A.toast = (text, undo) => {
    st.toast = { text, undo };
    drawToast();
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { st.toast = null; drawToast(); }, undo ? 6000 : 2600);
  };

  // ---------------------------------------------------------------- 动效。只有一个主角：展开时三条笔触依次刮出来
  const [EASE, SPRING] = ["cubic-bezier(0.2, 0.8, 0.2, 1)", "cubic-bezier(0.2, 0.9, 0.25, 1.05)"];
  const still = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
  const play = (el, frames, duration, delay = 0, easing = EASE) => el?.animate(frames, { duration, delay, easing, fill: "backwards" });
  /** 一笔从左往右刮出来。 */
  A.sweep = (el, go = true, delay = 0) => { if (go && !still()) play(el, [{ clipPath: "inset(-8px 100% -8px 0)" }, { clipPath: "inset(-8px -8px -8px 0)" }], 360, delay); };
  /** 选色尺开合：画作平着让开；颜色在顶栏和托盘之间只留一处。 */
  const unfold = (from) => {
    if (still()) return;
    const sub = $(".sub");
    play(sub, [{ height: `${from}px`, overflow: "clip" }, { height: `${sub.offsetHeight}px`, overflow: "clip" }], 260);
    if (st.panel) {
      $$(".hue > :is(.vivid, .muted), .grey > .steps").forEach((el, i) => A.sweep(el, true, 40 + i * 60));
      for (const el of $$(".have, .frames")) play(el, [{ opacity: 0 }, { opacity: 1 }], 200, 260);
      play($(".color-btn > .k-badge, .fold-find > .k-badge"), [{ scale: 0.4, opacity: 0 }, { scale: 1, opacity: 1 }], 220, 80, SPRING);
    } else $$(".color-chip").forEach((el, i) => play(el, [{ opacity: 0, translate: "10px 0" }, { opacity: 1, translate: "0 0" }], 200, i * 30));
  };

  // ---------------------------------------------------------------- 动作
  let copyTimer = 0;
  /** 整个原型里只有这一处写剪贴板。 */
  const copy = (text) => {
    navigator.clipboard?.writeText(text).catch(() => {});
    st.clip = text;
    st.copied = text;
    const show = () => { redrawLook(); A.drops(); };
    clearTimeout(copyTimer);
    copyTimer = setTimeout(() => { st.copied = null; show(); }, 1400);
    show();
    controls();
  };
  const top = () => { $(".wall").scrollTop = 0; };
  const acts = {
    panel() { const from = $(".sub").offsetHeight; st.panel = !st.panel; A.clearPeek(); queueMicrotask(() => unfold(from)); },
    chip(d) { st.cur = +d.i; if (!st.panel) acts.panel(); },
    cur(d) { st.cur = +d.i; },
    "color-x"(d) { A.drop(st.colors[+d.i]); A.clearPeek(); },
    "group-x"(d) { const c = st.colors[+d.i]; for (const o of c.any ? st.colors.filter((k) => k.any) : [c]) A.drop(o); },
    "colors-clear"() { st.colors = []; st.cur = 0; A.clearPeek(); },
    /** 换一只托盘；换完看着原来那只里剩下的一种，接着点还能再换。 */
    move(d) {
      const c = st.colors[+d.i];
      c.any = !c.any;
      const left = st.colors.findIndex((o) => o.any !== c.any);
      if (left >= 0) st.cur = left;
    },
    tag(d) { st.tags = st.tags.includes(d.v) ? st.tags.filter((t) => t !== d.v) : [...st.tags, d.v]; },
    clear() { Object.assign(st, { tags: [], colors: [], cur: 0 }); },
    preset(d) {
      const own = st.colors.find((c) => c.hex === d.hex);
      if (own) A.drop(own); else A.add(d.hex);
      top();
    },
    tol(d) { st.tol = +d.v; },
    pick() { st.picking = !st.picking; $(".wall-lens").hidden = true; },
    scope(d) { st.scope = d.v; shell(); return false; },
    insp() { st.insp = !st.insp; shell(); if (st.view) drawView(); return false; },
    side() { st.side = !st.side; shell(); if (st.view) drawView(); return false; },
    values() { st.values = !st.values; redrawLook(); return false; },
    copy(d) { copy(d.hex.toUpperCase()); return false; },
    "copy-all"() { copy(colorsOf(byId(st.sel)).map((c) => c.hex.toUpperCase()).join(" ")); return false; },
    /** 找同色圆点：点一下加进来，接着点就叠加，再点一下去掉。 */
    find(d) {
      const own = st.colors.find((c) => c.hex === d.hex);
      if (own) A.drop(own); else if (st.colors.length >= MOST) A.toast(`最多同时找 ${MOST} 种颜色`); else { st.colors.push({ hex: d.hex, any: false }); st.cur = st.colors.length - 1; }
      top();
    },
    "view-back"() { st.view = null; drawView(); return false; },
    "view-fit"() { st.view.zoom = null; A.viewerPaint(); return false; },
    "view-drop"() { Object.assign(st.view, { drop: !st.view.drop, at: null, live: null }); drawView(); return false; },
    "view-step"(d) { const i = IMAGES.indexOf(byId(st.view.id)); open(IMAGES[(i + +d.v + IMAGES.length) % IMAGES.length].id, st.view.drop); return false; },
    /** 小卡片上写着库里有几张，点了就正好看到这几张：到整个图库里只找这一种。 */
    "view-find"(d) {
      const before = { scope: st.scope, tags: st.tags, colors: st.colors, cur: st.cur };
      Object.assign(st, { scope: "all", tags: [], colors: [{ hex: d.hex, any: false }], cur: 0, view: null });
      shell();
      A.toast(`正在整个图库里找${nameOf(d.hex)}`, () => { Object.assign(st, before); shell(); });
      return false;
    },
    undo() { const back = st.toast?.undo; st.toast = null; back?.(); return false; },
  };
  const open = (id, drop = false) => {
    st.view = { id, zoom: null, drop, live: null, at: null };
    st.sel = id;
    drawInsp();
    drawView();
  };
  app.addEventListener("click", (e) => {
    const b = e.target.closest("[data-act]");
    if (b) {
      if (acts[b.dataset.act]?.(b.dataset, e) !== false) {
        const keep = b.dataset;
        const byKey = e.detail === 0;
        draw();
        if (byKey) $$(`[data-act="${keep.act}"]`).find((n) => ["v", "i", "hex"].every((k) => n.dataset[k] === keep[k]))?.focus();
      }
      return;
    }
    if (st.view) return e.target.closest(".viewer-stage") ? A.viewerClick(e) : undefined;
    const it = e.target.closest(".card");
    if (!it) return;
    if (st.picking) return A.wallPick(it, e).then((hex) => { A.add(hex); st.picking = false; $(".wall-lens").hidden = true; draw(); });
    st.sel = it.dataset.id;
    st.look = st.dot = -1;
    drawWall();
    drawInsp();
  });
  app.addEventListener("dblclick", (e) => { const it = e.target.closest(".card"); if (it && !st.picking) open(it.dataset.id); });

  // 指着色卡的哪一段、哪个圆点；离开整块才收
  app.addEventListener("pointerover", (e) => {
    const b = e.target.closest(".stroke-hits > button");
    const d = e.target.closest(".find-row > button");
    const look = b ? +b.dataset.i : -1;
    const dot = d ? +d.dataset.i : -1;
    if (q.has("look") || q.has("dot")) return;
    if (look !== st.look || dot !== st.dot) { st.look = look; st.dot = dot; redrawLook(); }
  });
  app.addEventListener("focusin", (e) => {
    if (!e.target.matches(":focus-visible")) return;
    const b = e.target.closest(".stroke-hits > button, .find-row > button");
    const at = b?.closest(".find-row") ? "dot" : "look";
    if (!b || st[at] === +b.dataset.i) return;
    st.look = st.dot = -1;
    st[at] = +b.dataset.i;
    redrawLook();
    $(`${at === "dot" ? ".find-row" : ".stroke-hits"} > button[data-i="${st[at]}"]`).focus();
  });
  app.addEventListener("pointermove", (e) => {
    if (st.view) return A.viewerMove(e);
    if ($(".ruler-panel")) A.hoverRuler(e);
    if (st.picking) A.wallLens(e);
  });
  app.addEventListener("pointerdown", (e) => { if (e.button === 0) A.press(e); });
  app.addEventListener("wheel", (e) => { if (st.view) A.viewerWheel(e); }, { passive: false });

  // 把一种颜色拖到另一只托盘里，和点“放入”一样
  app.addEventListener("dragstart", (e) => { const s = e.target.closest?.(".slip"); if (s) { e.dataTransfer.setData("text/plain", nameOf(st.colors[+s.dataset.i].hex)); st.held = +s.dataset.i; } });
  app.addEventListener("dragover", (e) => {
    const t = e.target.closest?.(".tray[data-any]");
    for (const el of $$(".tray[data-over]")) if (el !== t) el.removeAttribute("data-over");
    if (t && st.held >= 0) { e.preventDefault(); t.dataset.over = ""; }
  });
  app.addEventListener("drop", (e) => { const t = e.target.closest?.(".tray[data-any]"); if (t && st.held >= 0) { e.preventDefault(); st.colors[st.held].any = t.dataset.any === "1"; st.cur = st.held; st.held = -1; draw(); } });
  app.addEventListener("dragend", () => { st.held = -1; for (const el of $$(".tray[data-over]")) el.removeAttribute("data-over"); });

  addEventListener("keydown", (e) => {
    if (e.isComposing) return;
    if (e.target.dataset?.role === "input") {
      if (e.key === "Enter" && e.target.value.trim()) { st.tags.push(e.target.value.trim()); draw(); }
      return;
    }
    if (A.nudge(e)) return;
    if (e.key === "Delete" && e.target.closest?.(".frame, .slip")) { A.drop(st.colors[st.cur]); return draw(); }
    if (st.view) {
      const at = st.view.at;
      const hex = $(".drop-card [data-hex]")?.dataset.hex;
      if (e.key === "Escape") {
        e.preventDefault();
        if (at) { st.view.at = st.view.live = null; A.drops(); } else if (st.view.drop) acts["view-drop"](); else acts["view-back"]();
      } else if (e.key === "i" || e.key === "I") acts["view-drop"]();
      else if (at && hex && (e.key === "c" || e.key === "C") && !e.ctrlKey && !e.metaKey) copy(hex.toUpperCase());
      else if (at && hex && e.key === "Enter" && !e.target.closest?.("button")) { e.preventDefault(); acts["view-find"]({ hex }); }
      else if (e.key === "ArrowLeft" || e.key === "ArrowRight") acts["view-step"]({ v: e.key === "ArrowLeft" ? -1 : 1 });
      return;
    }
    if (e.key === "Enter" && e.target.matches?.(".card")) open(e.target.dataset.id);
    if (e.key !== "Escape") return;
    if (st.picking) st.picking = false; else if (st.panel) st.panel = false; else return;
    $(".wall-lens").hidden = true;
    draw();
  });

  // ---------------------------------------------------------------- 对照页自己的控制条，不属于产品
  const bar = $("#bar");
  const base = { tags: [], panel: true, view: null, picking: false, look: -1, dot: -1, tol: 1, cur: 0, scope: "smart" };
  const SCENES = {
    mix: { name: "同时有和任选其一", set: () => ({ colors: parse("灰紫,+樱粉,+暖黄"), sel: "w01" }) },
    first: { name: "还没选颜色", set: () => ({ colors: [], scope: "all", sel: "g01" }) },
    near: { name: "两种相近的蓝", set: () => ({ colors: parse("#2b4f9e,天蓝"), scope: "all", sel: "blue-twin" }) },
    grey: { name: "纸白和墨黑", set: () => ({ colors: parse("纸白,墨黑"), scope: "all", tol: 2, sel: "white-rabbit" }) },
    drop: { name: "看图取色", set: () => ({ colors: [], scope: "all", sel: "g01", view: { id: "g01", zoom: null, drop: true, live: null, at: null } }) },
  };
  let scene = "mix";
  const opt = (k, v, name, on) => `<button data-bar="${k}" data-v="${v}" aria-pressed="${on}">${name}</button>`;
  function controls() {
    if (bar.hidden) return;
    bar.innerHTML = `<div>${opt("theme", "light", "日间", st.theme === "light")}${opt("theme", "dark", "夜间", st.theme === "dark")}</div><div>${Object.entries(SCENES).map(([k, s]) => opt("scene", k, s.name, scene === k)).join("")}</div><div>${opt("size", "wide", "宽窗口", !app.dataset.narrow)}${opt("size", "narrow", "640 × 480", !!app.dataset.narrow)}</div><p>剪贴板：<b>${st.clip ?? "没动过"}</b></p>`;
  }
  bar.addEventListener("click", (e) => {
    const b = e.target.closest("[data-bar]");
    if (!b) return;
    const { bar: k, v } = b.dataset;
    if (k === "theme") st.theme = v;
    if (k === "size") {
      if (v === "narrow") { app.dataset.narrow = "1"; Object.assign(st, { insp: false, panel: false }); } else { delete app.dataset.narrow; Object.assign(st, { insp: true, panel: true }); }
    }
    if (k === "scene") { scene = v; Object.assign(st, base, SCENES[v].set()); if (app.dataset.narrow) st.panel = false; }
    shell();
    drawView();
  });
  if (q.has("embed")) bar.hidden = true;
  if (q.has("part")) app.dataset.part = q.get("part");
  addEventListener("resize", () => { shell(); drawView(); });
  document.fonts.ready.then(async () => {
    // 色卡特写用：正在按这张图的第几种颜色找
    if (q.has("find")) st.colors = q.get("find").split(",").filter(Boolean).map((i) => ({ hex: colorsOf(byId(st.sel))[+i].hex, any: false }));
    if (st.view) st.sel = q.get("sel") ?? st.view.id;
    shell();
    if (st.view) { $(".view-slot").innerHTML = A.viewer(); await A.viewerPaint(); }
    if (st.view && q.has("copied")) { st.copied = $(".drop-hex").textContent; await A.viewerPaint(); }
    if (q.has("copied") && !st.view) { st.copied = colorsOf(byId(st.sel))[+q.get("copied")].hex.toUpperCase(); redrawLook(); }
    A.hold();
    document.documentElement.dataset.ready = "1";
  });
})();
