// 状态、重画与操作。地址栏参数：v=3|4 theme=light|dark view=color|viewer|image|drag|wait w=宽度 bar=0 still（不动，截图用）
(() => {
  const Q = new URLSearchParams(location.search);
  const $ = (s, el = document) => el.querySelector(s);
  const still = Q.has("still");
  const EYES = { x: 0.23, y: 0.4, w: 0.53, h: 0.15, kind: "eye" };
  const S = {
    v: Number(Q.get("v") ?? 3), theme: Q.get("theme") ?? "light", view: Q.get("view") ?? "color", w: Number(Q.get("w") ?? 0), bar: Q.get("bar") !== "0",
    drops: [], sel: 0, rel: "both", tol: 0.09, picking: false, pick: null, live: null, peek: null, last: null, hot: null, copied: null,
    sample: Lib.byId.g01, part: null, cut: 0.67, open: Q.has("open"), over: Q.get("over") ?? "find", look: Lib.byId.g01, zoom: null,
  };
  const SEED = { 3: [["#6E9AD0", 0.088, 104, 68], ["#F0F1F6", 0.08, 150, 56], ["#DDBA77", 0.09, 268, 70]], 4: [["#7A6FC0"], ["#F0B8C8"]] };
  const CUT = { 3: 0.74, 4: 0.55 };
  const seed = () => { S.drops = SEED[S.v].map(([hex, tol, x, y]) => ({ hex, tol, x, y })); S.sel = 0; };
  seed();
  S.cut = CUT[S.v];
  if (Q.get("part") === "1") S.part = EYES;
  if (Q.has("sample")) S.sample = Lib.byId[Q.get("sample")];

  const app = $("#app");
  app.innerHTML = `<header class="proto"></header><div class="room"><div class="win"><nav class="rail">${Ui.rail()}</nav><aside class="side sheet"></aside><main class="main sheet"><div class="top"></div><div class="body"><div class="clip"></div><div class="wrap"><div class="stage"><div class="deco"></div></div></div><div class="over"></div></div></main><aside class="insp sheet"></aside></div></div><canvas class="loupe" hidden></canvas><div class="tip" hidden></div><div class="ghost" hidden></div>`;
  const [winEl, stage, wrap, over, loupe, tip, ghost] = [".win", ".stage", ".wrap", ".over", ".loupe", ".tip", ".ghost"].map((s) => $(s));
  const tiles = {};
  for (const a of Lib.items) {
    const t = document.createElement("div");
    t.className = "tile";
    t.dataset.id = a.id;
    t.innerHTML = `<img src="${a.src}" alt="${a.title}" draggable="false"><canvas class="only" hidden></canvas><i class="shade"></i><i class="foot" style="background:${a.main.hex}"></i><span class="badge">${Ui.ic("GalleryVerticalEnd", 12, 2)}<b></b></span><button class="tile-act" data-act="find" data-id="${a.id}" data-tip="找相像的图" aria-label="找相像的图">${Ui.ic("ScanSearch", 16)}</button>`;
    stage.append(t);
    tiles[a.id] = t;
  }

  const night = () => S.theme === "dark";
  const find = () => {
    if (S.view === "image" || S.view === "wait") {
      const rank = Lib.likeness(S.sample, S.part);
      const strong = rank.filter((r) => r.score >= S.cut).map((r) => r.a);
      return { strong, weak: rank.filter((r) => r.score < S.cut).map((r) => r.a), list: Lib.items };
    }
    if (S.view === "drag") return { list: Lib.items.filter((a) => a.kind === "girl"), active: false };
    const ds = S.drops.map((d) => ({ ...d, lab: Color.labOf(d.hex) }));
    const groups = S.v === 3 ? Paint.pools(ds) : S.rel === "both" ? (ds.length ? [ds.map((d) => ({ ...d, tol: S.tol }))] : []) : ds.map((d) => [{ ...d, tol: S.tol }]);
    return { list: Lib.byColor(groups), active: ds.length > 0 };
  };

  let F = find();
  let box = null;
  const narrowNow = () => (S.w || winEl.clientWidth) < 760;
  function render() {
    F = find();
    const root = document.documentElement;
    root.dataset.theme = S.theme;
    const narrow = narrowNow();
    winEl.style.width = S.w ? `${S.w}px` : "";
    Object.assign(winEl.dataset, { v: S.v, view: S.view, narrow, wall: !!S.wall });
    document.body.classList.toggle("is-picking", S.picking || S.view === "viewer");
    const viewer = S.view === "viewer";
    const scheme = S.v === 3 ? Scheme3 : Scheme4;
    $(".proto").hidden = !S.bar;
    $(".proto").innerHTML = proto();
    const sideOn = S.v === 3 && !viewer && !narrow;
    const inspOn = viewer && !narrow;
    $(".side").hidden = !sideOn;
    $(".insp").hidden = !inspOn;
    if (sideOn) $(".side").innerHTML = Ui.side(S);
    if (inspOn) $(".insp").innerHTML = Ui.inspector(S, S.look);
    $(".top").innerHTML = viewer ? `${Ui.btn("back", "ArrowLeft", "返回", { text: "返回", cls: "is-quiet" })}<b class="file">${S.look.title}.png</b><span class="num">${Lib.items.indexOf(S.look) + 1} / 42</span><span class="grow"></span>${Ui.btn("pick-on", "Pipette", "取色", { key: "I", cls: "is-on" })}${Ui.btn("", "Crop", "框选局部", { key: "F1" })}${Ui.btn("find", "ScanSearch", "找相像的图").replace("data-act", `data-id="${S.look.id}" data-act`)}${narrow ? Ui.win() : ""}` : scheme.top(S, F);
    const clip = $(".clip");
    clip.hidden = !(S.v === 3 && ["image", "wait", "drag"].includes(S.view));
    if (!clip.hidden) clip.innerHTML = Scheme3.clip(S, narrow);
    wrap.hidden = viewer;
    if (!viewer) place(narrow);
    over.innerHTML = viewer ? viewerHtml(narrow) : S.v === 3 ? (S.view === "color" ? Scheme3.dish(S, F, narrow) : "") : Scheme4.lead(S, narrow);
    if (viewer) aim();
    ghosts();
    paint();
  }
  function place(narrow) {
    const [W, H] = [wrap.clientWidth, wrap.clientHeight];
    box = S.v === 3 || S.wall ? Layout.wall(S, W, H, S.view === "wait" || S.wall ? { list: Lib.items } : F) : Layout.scroll(S, W, H, F);
    stage.style.width = `${box.width}px`;
    stage.style.height = `${box.height}px`;
    for (const [id, el] of Object.entries(tiles)) {
      const t = box.tiles[id];
      const kind = t?.kind ?? "gone";
      el.className = `tile is-${kind} ${t?.odd % 2 ? "odd" : ""} ${t?.dir === "y" ? "flat" : ""} ${t?.weak ? "weak" : ""} ${t?.peek ? "peek" : ""} ${t?.wave !== undefined ? "wave" : ""}`;
      if (t && t.w) Object.assign(el.style, { left: `${t.x}px`, top: `${t.y}px`, width: `${t.w}px`, height: `${t.h}px`, zIndex: t.z ?? "" });
      if (t?.wave !== undefined) el.style.setProperty("--k", t.wave);
      el.classList.toggle("is-set", kind === "page" && t.n > 1);
      if (t?.n > 1) $(".badge b", el).textContent = t.n;
    }
    $(".deco").innerHTML = S.wall ? "" : (S.v === 3 ? Scheme3 : Scheme4).deco(S, F, box, narrow);
  }
  function paint() {
    const d = night();
    for (const c of document.querySelectorAll("canvas[data-dab]")) {
      const s = Number(c.dataset.size ?? 0);
      const [w, h] = [s || 44, s || 48];
      Object.assign(c.style, { width: `${w}px`, height: `${h}px` });
      Paint.dab(c, w, h, c.dataset.dab, d, Number(c.dataset.seed));
    }
    for (const c of document.querySelectorAll("canvas[data-stroke]")) Paint.stroke(c, 280, 48, Lib.byId[c.dataset.stroke].colors, d, Number(c.dataset.focus));
    dishPaint();
  }
  const dishPaint = () => {
    const c = $("canvas[data-dish]");
    if (!c) return;
    const { clientWidth: w, clientHeight: h } = c.parentElement;
    Object.assign(c.style, { width: `${w}px`, height: `${h}px` });
    Paint.dish(c, w, h, S.drops, night());
  };
  const proto = () => {
    const g = (act, now, list) => Ui.seg(act, now, list);
    return `<b>视觉找图 B 组</b>${g("v", String(S.v), [["3", "方案 3 调色碟"], ["4", "方案 4 折页长卷"]])}${g("theme", S.theme, [["light", "日"], ["dark", "夜"]])}${g("go", S.view, [["color", "按颜色找"], ["viewer", "看图取色"], ["image", "以图搜图"], ["drag", "拖图进来"], ["wait", "局部等待"]])}${g("width", S.w ? "640" : "0", [["0", "宽窗"], ["640", "640 窄窗"]])}`;
  };

  // —— 查看器与取色 ——
  const viewerHtml = (narrow) => `<div class="viewer"><div class="look" data-look><img src="${S.look.src}" alt="${S.look.title}" draggable="false"></div>${S.v === 3 ? `<div class="pick-at"></div>${Scheme3.saucer(S)}` : Scheme4.strip(S)}</div>`;
  const view = () => {
    const el = $("[data-look]");
    const [W, H] = [el.clientWidth, el.clientHeight];
    const z = S.zoom ?? { s: Math.min((W - 40) / S.look.w, (H - 40) / S.look.h), cx: 0.5, cy: 0.5 };
    return { ...z, W, H, x0: W / 2 - z.cx * S.look.w * z.s, y0: H / 2 - z.cy * S.look.h * z.s };
  };
  function aim() {
    const z = view();
    Object.assign($("[data-look] img").style, { left: `${z.x0}px`, top: `${z.y0}px`, width: `${S.look.w * z.s}px`, height: `${S.look.h * z.s}px` });
    if (S.pick) pinPick();
  }
  async function pinPick() {
    const board = await Lib.pixels(S.look);
    const z = view();
    const [x, y] = [z.x0 + S.pick.u * z.s, z.y0 + S.pick.v * z.s];
    Object.assign(S.pick, { x, y });
    const r = $("[data-look]").getBoundingClientRect();
    showLoupe(board, S.pick.u, S.pick.v, S.pick.hex, r.left + x, r.top + y);
    const at = $(".pick-at");
    if (at) { at.innerHTML = Scheme3.pickCard(S, z.W, z.H); paint(); }
  }
  const showLoupe = (board, u, v, hex, cx, cy) => {
    loupe.hidden = false;
    loupe.style.transform = `translate(${cx - 74}px, ${cy - 74}px)`;
    Ui.loupe(loupe, board, u, v, hex, S.last);
  };
  /** 指针在哪张图的哪个像素上。 */
  const under = (e) => {
    const look = e.target.closest?.("[data-look]");
    if (look) {
      const z = view();
      const r = look.getBoundingClientRect();
      const [u, v] = [(e.clientX - r.left - z.x0) / z.s, (e.clientY - r.top - z.y0) / z.s];
      return u >= 0 && v >= 0 && u < S.look.w && v < S.look.h ? { a: S.look, u, v } : null;
    }
    const tile = S.picking && e.target.closest?.(".tile");
    if (!tile) return null;
    const a = Lib.byId[tile.dataset.id];
    const r = tile.getBoundingClientRect();
    const k = Math.max(r.width / a.w, r.height / a.h);
    return { a, u: (e.clientX - r.left - (r.width - a.w * k) / 2) / k, v: (e.clientY - r.top - (r.height - a.h * k) / 2) / k };
  };
  addEventListener("pointermove", async (e) => {
    if (S.view === "drag" && !still) {
      const z = e.target.closest?.("[data-zone]")?.dataset.zone ?? (e.target.closest?.(".clip") ? "find" : S.v === 3 && e.target.closest?.(".wrap") ? "import" : null);
      moveGhost(e.clientX, e.clientY);
      if (z && z !== S.over) { S.over = z; render(); }
      return;
    }
    if (S.pick) return;
    const at = under(e);
    if (!at) { loupe.hidden = true; return; }
    const board = await Lib.pixels(at.a);
    const hex = Lib.colorAt(board, at.u, at.v);
    if (S.pick) return;
    showLoupe(board, at.u, at.v, hex, e.clientX, e.clientY);
    if (S.view === "viewer" && S.v === 4 && hex !== S.live) { S.live = hex; const s = $(".strip"); if (s) { s.outerHTML = Scheme4.strip(S); paint(); } }
  });
  const pickAt = async (at) => {
    const board = await Lib.pixels(at.a);
    const hex = Lib.colorAt(board, at.u, at.v);
    if (S.view === "viewer") { S.last = S.pick?.hex ?? S.last; S.pick = { u: at.u, v: at.v, hex, x: 0, y: 0 }; S.copied = null; render(); }
    else { S.picking = false; loupe.hidden = true; addDrop(hex); }
  };

  // —— 拖着文件时手里那张 ——
  const ghosts = () => {
    ghost.hidden = S.view !== "drag";
    if (ghost.hidden) return;
    ghost.className = `ghost is-${S.over} ${narrowNow() ? "is-narrow" : ""}`;
    ghost.innerHTML = `<div class="held"><img src="${Lib.byId.s02.src}" alt=""></div><p>${S.over === "find" ? `${Ui.ic("ScanSearch", 16)}松手找相像的图，不会导入` : `${Ui.ic("Download", 16)}松手导入到 人物`}</p>`;
    if (still) {
      const z = ($(`[data-zone="${S.over}"] :is(.mat-hole, .corners, .stackup)`) ?? $(`[data-zone="${S.over}"]`))?.getBoundingClientRect();
      if (z) moveGhost(z.left + z.width / 2 - (narrowNow() ? 52 : 63), z.top + z.height * 0.42 - (narrowNow() ? 62 : 84));
    }
  };
  const moveGhost = (x, y) => (ghost.style.transform = `translate(${x}px, ${y}px)`);

  // —— 操作 ——
  const go = (view) => {
    Object.assign(S, { view, wall: false, pick: null, live: null, peek: null, copied: null, picking: false, hot: null });
    loupe.hidden = true;
    if (view === "viewer") { S.look = Lib.byId.g01; S.zoom = { s: 1.2, cx: 0.5, cy: 0.44 }; }
    if (view === "wait") S.part = EYES;
    if (view === "color" && !S.drops.length) seed();
    render();
  };
  const addDrop = (hex, tol = 0.085) => {
    if (S.drops.some((d) => d.hex === hex)) return;
    const w = $("[data-basin]")?.clientWidth ?? 330;
    // 放在离别的颜料最远的地方，先分开；想要同时有，再推到一起
    let spot = { x: 60, y: 62, d: -1 };
    for (let x = 40; x < w - 36; x += 12) for (const y of [48, 66, 82]) { const d = Math.min(400, ...S.drops.map((q) => Math.hypot(q.x - x, q.y - y))); if (d > spot.d) spot = { x, y, d }; }
    S.drops = [...S.drops, { hex, tol, x: spot.x, y: spot.y }].slice(-5);
    S.sel = S.drops.length - 1;
    render();
  };
  const copy = (text) => { navigator.clipboard?.writeText(text).catch(() => {}); S.copied = text; render(); clearTimeout(copy.t); if (!still) copy.t = setTimeout(() => { S.copied = null; render(); }, 1200); };
  let timer;
  const search = (a, part = null) => {
    Object.assign(S, { sample: a, part, open: false, pick: null, copied: null });
    loupe.hidden = true;
    if (!part) return go("image");
    go("wait");
    clearTimeout(timer);
    if (!still) timer = setTimeout(() => S.view === "wait" && go("image"), 3000);
  };
  const ACT = {
    v: (el) => { S.v = Number(el.dataset.v); S.cut = CUT[S.v]; S.open = false; if (S.view === "color") seed(); go(S.view); },
    theme: (el) => { S.theme = el.dataset.v; render(); },
    go: (el) => (el.dataset.v === "wait" ? search(S.sample, EYES) : go(el.dataset.v)),
    width: (el) => { S.w = Number(el.dataset.v); render(); },
    add: (el) => addDrop(el.dataset.hex),
    rinse: () => { S.drops = []; render(); },
    "drop-off": (el) => { S.drops.splice(Number(el.dataset.i), 1); S.sel = 0; render(); },
    "pick-on": () => { if (S.view === "viewer") { S.pick = null; loupe.hidden = true; } else S.picking = !S.picking; render(); },
    copy: (el) => copy(el.dataset.hex),
    "copy-all": () => copy(S.look.colors.map((c) => c.hex).join(" ")),
    dip: (el) => { const hex = el.dataset.hex; if (S.v === 4) { S.drops = []; S.tol = 0.09; } else S.drops = S.drops.filter((d) => !SEED[3].some(([h]) => h === d.hex)); S.view = "color"; S.pick = null; S.peek = null; loupe.hidden = true; addDrop(hex); },
    rel: () => { S.rel = S.rel === "both" ? "any" : "both"; render(); },
    open: () => { S.open = !S.open; render(); },
    part: (el) => (el.dataset.v === "part" ? search(S.sample, EYES) : search(S.sample)),
    unclip: () => { S.part = null; go("color"); },
    cancel: () => { clearTimeout(timer); S.part = null; go("color"); },
    find: (el) => search(Lib.byId[el.dataset.id]),
    view: (el) => { S.wall = false; S.look = Lib.byId[el.dataset.id]; S.zoom = null; S.view = "viewer"; S.pick = null; S.live = null; render(); },
    back: () => go("color"),
    fold: () => { const wall = !S.wall; go("color"); S.drops = []; S.wall = wall; render(); },
    "part-drops": () => { const w = $("[data-basin]").clientWidth; S.drops.forEach((d, i) => Object.assign(d, { x: ((i + 0.5) * w) / S.drops.length, y: 66 })); render(); },
  };
  let moved = false;
  addEventListener("click", (e) => {
    if (moved) return void (moved = false);
    const act = e.target.closest("[data-act]");
    if (act && !(S.picking && act.closest(".tile"))) return ACT[act.dataset.act]?.(act);
    if (S.view === "drag") return S.over === "find" ? search(Lib.byId.s02) : go("color");
    const at = under(e);
    if (at) return pickAt(at);
    const tile = e.target.closest(".tile");
    if (!tile) return;
    const a = Lib.byId[tile.dataset.id];
    if (tile.classList.contains("is-spine") && S.view === "color") { if (!e.ctrlKey) { S.drops = []; S.tol = 0.09; } S.rel = "both"; addDrop(a.main.hex); }
    else if (tile.classList.contains("is-spine")) { S.open = true; render(); }
    else { S.wall = false; S.look = a; S.zoom = null; S.view = "viewer"; S.pick = null; render(); }
  });
  // 推颜料、拉水晕、拉折页
  addEventListener("pointerdown", (e) => {
    const rim = e.target.closest("[data-rim]");
    const drop = e.target.closest("[data-drop]");
    const pull = e.target.closest("[data-pull]");
    if (!drop && !pull) return;
    if (e.target.closest("[data-act]")) return;
    e.preventDefault();
    const from = { x: e.clientX, y: e.clientY };
    const d = drop && S.drops[Number(drop.dataset.drop)];
    if (d) S.sel = S.drops.indexOf(d);
    const was = d ? { ...d } : { tol: S.tol, cut: S.cut };
    const b = $("[data-basin]")?.getBoundingClientRect();
    const mid = pull && box.open ? (box.open.w ? box.open.x + box.open.w / 2 : 0) + wrap.getBoundingClientRect().left : 0;
    const sign = pull && box.open && from.x < mid ? -1 : 1;
    const move = (m) => {
      const [dx, dy] = [m.clientX - from.x, m.clientY - from.y];
      if (Math.hypot(dx, dy) > 3) moved = true;
      if (rim) d.tol = Paint.tolOf(Math.hypot(m.clientX - b.left - d.x, m.clientY - b.top - d.y));
      else if (d) Object.assign(d, { x: Math.min(b.width - 22, Math.max(22, was.x + dx)), y: Math.min(b.height - 22, Math.max(22, was.y + dy)) });
      else if (S.view === "color") S.tol = Math.min(0.24, Math.max(0.04, was.tol + sign * dx * 0.0006));
      else S.cut = Math.min(0.95, Math.max(0.15, was.cut - dx * 0.0016));
      render();
    };
    const up = () => { removeEventListener("pointermove", move); setTimeout(() => (moved = false)); };
    addEventListener("pointermove", move);
    addEventListener("pointerup", up, { once: true });
  });
  addEventListener("input", (e) => { if (e.target.dataset.actInput === "cut") { S.cut = 1 - Number(e.target.value) / 100; const v = e.target.value; F = find(); place(narrowNow()); e.target.value = v; } });
  addEventListener("wheel", (e) => {
    const d = e.target.closest("[data-drop]");
    if (d) { const q = S.drops[Number(d.dataset.drop)]; q.tol = Math.min(0.2, Math.max(0.05, q.tol - Math.sign(e.deltaY) * 0.012)); S.sel = Number(d.dataset.drop); render(); }
    else if (e.target.closest("[data-look]")) { const z = view(); S.zoom = { s: Math.min(4, Math.max(0.3, z.s * (e.deltaY < 0 ? 1.12 : 0.89))), cx: z.cx, cy: z.cy }; aim(); }
    else if (S.v === 4 && box && box.width > wrap.clientWidth) wrap.scrollLeft += e.deltaY;
  }, { passive: true });
  addEventListener("keydown", (e) => {
    const hex = S.pick?.hex;
    if (e.key === "Escape") { if (S.view === "wait") ACT.cancel(); else if (S.pick) { S.pick = null; loupe.hidden = true; render(); } else if (S.picking) { S.picking = false; loupe.hidden = true; render(); } else if (S.view !== "color") go("color"); }
    else if (e.key === "i") ACT["pick-on"]();
    else if (e.key === "c" && hex) copy(hex);
    else if (e.key === "Enter" && hex && !e.target.closest("button")) ACT.dip({ dataset: { hex } });
    const at = e.target.closest?.("[data-drop]");
    if (!at) return;
    const i = Number(at.dataset.drop);
    const d = S.drops[i];
    const step = { ArrowLeft: [-8, 0], ArrowRight: [8, 0], ArrowUp: [0, -8], ArrowDown: [0, 8] }[e.key];
    if (step) { d.x += step[0]; d.y += step[1]; }
    else if (e.key === "+" || e.key === "=") d.tol = Math.min(0.2, d.tol + 0.012);
    else if (e.key === "-") d.tol = Math.max(0.05, d.tol - 0.012);
    else if (e.key === "Delete") S.drops.splice(i, 1);
    else return;
    e.preventDefault();
    S.sel = i;
    render();
    $(`[data-drop="${i}"]`)?.focus();
  });

  // 指着一种颜色：墙上的图只留下它，看得出这种颜色在画面哪里
  const only = async (hex, tol) => {
    const lab = hex && Color.labOf(hex);
    for (const [id, el] of Object.entries(tiles)) {
      const c = $(".only", el);
      if (!lab || !el.classList.contains("is-page")) { c.hidden = true; continue; }
      const board = await Lib.pixels(Lib.byId[id]);
      if (only.now !== hex) return;
      const w = 180;
      const h = Math.round((w * board.height) / board.width);
      Object.assign(c, { width: w, height: h });
      const x = c.getContext("2d");
      x.drawImage(board, 0, 0, w, h);
      const d = x.getImageData(0, 0, w, h);
      for (let i = 0; i < d.data.length; i += 4) {
        const far = Color.far(Color.lab(d.data[i], d.data[i + 1], d.data[i + 2]), lab);
        const k = Math.min(1, Math.max(0, (far - tol) / 0.04));
        const g = d.data[i] * 0.3 + d.data[i + 1] * 0.59 + d.data[i + 2] * 0.11;
        const to = night() ? 40 + g * 0.24 : 178 + g * 0.24;
        for (let n = 0; n < 3; n++) d.data[i + n] += (to - d.data[i + n]) * k;
      }
      x.putImageData(d, 0, 0);
      c.hidden = false;
    }
  };
  const isolate = (hex, tol) => { only.now = hex; return only(hex, tol); };
  addEventListener("pointerover", (e) => {
    if (still) return;
    const drop = e.target.closest?.("[data-drop]");
    const next = drop ? S.drops[Number(drop.dataset.drop)] : null;
    if (S.view === "color" && (next?.hex ?? null) !== (only.now ?? null)) isolate(next?.hex ?? null, next?.tol);
    const hot = e.target.closest?.("[data-hot]");
    const h = hot ? Number(hot.dataset.hot) : null;
    if (S.view === "viewer" && S.v === 4 && h !== S.hot) { S.hot = h; S.peek = hot?.dataset.hex ?? null; $(".insp").innerHTML = Ui.inspector(S, S.look); const s = $(".strip"); if (s) s.outerHTML = Scheme4.strip(S); paint(); }
    const t = e.target.closest?.("[data-tip]");
    tip.hidden = !t || still;
    if (t) { tip.textContent = t.dataset.tip; const r = t.getBoundingClientRect(); const w = tip.offsetWidth; tip.style.transform = `translate(${Math.min(innerWidth - w - 8, Math.max(8, r.left + r.width / 2 - w / 2))}px, ${r.top > 60 ? r.top - 36 : r.bottom + 8}px)`; }
  });
  addEventListener("resize", render);

  // 地址栏里指定的初始画面
  (async () => {
    document.body.classList.toggle("still", still);
    await document.fonts.load('13px "Kinshoko Han"', "图").catch(() => {});
    if (Q.has("look")) S.look = Lib.byId[Q.get("look")];
    if (Q.has("tol")) S.tol = Number(Q.get("tol"));
    if (Q.has("rel")) S.rel = Q.get("rel");
    if (Q.has("cut")) S.cut = Number(Q.get("cut"));
    if (S.view === "viewer") S.zoom = { s: Number(Q.get("zoom") ?? 1.2), cx: Number(Q.get("cx") ?? 0.5), cy: Number(Q.get("cy") ?? 0.44) };
    if (Q.has("hot")) { S.hot = Number(Q.get("hot")); }
    if (Q.has("copied")) S.copied = S.look.colors[Number(Q.get("copied"))].hex;
    if (Q.has("last")) S.last = `#${Q.get("last")}`;
    render();
    if (Q.has("pick")) { const [u, v] = Q.get("pick").split(",").map(Number); const b = await Lib.pixels(S.look); S.pick = { u, v, hex: Lib.colorAt(b, u, v), x: 0, y: 0 }; render(); await pinPick(); }
    if (Q.has("only")) await isolate(S.drops[Number(Q.get("only"))].hex, S.drops[Number(Q.get("only"))].tol);
    await Promise.all([...document.images].map((i) => i.decode().catch(() => {})));
    render();
    setTimeout(() => (document.body.dataset.ready = "1"), 400);
  })();
  window.__S = S;
})();
