// 对照页：一份状态，两套方案各画各的。重画按区域来，拖动时只动要动的那几样。
(() => {
  const { lch, maxC, rgbOf, hexOf, PRESETS, nameOf, TOL, matches, IMAGES, EYE_RECT, SIM, paint } = window.Lib;
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
  const icon = (name, size = 16, w) => window.ICONS[name].replace(/width="\d+" height="\d+"/, `width="${size}" height="${size}"`).replaceAll('stroke-width="1.75"', `stroke-width="${w ?? 1.75}"`);
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const byId = (id) => IMAGES.find((i) => i.id === id);
  const preset = (name) => PRESETS.find((p) => p.name === name).hex;

  // ---------------------------------------------------------------- 状态，都能写在网址里
  const q = new URLSearchParams(location.search);
  const parseColors = (s) => (s ? s.split(",").map((g) => g.split("|").map((name) => ({ hex: name[0] === "#" ? name : preset(name), tol: +(q.get("tol") ?? 1) }))) : []);
  const st = {
    plan: +(q.get("plan") ?? 1),
    theme: q.get("theme") ?? "light",
    tags: (q.get("tags") ?? "夜景").split(",").filter(Boolean),
    groups: parseColors(q.get("colors") ?? "暖黄,蓝|青"),
    at: [1, 1], // 正在调哪一种：第几组、组里第几个；null 是还没放颜色的新格子
    panel: q.has("panel"),
    ref: q.get("ref") ? { id: q.get("ref"), rect: q.get("crop") === "eyes" ? { ...EYE_RECT } : null } : null,
    refOpen: q.has("refopen"),
    sim: +(q.get("sim") ?? 0),
    open: q.has("open"),
    wait: null,
    sel: q.get("sel") ?? "night-window",
    look: +(q.get("look") ?? -1),
    values: false,
    copied: null,
    clip: null,
    insp: q.get("insp") !== "0",
    side: q.get("side") !== "0",
    picking: false,
    toast: null,
  };
  if (st.ref && st.tags.length && !q.has("tags")) st.tags = [];
  if (st.ref && !q.has("colors")) st.groups = [];
  fixAt();
  function fixAt() {
    if (!st.at) return;
    const g = clamp(st.at[0], 0, st.groups.length - 1);
    st.at = st.groups.length ? [g, clamp(st.at[1], 0, st.groups[g].length - 1)] : null;
  }
  const active = () => (st.at ? st.groups[st.at[0]]?.[st.at[1]] : null);
  const planClass = () => (st.plan === 1 ? "p1" : "p2");

  // ---------------------------------------------------------------- 小件
  const tip = (label) => `aria-label="${esc(label)}" title="${esc(label)}"`;
  const pip = (hex, cls = "") => `<i class="pip ${cls}" style="--own:${hex}"></i>`;
  /** 颜色圆点：几种任选其一时，同一个圆里分成几份。 */
  const pips = (group) => {
    if (group.length === 1) return pip(group[0].hex);
    const n = group.length;
    const parts = group.map((c, i) => `${c.hex} ${(i / n) * 100}% ${((i + 1) / n) * 100}%`).join(",");
    return `<i class="pip" style="--own:conic-gradient(from 45deg,${parts})"></i>`;
  };
  const groupName = (g) => g.map((c) => nameOf(c.hex)).join(" 或 ");
  const seg = (act, items, on, label) =>
    `<div class="k-seg is-paper" role="radiogroup" aria-label="${label}">${items.map((name, i) => `<button type="button" class="k-seg-item" role="radio" data-act="${act}" data-v="${i}" aria-checked="${i === on}" ${i === on ? "data-checked" : ""}>${name}</button>`).join("")}</div>`;
  /** 参考样图的一块：整图或裁下来的那块。 */
  const refStyle = (ref, w, h) => {
    const im = byId(ref.id);
    const r = ref.rect ?? { x: 0, y: 0, w: 1, h: 1 };
    const [pw, ph] = [r.w * im.w, r.h * im.h];
    const k = Math.max(w / pw, h / ph);
    return `width:${w}px;height:${h}px;background-image:url(art/${ref.id}.webp);background-size:${im.w * k}px ${im.h * k}px;background-position:${w / 2 - (r.x + r.w / 2) * im.w * k}px ${h / 2 - (r.y + r.h / 2) * im.h * k}px`;
  };
  const refName = () => (!st.ref?.rect ? "整张图" : st.ref.rect.x === EYE_RECT.x && st.ref.rect.y === EYE_RECT.y ? "眼睛这一块" : "框出的这一块");
  const thumb = (ref, w, h, cls = "") => `<i class="ref-thumb ${cls}" style="${refStyle(ref, w, h)}"></i>`;

  // ---------------------------------------------------------------- 查找结果
  // 正在读取新框的那块时，墙上仍按上一次的先后，图不跳
  const rectNow = () => (st.wait ? st.wait.back : st.ref.rect);
  const score = (it) => (rectNow() ? it.eyes : it.near);
  function results() {
    let list = IMAGES.filter((it) => st.tags.every((t) => it.tags.includes(t)) && matches(it, st.groups));
    if (!st.ref) {
      // 平时一摞只占一格
      const seen = new Set();
      list = list.filter((it) => !it.set || (!seen.has(it.set) && seen.add(it.set)));
      return { all: list, total: st.groups.length || st.tags.length ? list.length : IMAGES.length };
    }
    const total = list.length;
    const sorted = [...list].sort((a, b) => score(b) - score(a));
    const line = SIM[st.sim][1];
    return { all: sorted, total, strong: sorted.filter((it) => score(it) >= line), weak: sorted.filter((it) => score(it) < line) };
  }
  const PENDING = 23;

  // ---------------------------------------------------------------- 外壳
  const railIcon = (body) => `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
  const rail = () => `<nav class="rail" aria-label="主导航"><div class="brand"><svg viewBox="0 0 32 32" width="28" height="28" aria-hidden="true"><path class="brand-mark" fill-rule="evenodd" d="M12 6 H20 A2 2 0 0 1 22 8 V27 L16 22.5 L10 27 V8 A2 2 0 0 1 12 6 Z M14.8 15.75 A3 3 0 1 1 17.2 15.75 L18 19.5 H14 Z"/></svg></div>
    <div class="rail-nav"><div class="rail-items"><span class="rail-indicator" style="transform:translateY(12px);height:24px"></span>
    <button class="rail-btn is-active" ${tip("图片与文件夹")}>${railIcon('<path d="M6 8H4a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-2"/><rect x="8" y="2" width="14" height="14" rx="2"/><path d="m22 11-1.296-1.296a2.4 2.4 0 0 0-3.408 0L11 16"/><circle cx="13" cy="7" r="1" fill="currentColor"/>')}</button>
    <button class="rail-btn" ${tip("参考组")}>${icon("LayoutDashboard", 20)}</button>
    <button class="rail-btn" ${tip("截图")}>${railIcon('<path d="M2 6.5V4a2 2 0 0 1 2-2h2.5M17.5 2H20a2 2 0 0 1 2 2v2.5M22 17.5V20a2 2 0 0 1-2 2h-2.5M6.5 22H4a2 2 0 0 1-2-2v-2.5"/><rect x="6.5" y="6.5" width="11" height="11" rx="1.65"/><path d="m8.15 15.85 3.3-3.3 2.2 2.2 1.65-1.65 1.65 1.65"/><circle cx="14.75" cy="9.25" r="1.32" fill="currentColor" stroke="none"/>')}</button>
    <button class="rail-btn" ${tip("订阅")}>${railIcon('<path d="M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z"/><polyline points="22 12 16 12 14 15 10 15 8 12 2 12"/>')}</button></div></div>
    <div class="rail-drag"></div><div class="rail-foot"><button class="rail-btn seal-book is-sealed" ${tip("安全模式：开启")}><svg width="24" height="24" viewBox="0 0 24 24" aria-hidden="true"><path fill-rule="evenodd" fill="var(--ink)" d="M4 6 A4 4 0 0 1 8 2 H18.5 A1.5 1.5 0 0 1 20 3.5 V15.5 A1 1 0 0 1 19 16.5 H19 V19 H19 A1 1 0 0 1 19 21 H5.5 A1.5 1.5 0 0 1 4 19.5 Z M7 17 H16 A1 1 0 0 1 17 18 A1 1 0 0 1 16 19 H7 A1 1 0 0 1 7 17 Z"/><path d="M8 11 A4 4 0 1 0 16 11 A4 4 0 1 0 8 11 Z M10.5 9.6 V7 A1.5 1.5 0 0 1 13.5 7 V8.8" fill="var(--rail)" stroke="var(--rail)" stroke-width="3"/><path d="M10.5 9.6 V7 A1.5 1.5 0 0 1 13.5 7 V8.8" fill="none" stroke="var(--seal-acc)"/><path d="M9 11 A3 3 0 1 0 15 11 A3 3 0 1 0 9 11 Z M11.7 11.34 A0.8 0.8 0 1 1 12.3 11.34 L12.5 13.1 H11.5 Z" fill-rule="evenodd" fill="var(--seal-acc)"/></svg></button><button class="rail-btn" ${tip("设置")}>${icon("Settings", 20)}</button></div></nav>`;
  const side = () => {
    const row = (name, n, ic, on) => `<button class="sidebar-item k-row" ${on ? 'aria-current="page"' : ""}><span class="k-row-icon">${icon(ic, 16)}</span><span class="sidebar-label k-label">${name}</span><span class="sidebar-count k-label">${n}</span></button>`;
    return `<aside class="side-sheet" aria-label="文件夹"><header class="pane-head"><div class="pane-library-title"><h2 class="k-title">图库</h2><button class="k-icon-btn lib-add" ${tip("打开、新建或管理图库")}>${icon("Plus")}</button></div><button class="k-icon-btn" data-act="side" ${tip("收起侧栏")}>${icon("PanelLeftClose")}</button></header>
      <div class="pane-body"><nav class="side-bands"><div class="side-top">${row("全部图片", IMAGES.length, "Images", true)}</div><div class="side-list"><h4 class="side-lib">工作参考<span>${IMAGES.length}</span></h4>${row("人物", 14, "Folder")}${row("夜景与灯光", 14, "Folder")}${row("天气", 9, "Folder")}${row("未归类", 3, "Folder")}</div><div class="side-foot">${row("回收站", 2, "Trash")}</div></nav></div></aside>`;
  };

  // ---------------------------------------------------------------- 顶栏
  const tagChip = (t) => `<li class="k-token is-condition is-topbar is-28"><span class="k-token-name">${esc(t)}</span><button class="k-token-action is-20 chip-x" data-act="tag-x" data-v="${esc(t)}" ${tip(`去掉${t}`)}>${icon("X", 12)}</button></li>`;
  const colorChip = (g, i) => {
    const on = st.panel && st.at?.[0] === i;
    return `<li class="k-token is-condition is-topbar is-28 color-chip" ${on ? "data-on" : ""}><button class="chip-main" data-act="chip" data-g="${i}" aria-label="颜色：${groupName(g)}">${st.plan === 1 ? `<span class="dab" data-paint='${JSON.stringify(g.map((c) => c.hex))}' data-w="${g.length > 1 ? 34 : 24}" data-h="16"></span>` : `<span class="pip-row">${g.map((c) => pip(c.hex)).join("")}</span>`}<span>${groupName(g)}</span></button><button class="k-token-action is-20 chip-x" data-act="group-x" data-g="${i}" ${tip(`去掉${groupName(g)}`)}>${icon("X", 12)}</button></li>`;
  };
  function lead() {
    if (!st.ref || st.plan !== 1) return "";
    return `<div class="ref-lead" ${st.refOpen ? "data-on" : ""}><button class="ref-lead-main" data-act="ref-open" aria-expanded="${st.refOpen}" aria-label="像这张图，${refName()}，${SIM[st.sim][0]}">${thumb(st.ref, st.ref.rect ? 44 : 26, 26, st.wait ? "is-developing" : "")}<b>像这张图</b><span class="ref-lead-sim">${st.wait ? "正在看…" : `${st.ref.rect ? "只看这块" : "整图"}，${SIM[st.sim][0]}`}</span>${icon("ChevronDown", 12)}</button><button class="k-token-action is-20" data-act="ref-x" ${tip("不再按这张图排序")}>${icon("X", 12)}</button></div>`;
  }
  const paletteOn = () => st.panel;
  const topbar = (res) => {
    const some = st.tags.length || st.groups.length || st.ref;
    if (st.fold && !st.finding) return `${foldButton()}<span class="topbar-gap"></span>${tools()}`;
    return `<div class="search" data-plan="${st.plan}">${lead()}<span class="search-icon">${icon("Search")}</span><ul class="search-chips" aria-label="查找条件">${st.tags.map(tagChip).join("")}${st.groups.map(colorChip).join("")}</ul>
      <div class="search-field"><input aria-label="查找参考图" placeholder="${st.tags.length || st.groups.length || (st.ref && st.plan === 1) ? "" : "查找标签或文字"}" data-role="input"></div>
      <div class="search-extras">${some ? `<button class="k-token-action is-24" data-act="clear" ${tip("清掉查找条件")}>${icon("X", 14)}</button><span class="result-count">${res.total} 张</span>` : ""}
      <button class="k-groups-btn color-btn" data-act="panel" ${paletteOn() ? "data-popup-open" : ""} aria-expanded="${st.panel}" ${tip("按颜色找")}>${icon("Palette", 17)}</button><button class="k-groups-btn" ${tip("标签分组")}>${icon("Tag", 17)}</button></div>
      <button class="k-exact" ${tip("精确查找")}><svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" aria-hidden="true"><path d="M2.5 6.4c1.8-1.9 3.6-1.9 5.5-.4s3.700 1.500 5.500-.4M2.500 10.800c1.800-1.900 3.600-1.900 5.500-.4s3.700 1.500 5.500-.4"/></svg></button></div>${tools()}`;
  };
  const tools = () => `<div class="topbar-tools"><button class="k-import" ${tip("导入")}>${icon("Download", 18)}${icon("ChevronDown", 12)}</button>${st.insp ? "" : `<button class="k-icon-btn" data-act="insp" ${tip("展开详情")}>${icon("PanelRight")}</button>${winButtons()}`}</div>`;
  const winButtons = () => `<div class="k-win-ctrls"><span class="k-win-div"></span><button class="k-win-btn" ${tip("最小化")}>${icon("Minus", 12)}</button><button class="k-win-btn" ${tip("最大化")}>${icon("Square", 10)}</button><button class="k-win-btn is-close" ${tip("关闭")}>${icon("X", 12)}</button></div>`;
  /** 窄窗口：查找框收成一颗钮。方案 1 把颜色与样图直接放进钮里；方案 2 的钮不变，条件写在下面那条里。 */
  const foldButton = () => {
    const n = st.tags.length + st.groups.length + (st.ref ? 1 : 0);
    const inside = st.plan === 1 ? `${st.ref ? thumb(st.ref, 40, 28, st.wait ? "is-developing" : "") : ""}${st.groups.map((g) => `<span class="dab" data-paint='${JSON.stringify(g.map((c) => c.hex))}' data-w="${g.length > 1 ? 32 : 22}" data-h="18"></span>`).join("")}` : "";
    return `<button class="fold-find ${planClass()}" data-act="unfold" aria-label="查找，${n} 个条件">${icon("Search")}${inside}<b>${n}</b></button>`;
  };

  // ---------------------------------------------------------------- 方案 1：调色盒
  const field = { min: 0.2, max: 0.97 }; // 深浅滑条的两头
  const p1Panel = () => {
    if (!st.panel || st.plan !== 1 || st.tight) return "";
    const now = active();
    const c = now ? lch(now.hex) : { L: 0.75, C: 0, h: 80 };
    const pans = st.groups
      .map((g, i) => {
        const on = st.at?.[0] === i;
        const inner = g.map((k, j) => `<button class="pan-hit" data-act="pan" data-g="${i}" data-j="${j}" aria-pressed="${on && st.at[1] === j}" aria-label="${nameOf(k.hex)}"></button>`).join("");
        return `${i ? '<span class="pan-and">和</span>' : ""}<div class="pan" ${on ? "data-on" : ""}><div class="pan-paint"><span class="dab" data-paint='${JSON.stringify(g.map((k) => k.hex))}' data-w="${g.length > 1 ? 92 : 58}" data-h="44"></span><span class="pan-hits">${inner}</span></div><span class="pan-name">${groupName(g)}</span>${g.length < 3 ? `<button class="pan-or" data-act="pan-or" data-g="${i}" ${tip(`${groupName(g)}，或者再加一种，有其中一种就行`)}>${icon("Plus", 11, 2)}或</button>` : ""}<button class="pan-x" data-act="group-x" data-g="${i}" ${tip(`去掉${groupName(g)}`)}>${icon("X", 10, 2)}</button></div>`;
      })
      .join("");
    const ghost = st.at ? `<button class="pan-new" data-act="pan-new">${icon("Plus", 14)}<span>还要有</span></button>` : `${st.groups.length ? '<span class="pan-and">和</span>' : ""}<div class="pan is-empty" data-on><div class="pan-paint"></div><span class="pan-name">选一种颜色</span></div>`;
    const say = st.groups.length ? `画里${st.groups.map((g, i) => `${i ? "，还要有" : "要有"}<b>${groupName(g).replaceAll(" 或 ", "</b> 或 <b>")}</b>`).join("")}` : "从下面选一种颜色";
    return `<div class="k-popup k-paper p1-box" role="dialog" aria-label="按颜色找">
      <div class="box-tray"><div class="box-pans">${pans}${ghost}</div><p class="box-say">${say}</p></div>
      <div class="box-body"><div class="box-wheel"><div class="wheel" data-role="wheel"><canvas></canvas><i class="loupe" ${now ? "" : "hidden"}></i></div><input class="wheel-l" data-role="light" type="range" min="${field.min}" max="${field.max}" step="0.005" value="${clamp(c.L, field.min, field.max)}" aria-label="深浅" aria-orientation="vertical"></div>
      <div class="box-right"><h4 class="k-section-label">常用</h4><div class="box-presets">${PRESETS.map((p) => `<button class="preset" data-act="preset" data-hex="${p.hex}" aria-pressed="${now?.hex === p.hex}"><span class="dab" data-paint='["${p.hex}"]' data-w="50" data-h="28"></span><span>${p.name}</span></button>`).join("")}</div>
      <div class="box-foot">${seg("tol", TOL.map((t) => t.name), now?.tol ?? 1, "接近程度")}<button class="k-btn is-quiet is-sm" data-act="pick" aria-pressed="${st.picking}">${icon("Pipette", 14)}从图上取色</button></div></div></div></div>`;
  };

  // ---------------------------------------------------------------- 方案 2：色谱尺
  const H0 = 345; // 色谱从这个色相起，樱粉在最左
  const xOf = (h) => ((h - H0 + 360) % 360) / 360;
  const LTOP = 0.96;
  const LBOT = 0.2;
  const yOf = (L) => clamp((LTOP - L) / (LTOP - LBOT), 0, 1);
  const bandOf = (hex) => {
    const { C } = lch(hex);
    return C < 0.028 ? "grey" : C < 0.066 ? "muted" : "vivid";
  };
  const TICKS = ["樱粉", "朱红", "肤色", "暖黄", "草绿", "青", "天蓝", "蓝", "灰紫"];
  const p2Panel = (res) => {
    if (st.plan !== 2 || !(st.panel || (st.fold && (st.groups.length || st.ref)))) return "";
    if (st.tight || (st.fold && !st.panel)) return p2Strip();
    const now = active();
    const flat = st.groups.flatMap((g, i) => g.map((c, j) => ({ c, i, j })));
    const words = flat
      .map(({ c, i, j }, n) => {
        const joint = n ? `<button class="joint" data-act="joint" data-g="${i}" data-j="${j}" ${tip(j ? "改成都要有" : "改成任选其一")}>${j ? "或" : "和"}</button>` : "";
        return `${joint}<span class="word" ${now === c ? "data-on" : ""}><button class="word-main" data-act="pan" data-g="${i}" data-j="${j}" aria-pressed="${now === c}">${pip(c.hex)}${nameOf(c.hex)}</button><button class="k-token-action is-20" data-act="color-x" data-g="${i}" data-j="${j}" ${tip(`去掉${nameOf(c.hex)}`)}>${icon("X", 12)}</button></span>`;
      })
      .join("");
    return `<section class="p2-spec" aria-label="按颜色找"><div class="spec-line"><span class="spec-lead">画里要有</span>${words}${st.at ? `<button class="k-btn is-quiet is-sm" data-act="pan-new">${icon("Plus", 14)}再加一种</button>` : `<span class="word is-blank" data-on>${flat.length ? "在下面选一种" : "在下面选一种颜色"}</span>`}<span class="spec-gap"></span>${seg("tol", TOL.map((t) => t.name), now?.tol ?? 1, "接近程度")}<button class="k-icon-btn" data-act="pick" aria-pressed="${st.picking}" ${tip("从图上取色")}>${icon("Pipette", 16)}</button></div>
      <div class="spec-rule"><div class="spec-main" data-role="spec"><canvas class="spec-have"></canvas><canvas class="spec-vivid"></canvas><canvas class="spec-muted"></canvas><div class="spec-frames"></div><div class="spec-ticks">${TICKS.map((name) => `<button data-act="preset" data-hex="${preset(name)}" style="left:${xOf(lch(preset(name)).h) * 100}%" aria-pressed="${now?.hex === preset(name)}">${name}</button>`).join("")}</div></div>
      <div class="spec-grey" data-role="grey"><canvas></canvas><div class="spec-frames"></div><div class="spec-ticks"><button data-act="preset" data-hex="${preset("纸白")}" style="left:22%" aria-pressed="${now?.hex === preset("纸白")}">纸白</button><button data-act="preset" data-hex="${preset("墨黑")}" style="left:78%" aria-pressed="${now?.hex === preset("墨黑")}">墨黑</button></div></div></div></section>`;
  };
  const p2Strip = () => `<div class="p2-strip">${st.ref ? `${thumb(st.ref, 48, 32, st.wait ? "is-scan" : "")}<span class="strip-text"><b>像这张图</b><span>${st.wait ? "正在读取…" : `${refName()}，${SIM[st.sim][0]}`}</span></span>${st.wait ? `<button class="k-btn is-sm" data-act="cancel">取消</button>` : `<button class="k-token-action is-24" data-act="ref-x" ${tip("不再按这张图排序")}>${icon("X", 14)}</button>`}` : `<span class="strip-words">${st.groups.map((g, i) => `${i ? "<em>和</em>" : ""}${g.map((c, j) => `${j ? "<em>或</em>" : ""}<span>${pip(c.hex)}${nameOf(c.hex)}</span>`).join("")}`).join("")}</span>`}</div>`;

  // ---------------------------------------------------------------- 参考样图
  const cropFrame = (w) => {
    const im = byId(st.ref.id);
    const h = (w * im.h) / im.w;
    const r = st.ref.rect;
    return `<div class="crop" data-role="crop" style="width:${w}px;height:${h}px"><img src="art/${st.ref.id}.webp" alt="参考样图" draggable="false">${r ? `<div class="crop-frame" style="left:${r.x * 100}%;top:${r.y * 100}%;width:${r.w * 100}%;height:${r.h * 100}%"><i></i><i></i><i></i><i></i></div>` : ""}</div>`;
  };
  const cropMode = () => (!st.ref.rect ? 0 : refName() === "眼睛这一块" ? 1 : 2);
  const p1Ref = () => {
    if (!st.ref || !st.refOpen || st.plan !== 1 || st.tight) return "";
    return `<div class="k-popup k-paper p1-ref" role="dialog" aria-label="参考样图">${cropFrame(196)}<div class="p1-ref-side"><h4 class="k-section-label">看哪里</h4>${seg("crop", ["整图", "眼睛", "自己框"], cropMode(), "看哪里")}<h4 class="k-section-label">有多像才留在上面</h4>${seg("sim", SIM.map((s) => s[0]), st.sim, "相像程度")}<p class="k-description">只改先后，不会少图</p>${thumb(st.ref, 208, st.ref.rect ? 74 : 96, st.wait ? "is-developing" : "")}</div></div>`;
  };
  const STEPS = ["裁好这一块", "读取画面", "排出先后"];
  const p2Deck = () => {
    if (!st.ref || st.plan !== 2 || st.fold) return "";
    const w = st.wait;
    return `<aside class="p2-deck" aria-label="参考样图"><header><b>像这张图</b><button class="k-token-action is-24" data-act="ref-x" ${tip("不再按这张图排序")}>${icon("X", 14)}</button></header><div class="deck-pic" ${w ? "data-wait" : ""}>${cropFrame(208)}</div>${seg("crop", ["整图", "眼睛", "自己框"], cropMode(), "看哪里")}
      ${w ? `<div class="deck-wait" role="status"><ol>${STEPS.map((s, i) => `<li data-s="${i < w.step ? "done" : i === w.step ? "now" : "todo"}"><i>${i < w.step ? icon("Check", 12, 2.2) : ""}</i>${s}</li>`).join("")}</ol><p class="k-description" data-role="secs">${waitText()}</p><button class="k-btn" data-act="cancel">取消<kbd class="k-kbd">Esc</kbd></button></div>` : `<div class="deck-look">${st.ref.rect ? `${thumb(st.ref, 208, 62)}<p class="k-description">按${refName()}排先后</p>` : '<p class="k-description">按整张图排先后</p>'}</div><p class="deck-note">${icon("GalleryVerticalEnd", 14)}<span>多页图集已临时摊开方便挑图，退出搜图后自动恢复叠放</span></p>`}</aside>`;
  };
  const waitText = () => {
    const s = (q.has("hold") ? 0 : Math.round((performance.now() - st.wait.t0) / 1000)) + (st.wait.shift ?? 0);
    return s < 9 ? `要读一次画面，通常十秒内，已等 ${s} 秒` : `比平时久一点，已等 ${s} 秒`;
  };

  // ---------------------------------------------------------------- 图片墙
  const marks = (it) => {
    const a = [];
    if (it.set && st.ref) a.push(`<div class="k-media-corner is-topStart"><span class="k-mark">${it.page}/${it.of}</span></div>`);
    else if (it.set) a.push(`<div class="k-media-corner is-topStart"><span class="k-mark">${icon("GalleryVerticalEnd", 12, 2)}&nbsp;${it.of}</span></div>`);
    if (st.ref && it.id === st.ref.id) a.push('<div class="k-media-corner is-bottomStart"><span class="k-mark ref-mark">参考样图</span></div>');
    return a.length ? `<div class="k-marks">${a.join("")}</div>` : "";
  };
  const card = (it, x, y, w, h, cls = "") => `<div class="card ${cls} ${it.set && !st.ref ? "is-stack" : ""}" data-id="${it.id}" role="option" tabindex="0" aria-selected="${st.sel === it.id}" aria-label="${esc(it.author)}，${esc(it.line)}" style="left:${x.toFixed(1)}px;top:${y.toFixed(1)}px;width:${w.toFixed(1)}px;height:${h.toFixed(1)}px"><img src="art/${it.id}.webp" alt="" draggable="false">${marks(it)}</div>`;
  const GAP = 8;
  function masonry(list, W, want = 226, cls) {
    const n = Math.max(2, Math.round(W / want));
    const w = (W - GAP * (n - 1)) / n;
    const cols = Array(n).fill(0);
    const html = list.map((it) => {
      const c = cols.indexOf(Math.min(...cols));
      const h = (w * it.h) / it.w;
      const out = card(it, c * (w + GAP), cols[c], w, h, cls);
      cols[c] += h + GAP;
      return out;
    });
    return `<div class="lay" style="height:${Math.max(0, ...cols) - GAP}px">${html.join("")}</div>`;
  }
  function rows(list, W, want, cls, only) {
    let y = 0;
    let html = "";
    let row = [];
    let made = 0;
    const flush = (last) => {
      const sum = row.reduce((s, it) => s + it.w / it.h, 0);
      const h = last ? Math.min(want * 1.06, (W - GAP * (row.length - 1)) / sum) : (W - GAP * (row.length - 1)) / sum;
      let x = 0;
      for (const it of row) {
        const w = (h * it.w) / it.h;
        html += card(it, x, y, w, h, cls);
        x += w + GAP;
      }
      y += h + GAP;
      row = [];
      made++;
    };
    for (const it of list) {
      row.push(it);
      if (row.reduce((s, k) => s + k.w / k.h, 0) * want + GAP * (row.length - 1) >= W) flush(false);
      if (only && made >= only) break;
    }
    if (row.length && !(only && made >= only)) flush(true);
    return `<div class="lay" style="height:${Math.max(0, y - GAP)}px">${html}</div>`;
  }
  const tail = () => (st.ref ? `<p class="wall-tail">还有 ${PENDING} 张图正在后台整理，暂未参与排序</p>` : "");
  const wallNote = `<p class="wall-note">${icon("GalleryVerticalEnd", 14)}<span>多页图集已临时摊开方便挑图，退出搜图后自动恢复叠放</span></p>`;
  function wall(res, W) {
    if (!res.all.length) {
      const all = st.groups.flat().every((c) => c.tol === 2);
      return `<div class="none"><span class="none-pips">${st.groups.flat().map((c) => pip(c.hex)).join("")}</span><b>没有同时带这些颜色的图</b>${all ? '<button class="k-btn" data-act="colors-clear">去掉颜色条件</button>' : '<button class="k-btn" data-act="tol-all">放宽到同色系</button>'}</div>`;
    }
    if (!st.ref) return masonry(res.all, W);
    if (st.plan === 1) {
      const peek = res.weak.slice(0, Math.max(4, Math.floor(W / 92)));
      const pw = (W - 48) / peek.length;
      return `${wallNote}${masonry(res.strong, W, W < 400 ? 130 : 226)}
        <section class="pocket" ${st.open ? "data-open" : ""}><div class="pocket-peek" aria-hidden="true">${peek.map((it, i) => `<i style="left:${24 + i * pw - 4}px;width:${pw + 8}px;top:${[14, 4, 18, 8, 0, 12][i % 6]}px;background-image:url(art/${it.id}.webp)"></i>`).join("")}</div>
        <button class="pocket-face" data-act="weak" aria-expanded="${st.open}"><span class="pocket-paper"></span><span class="pocket-text"><b>没那么像</b><span>${res.weak.length} 张</span></span><span class="pocket-do">${st.open ? "收起" : "抽出来看"}${icon("ChevronDown", 14)}</span></button></section>
        ${st.open ? masonry(res.weak, W, W < 400 ? 130 : 226) : ""}${tail()}`;
    }
    return `${st.fold ? wallNote : ""}${rows(res.strong, W, st.tight ? 150 : st.fold ? 200 : 236)}<section class="cut"><span class="cut-side"><b>${SIM[st.sim][0]}</b>${res.strong.length} 张</span><i class="cut-line"></i>${seg("sim", SIM.map((s) => s[0]), st.sim, "相像程度，画到哪里")}<i class="cut-line"></i><button class="cut-more" data-act="weak" aria-expanded="${st.open}"><b>没那么像</b>${res.weak.length}${st.fold ? "" : " 张"}${icon("ChevronDown", 14)}</button></section>
      <div class="contact" ${st.open ? "data-open" : ""}>${rows(res.weak, W, st.open ? 124 : 76, "is-small", st.open ? 0 : 1)}${st.open ? "" : `<button class="contact-more" data-act="weak">展开其余的</button>`}</div>${tail()}`;
  }
  const waitSlip = () => (st.wait && st.plan === 1 ? `<div class="slip" role="status">${thumb(st.ref, 92, 44, "is-developing")}<div><b>正在看${refName()}</b><span data-role="secs">${waitText()}</span></div><button class="k-btn" data-act="cancel">取消<kbd class="k-kbd">Esc</kbd></button></div>` : "");

  // ---------------------------------------------------------------- 详情面板
  const RATIOS = [[1, 1], [5, 4], [4, 3], [3, 2], [16, 9], [2, 1], [3, 1]];
  const ratio = (w, h) => {
    const r = Math.log(Math.max(w, h) / Math.min(w, h));
    const off = ([a, b]) => Math.abs(Math.log(a / b) - r);
    const [a, b] = RATIOS.reduce((m, o) => (off(o) < off(m) ? o : m));
    return w >= h ? `${a}:${b}` : `${b}:${a}`;
  };
  const colorsOf = (it) => window.Stroke.arrange(it.palette.map(([hex, share]) => ({ hex, share })));
  const finding = (hex) => st.groups.some((g) => g.some((c) => c.hex === hex));
  /** 色卡。方案 1：点颜色就找，复制在下面挂着的纸签上。方案 2：点颜色仍是复制，找同色是下面单独一排。 */
  function look(it) {
    const colors = colorsOf(it);
    const c = colors[st.look];
    const S = window.Stroke;
    const long = Math.max(it.w, it.h);
    const hex = c?.hex.toUpperCase();
    const done = st.copied && (!c || st.copied === hex);
    const mark = `<span class="insp-copied">${icon("Check", 12, 2)}<span>已复制</span></span>`;
    const amount = c && `<span class="insp-amount">${st.values ? `明度 ${Math.round(S.lightness(c.hex))}` : `${Math.round(c.share * 100)}%`}</span>`;
    // 方案 1 的读数写颜色的名字，色值在纸签上；方案 2 照现在的样子写色值
    const reading = st.plan === 1 ? (c ? `${amount}<b>${nameOf(c.hex)}</b>` : st.copied ? mark : "") : `${done ? mark : (amount ?? "")}${hex || st.copied ? `<b>${hex ?? st.copied}</b>` : ""}`;
    return `<div class="insp-look" data-plan="${st.plan}"><div class="insp-size"><span class="insp-frame" style="width:${(it.w / long) * 12}px;height:${(it.h / long) * 12}px"></span><span class="insp-dims">${it.w} × ${it.h}</span><span class="insp-ratio">${ratio(it.w, it.h)}</span><span class="insp-reading" ${reading ? "data-reading" : ""}>${reading}</span><button class="k-icon-btn is-sm insp-values" data-act="values" aria-pressed="${st.values}" ${tip("看明度")}>${icon("Contrast", 14)}</button><button class="k-icon-btn is-sm" data-act="copy-all" ${tip("复制整组配色")}>${icon("Copy", 14)}</button></div>
      <div class="card-look" data-role="look" ${c ? "data-looking" : ""}><div class="insp-stroke" role="group" aria-label="配色" ${st.values ? "data-values" : ""}><canvas data-on></canvas><div class="stroke-hits"></div></div><div class="card-under"></div></div></div>`;
  }
  /** 色卡要量宽度才排得出分界，画完再补上按钮。 */
  function lookPaint() {
    const it = byId(st.sel);
    const box = $(".insp-stroke");
    if (!it || !box || !box.clientWidth) return;
    const colors = colorsOf(it);
    const W = box.clientWidth;
    const S = window.Stroke;
    paint($("canvas", box), { id: it.id, colors, width: W, focus: st.values ? -1 : st.look, values: st.values });
    const hits = S.hitsOf(S.strokeStyle(it.id).medium, colors, W);
    $(".stroke-hits", box).innerHTML = colors
      .map((c, i) => `<button type="button" data-act="${st.plan === 1 ? "find" : "copy"}" data-hex="${c.hex}" data-i="${i}" ${st.plan === 1 && finding(c.hex) ? "data-finding" : ""} ${st.look === i ? "data-look" : ""} aria-label="${st.plan === 1 ? `找${nameOf(c.hex)}的图` : `复制 ${c.hex.toUpperCase()}`}" style="left:${hits[i]}px;width:${hits[i + 1] - hits[i]}px">${st.plan === 1 ? `<i class="find-badge">${icon("Search", 12, 2.2)}</i>` : ""}</button>`)
      .join("");
    const under = $(".card-under");
    if (st.plan === 1) {
      const c = colors[st.look];
      const hex = c?.hex.toUpperCase();
      const mid = c ? (hits[st.look] + hits[st.look + 1]) / 2 : 0;
      const w = 104;
      under.innerHTML =
        colors.map((k, i) => (finding(k.hex) ? `<i class="finding-line" style="left:${hits[i] + 3}px;width:${hits[i + 1] - hits[i] - 6}px"></i>` : "")).join("") +
        (c ? `<div class="copy-tag" ${finding(c.hex) ? "data-finding" : ""} style="left:${clamp(mid - w / 2, 0, W - w)}px;width:${w}px"><i class="tag-string" style="left:${clamp(mid - clamp(mid - w / 2, 0, W - w), 12, w - 12)}px"></i><button data-act="copy" data-hex="${c.hex}" aria-label="复制 ${hex}">${st.copied === hex ? `${icon("Check", 12, 2)}<span>已复制</span>` : `<span>${hex}</span>${icon("Copy", 12)}`}</button></div>` : "");
    } else
      under.innerHTML = `<div class="find-row"><span class="find-lead">${icon("Search", 13)}找同色</span>${colors.map((c, i) => `<button data-act="find" data-hex="${c.hex}" data-i="${i}" aria-pressed="${finding(c.hex)}" ${st.look === i ? "data-look" : ""} ${tip(`找${nameOf(c.hex)}的图`)}>${pip(c.hex)}${finding(c.hex) ? `<i class="find-on">${icon("Check", 11, 2.6)}</i>` : ""}</button>`).join("")}</div>`;
  }
  const inspBody = () => {
    const it = byId(st.sel);
    const isRef = st.ref?.id === it.id;
    return `<div class="selection is-specimen"><div class="insp-single"><header class="insp-name"><div><h3 class="insp-author">${esc(it.author)}</h3><p class="insp-line">${esc(it.line)}</p></div><div class="insp-acts"><button class="k-icon-btn" data-act="like" aria-pressed="${isRef}" ${tip("找像这张的图")}>${icon("ScanSearch", 16)}</button><button class="k-icon-btn" ${tip("钉住")}>${icon("Pin", 16)}</button><button class="k-icon-btn" ${tip("加入参考组")}>${icon("LayoutDashboard", 16)}</button></div></header>
      ${look(it)}
      <section class="insp-tagsec"><h4 class="k-section-label">标签</h4><ul>${it.tags.map((t) => `<li><button data-act="tag" data-v="${t}">${t}</button></li>`).join("")}</ul></section>
      <dl class="insp-facts is-tray"><dt>来源</dt><dd>pixiv 作品</dd><dt>位置</dt><dd>${it.tags.includes("夜景") ? "夜景与灯光" : "人物"}</dd><dt>分级</dt><dd class="insp-rating">全年龄 <span class="insp-auto">${icon("Sparkles", 12)}自动</span><time>2026-12-20</time></dd></dl>
      <h4 class="k-section-label note-label">备注</h4><div class="note">写点什么，例如看哪里</div></div></div>`;
  };
  const inspector = () => `<aside class="inspector" aria-label="详情"><header class="insp-head"><button class="k-icon-btn" data-act="insp" ${tip("收起详情")}>${icon("PanelRightClose")}</button><span class="insp-title">详情</span>${winButtons()}</header><div class="insp-body">${inspBody()}</div></aside>`;

  // ---------------------------------------------------------------- 画
  const app = $("#app");
  function shell() {
    document.documentElement.dataset.theme = st.theme;
    const W = app.clientWidth;
    st.narrow = W < 1000;
    app.innerHTML = `<div class="app app-shell">${rail()}<div class="app-column"><div class="app-workspace"><div class="app-body">${st.side && !st.narrow ? side() : ""}<div class="main-shadow"><main class="app-main main"><header class="k-page-topbar topbar"></header><div class="sub"></div><div class="stage"><div class="deck-slot"></div><div class="wall-box"><div class="wall" role="listbox" aria-label="图片墙"></div><div class="slip-slot"></div></div></div><div class="pops"></div><div class="toasts"></div></main></div>${st.insp ? inspector() : ""}</div></div></div></div>`;
    app.style.setProperty("--inspector-width", st.narrow ? "288px" : "320px");
    draw();
  }
  function dabs(root = app) {
    for (const el of $$("[data-paint]", root)) {
      const colors = JSON.parse(el.dataset.paint);
      const canvas = document.createElement("canvas");
      el.replaceChildren(canvas);
      el.style.width = `${el.dataset.w}px`;
      el.style.height = `${el.dataset.h}px`;
      paint(canvas, { id: colors.join(), medium: "watercolor", colors: colors.map((hex) => ({ hex, share: 1 / colors.length })), width: (el.dataset.w * 48) / el.dataset.h, height: 48 });
    }
  }
  function draw() {
    const main = $(".app-main");
    st.fold = main.clientWidth < 600; // 查找框放不下条件，收成一颗钮
    st.tight = main.clientWidth < 480; // 连选色的地方也放不下
    app.dataset.plan = st.plan;
    app.toggleAttribute("data-fold", st.fold);
    app.toggleAttribute("data-picking", st.picking);
    const res = results();
    $(".topbar").innerHTML = topbar(res);
    $(".sub").innerHTML = p2Panel(res);
    $(".deck-slot").innerHTML = p2Deck();
    $(".pops").innerHTML = p1Panel() + p1Ref();
    drawWall(res);
    drawToast();
    dabs();
    if ($(".wheel")) wheelPaint();
    if (st.plan === 2 && $(".p2-spec")) specPaint();
    const count = $(".result-count");
    if (count) count.title = "查找到的张数";
    lookPaint();
    controls();
  }
  function drawWall(res = results()) {
    const el = $(".wall");
    const top = el.scrollTop;
    el.innerHTML = wall(res, el.clientWidth - 24);
    el.scrollTop = top;
    $(".slip-slot").innerHTML = waitSlip();
  }
  function drawToast() {
    $(".toasts").innerHTML = st.toast ? `<div class="mini-toast" role="status">${st.toast}</div>` : "";
  }
  const drawInsp = () => {
    const el = $(".insp-body");
    if (el) el.innerHTML = inspBody();
    lookPaint();
  };
  function redrawLook() {
    const old = $(".insp-look");
    if (!old) return;
    const it = byId(st.sel);
    // 只换读数，色卡的按钮与纸签由 lookPaint 补，指针下面的东西不会被抽走
    const next = document.createElement("div");
    next.innerHTML = look(it);
    $(".insp-reading", old).replaceWith($(".insp-reading", next));
    $(".insp-values", old).setAttribute("aria-pressed", st.values);
    lookPaint();
  }

  // 方案 1 的色轮：中间灰，越往外越鲜艳；圈的大小就是找得多宽
  const wheelPaint = () => {
    const box = $(".wheel");
    const canvas = $("canvas", box);
    const now = active();
    const L = +$(".wheel-l").value;
    const n = 176;
    canvas.width = canvas.height = n;
    const c = canvas.getContext("2d");
    const img = c.createImageData(n, n);
    for (let y = 0; y < n; y++)
      for (let x = 0; x < n; x++) {
        const [dx, dy] = [(x + 0.5) / n - 0.5, (y + 0.5) / n - 0.5];
        const d = Math.hypot(dx, dy) * 2;
        if (d > 1.02) continue;
        const h = ((Math.atan2(dy, dx) * 180) / Math.PI + 450) % 360;
        const rgb = rgbOf(L, Math.min(d, 1) * maxC(L, h) * 0.98, h);
        const i = (y * n + x) * 4;
        img.data.set([...rgb, 255 * clamp((1.008 - d) * n * 0.5, 0, 1)], i);
      }
    c.putImageData(img, 0, 0);
    const light = $(".wheel-l");
    const base = now ? lch(now.hex) : { C: 0, h: 0 };
    light.style.setProperty("--ramp", `linear-gradient(to top, ${[0, 0.25, 0.5, 0.75, 1].map((t) => hexOf(field.min + (field.max - field.min) * t, base.C, base.h)).join(",")})`);
    loupe();
  };
  const loupe = () => {
    const now = active();
    const el = $(".loupe");
    if (!now || !el) return;
    const { L, C, h } = lch(now.hex);
    const a = ((h - 90) * Math.PI) / 180;
    const d = Math.min(1, C / Math.max(0.001, maxC(L, h) * 0.98));
    el.hidden = false;
    el.style.left = `${50 + Math.cos(a) * d * 50}%`;
    el.style.top = `${50 + Math.sin(a) * d * 50}%`;
    el.style.setProperty("--size", `${[26, 48, 78][now.tol]}px`);
    el.style.setProperty("--own", now.hex);
  };

  // 方案 2 的色谱：横是色相，竖是深浅，下面一条是灰调；框有多大就找多宽
  const spectrumCache = new Map();
  const specPaint = () => {
    const size = window.devicePixelRatio > 1 ? 2 : 1.5;
    const fillBand = (canvas, key, at) => {
      const [w, h] = [canvas.clientWidth, canvas.clientHeight];
      const k = `${key}/${w}/${h}`;
      let img = spectrumCache.get(k);
      if (!img) {
        const [W, H] = [Math.round(w * size), Math.round(h * size)];
        img = new ImageData(W, H);
        // 色相一列只算一次最鲜艳的程度，按行取样
        for (let y = 0; y < H; y++)
          for (let x = 0; x < W; x++) {
            const i = (y * W + x) * 4;
            img.data.set([...at((x + 0.5) / W, (y + 0.5) / H), 255], i);
          }
        spectrumCache.set(k, img);
      }
      canvas.width = img.width;
      canvas.height = img.height;
      canvas.getContext("2d").putImageData(img, 0, 0);
    };
    const LAt = (t) => LTOP - (LTOP - LBOT) * t;
    fillBand($(".spec-vivid"), "vivid", (x, y) => { const h = (H0 + x * 360) % 360; const L = LAt(y); return rgbOf(L, maxC(L, h) * 0.94, h); });
    fillBand($(".spec-muted"), "muted", (x, y) => rgbOf(LAt(y), 0.046, (H0 + x * 360) % 360));
    fillBand($(".spec-grey canvas"), "grey", (x) => rgbOf(1 - x * 0.86, 0.006, 90));
    // 图库里有这种颜色的地方，上沿画一点浅墨：越高越多
    const have = $(".spec-have");
    const [w, h] = [have.clientWidth, have.clientHeight];
    have.width = w * size;
    have.height = h * size;
    const c = have.getContext("2d");
    c.scale(size, size);
    const n = Math.floor(w / 5);
    const bins = Array(n).fill(0);
    for (const it of IMAGES) {
      const seen = new Set();
      for (const [, C, hue, s] of it.found) if (C > 0.035 && s > 0.006) seen.add(Math.floor(xOf(hue) * n) % n);
      for (const b of seen) for (const d of [-1, 0, 1]) bins[(b + d + n) % n] += d ? 0.5 : 1;
    }
    const most = Math.max(...bins);
    c.fillStyle = getComputedStyle(have).color;
    bins.forEach((v, i) => v && c.fillRect(i * 5 + 1.5, h - 2 - (v / most) * (h - 3), 2, 1 + (v / most) * (h - 3)));
    frames();
  };
  const frames = () => {
    const main = $(".spec-main");
    if (!main) return;
    const W = main.clientWidth;
    const vivid = $(".spec-vivid");
    const muted = $(".spec-muted");
    const now = active();
    const boxes = [];
    const html = { main: "", grey: "" };
    st.groups.forEach((g, i) => g.forEach((c, j) => {
      const { L, h } = lch(c.hex);
      const band = bandOf(c.hex);
      const t = TOL[c.tol];
      const on = c === now ? "data-on" : "";
      const attr = `class="frame" ${on} data-g="${i}" data-j="${j}" data-band="${band}" style="--own:${c.hex};`;
      if (band === "grey") {
        const gw = $(".spec-grey").clientWidth;
        const x = ((1 - L) / 0.86) * gw;
        const half = [9, 15, 25][c.tol];
        const l = clamp(x - half, 0, gw - half * 2);
        html.grey += `<div ${attr}left:${l}px;width:${half * 2}px;top:0;height:100%"></div>`;
        return;
      }
      const el = band === "vivid" ? vivid : muted;
      const half = Math.max(9, (t.h / 360) * W);
      const x = xOf(h) * W;
      const l = clamp(x - half, 0, W - half * 2);
      const H = el.clientHeight;
      const vh = band === "muted" || t.L >= 1 ? H : Math.min(H, ((t.L * 2) / (LTOP - LBOT)) * H);
      const top = clamp(yOf(L) * H - vh / 2, 0, H - vh);
      boxes.push({ i, l, r: l + half * 2, c, mid: l + half });
      html.main += `<div ${attr}left:${l}px;width:${half * 2}px;top:${el.offsetTop + top}px;height:${vh}px"><i class="frame-at" style="left:${x - l}px;top:${clamp(yOf(L) * H - top, 5, vh - 5)}px"></i><i class="frame-w" title="拖宽一点，找得宽一点"></i></div>`;
    }));
    // 任选其一的几个框，上面用一道括线连起来
    st.groups.forEach((g, i) => {
      const mine = boxes.filter((b) => b.i === i);
      if (g.length < 2 || mine.length < 2) return;
      const [a, b] = [Math.min(...mine.map((m) => m.mid)), Math.max(...mine.map((m) => m.mid))];
      html.main += `<div class="tie" style="left:${a}px;width:${b - a}px"><span>任一</span></div>`;
    });
    $(".spec-frames", main).innerHTML = html.main;
    $(".spec-grey .spec-frames").innerHTML = html.grey;
  };

  // ---------------------------------------------------------------- 动作
  let copyTimer = 0;
  const toast = (text) => {
    st.toast = text;
    drawToast();
    clearTimeout(toast.t);
    toast.t = setTimeout(() => { st.toast = null; drawToast(); }, 2600);
  };
  /** 整个原型里只有这一处写剪贴板。 */
  const copy = (text) => {
    navigator.clipboard?.writeText(text).catch(() => {});
    st.clip = text;
    st.copied = text;
    clearTimeout(copyTimer);
    copyTimer = setTimeout(() => { st.copied = null; redrawLook(); }, 1200);
    redrawLook();
    controls();
  };
  const setColor = (hex, tol) => {
    const now = active();
    if (now) {
      now.hex = hex;
      if (tol !== undefined) now.tol = tol;
    } else {
      st.groups.push([{ hex, tol: tol ?? 1 }]);
      st.at = [st.groups.length - 1, 0];
    }
  };
  const startWait = (rect, shift = 0) => {
    const back = st.ref.rect;
    stopWait();
    st.ref.rect = rect;
    st.wait = { t0: performance.now(), step: 1, back, shift };
    const w = st.wait;
    if (!q.has("hold")) {
      w.a = setTimeout(() => { w.step = 2; draw(); }, 4200);
      w.b = setTimeout(() => { stopWait(); draw(); }, 5600);
    }
    w.c = setInterval(() => { const el = $("[data-role=secs]"); if (el) el.textContent = waitText(); }, 1000);
    draw();
  };
  function stopWait() {
    if (!st.wait) return;
    clearTimeout(st.wait.a);
    clearTimeout(st.wait.b);
    clearInterval(st.wait.c);
    st.wait = null;
  }
  const cancel = () => {
    const back = st.wait.back;
    stopWait();
    st.ref.rect = back;
    draw();
    toast(back ? "已取消，仍按刚才那块排" : "已取消，仍按整张图排");
  };
  const setCrop = (v) => {
    if (v === 0) { stopWait(); st.ref.rect = null; draw(); }
    else startWait(v === 1 ? { ...EYE_RECT } : { x: 0.3, y: 0.16, w: 0.4, h: 0.3 });
  };
  const dropColor = (g, j) => {
    st.groups[g].splice(j, 1);
    if (!st.groups[g].length) st.groups.splice(g, 1);
    if (!st.at) st.at = [0, 0];
    fixAt();
  };
  const acts = {
    panel() { st.panel = !st.panel; st.refOpen = false; if (!st.groups.length) st.at = null; },
    chip(d) { const same = st.panel && st.at?.[0] === +d.g; st.panel = !same; st.refOpen = false; st.at = [+d.g, 0]; },
    "group-x"(d) { st.groups.splice(+d.g, 1); if (!st.at) st.at = [0, 0]; fixAt(); },
    "color-x"(d) { dropColor(+d.g, +d.j); },
    "colors-clear"() { st.groups = []; st.at = null; },
    "tag-x"(d) { st.tags = st.tags.filter((t) => t !== d.v); },
    tag(d) { st.tags = st.tags.includes(d.v) ? st.tags.filter((t) => t !== d.v) : [...st.tags, d.v]; },
    clear() { stopWait(); Object.assign(st, { tags: [], groups: [], at: null, ref: null, refOpen: false, open: false }); },
    pan(d) { st.at = [+d.g, +d.j]; },
    "pan-new"() { st.at = null; },
    "pan-or"(d) { const g = st.groups[+d.g]; const have = st.groups.flat().map((c) => c.hex); const next = ["#48aeb8", "#78bbec", "#d2453a", "#f0a3b8", "#7ea55a"].find((h) => !have.includes(h)); g.push({ hex: next, tol: g[0].tol }); st.at = [+d.g, g.length - 1]; },
    joint(d) {
      const [g, j] = [+d.g, +d.j];
      if (j) st.groups.splice(g, 1, st.groups[g].slice(0, j), st.groups[g].slice(j));
      else st.groups.splice(g - 1, 2, [...st.groups[g - 1], ...st.groups[g]]);
      st.at = [0, 0];
    },
    preset(d) { setColor(d.hex); },
    tol(d) { const now = active(); if (!now) return; if (st.plan === 1) for (const c of st.groups.flat()) c.tol = +d.v; else now.tol = +d.v; },
    "tol-all"() { for (const c of st.groups.flat()) c.tol = 2; },
    pick() { st.picking = !st.picking; },
    sim(d) { st.sim = +d.v; },
    crop(d) { setCrop(+d.v); return false; },
    cancel() { cancel(); return false; },
    weak() { st.open = !st.open; },
    like() {
      if (st.ref?.id === st.sel) { stopWait(); st.ref = null; st.refOpen = false; return; }
      stopWait();
      st.ref = { id: st.sel, rect: null };
      Object.assign(st, { panel: false, open: false, refOpen: false });
      $(".wall").scrollTop = 0;
    },
    "ref-x"() { stopWait(); st.ref = null; st.refOpen = false; },
    "ref-open"() { st.refOpen = !st.refOpen; st.panel = false; },
    unfold() { if (st.tight) { toast("窗口太窄，收起详情就能点开"); return false; } if (st.ref && st.plan === 1) st.refOpen = !st.refOpen; else st.panel = !st.panel; },
    insp() { st.insp = !st.insp; shell(); return false; },
    side() { st.side = !st.side; shell(); return false; },
    values() { st.values = !st.values; redrawLook(); return false; },
    "copy-all"() { copy(colorsOf(byId(st.sel)).map((c) => c.hex.toUpperCase()).join(" ")); return false; },
    copy(d) { copy(d.hex.toUpperCase()); return false; },
    find(d, e) {
      // 点一下只找这一种；再点一下去掉。Shift 或方案 2 里接着点别的，就一起找。
      const add = e.shiftKey || st.plan === 2;
      if (finding(d.hex)) {
        st.groups = st.groups.map((g) => g.filter((c) => c.hex !== d.hex)).filter((g) => g.length);
      } else {
        const own = colorsOf(byId(st.sel)).map((c) => c.hex);
        st.groups = add ? st.groups.filter((g) => g.every((c) => own.includes(c.hex))) : [];
        st.groups.push([{ hex: d.hex, tol: 1 }]);
        // 换成找颜色时，标签条件留着；相像排序也留着
      }
      st.at = st.groups.length ? [st.groups.length - 1, 0] : null;
      $(".wall").scrollTop = 0;
    },
  };
  app.addEventListener("click", (e) => {
    const b = e.target.closest("[data-act]");
    if (b) {
      if (acts[b.dataset.act]?.(b.dataset, e) !== false) {
        const keep = b.dataset;
        draw();
        if (keep.act === "like" || keep.act === "tag") drawInsp();
        // 重画以后焦点回到同一个按钮
        const same = $$(`[data-act="${keep.act}"]`).find((n) => ["v", "g", "j", "hex"].every((k) => n.dataset[k] === keep[k]));
        if (same && e.detail === 0) same.focus();
      }
      return;
    }
    const it = e.target.closest(".card");
    if (it) {
      if (st.picking) return pickAt(it, e);
      st.sel = it.dataset.id;
      st.look = -1;
      for (const n of $$(".card")) n.setAttribute("aria-selected", n.dataset.id === st.sel);
      drawInsp();
      return;
    }
    if ((st.panel && st.plan === 1) || st.refOpen) if (!e.target.closest(".k-popup, .inspector")) { st.panel = false; st.refOpen = false; draw(); }
  });
  /** 从图上取色：读点到的那一小块。 */
  const pickAt = (el, e) => {
    const im = $("img", el);
    const box = im.getBoundingClientRect();
    const c = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
    c.canvas.width = c.canvas.height = 1;
    const k = im.naturalWidth / box.width;
    let hex = colorsOf(byId(el.dataset.id))[0].hex;
    try {
      c.drawImage(im, (e.clientX - box.left) * k - 6, (e.clientY - box.top) * k - 6, 12, 12, 0, 0, 1, 1);
      hex = `#${[...c.getImageData(0, 0, 1, 1).data].slice(0, 3).map((v) => v.toString(16).padStart(2, "0")).join("")}`;
    } catch {
      // 直接双击打开网页时浏览器不让读像素，退回这张图的主色
    }
    setColor(hex);
    st.picking = false;
    draw();
  };

  // 看哪种颜色：指针在色块、空隙与纸签上都算看着同一种，离开整块才收
  app.addEventListener("pointerover", (e) => {
    const b = e.target.closest(".stroke-hits > button");
    if (b && st.look !== +b.dataset.i) { st.look = +b.dataset.i; redrawLook(); }
    else if (st.look >= 0 && !e.target.closest("[data-role=look]") && !q.has("look")) { st.look = -1; redrawLook(); }
  });
  app.addEventListener("focusin", (e) => {
    const b = e.target.closest(".stroke-hits > button");
    if (b && b.matches(":focus-visible") && st.look !== +b.dataset.i) { const i = +b.dataset.i; st.look = i; redrawLook(); $(`.stroke-hits > button[data-i="${i}"]`).focus(); }
  });

  // 拖动：色轮、深浅、色谱框、裁切框
  const drag = (e, move, end) => {
    e.preventDefault();
    const go = (ev) => move(ev);
    const stop = () => { removeEventListener("pointermove", go); removeEventListener("pointerup", stop); end?.(); };
    addEventListener("pointermove", go);
    addEventListener("pointerup", stop);
    go(e);
  };
  app.addEventListener("pointerdown", (e) => {
    const wheel = e.target.closest("[data-role=wheel]");
    if (wheel) {
      const box = wheel.getBoundingClientRect();
      return drag(e, (ev) => {
        const [dx, dy] = [(ev.clientX - box.left) / box.width - 0.5, (ev.clientY - box.top) / box.height - 0.5];
        const h = ((Math.atan2(dy, dx) * 180) / Math.PI + 450) % 360;
        const L = +$(".wheel-l").value;
        setColor(hexOf(L, Math.min(1, Math.hypot(dx, dy) * 2) * maxC(L, h) * 0.98, h));
        loupe();
        drawWall();
      }, draw);
    }
    const width = e.target.closest(".frame-w");
    const frame = e.target.closest(".frame");
    if (frame) st.at = [+frame.dataset.g, +frame.dataset.j];
    if (width) {
      const c = active();
      const spec = $(".spec-main").getBoundingClientRect();
      return drag(e, (ev) => {
        const off = Math.abs((ev.clientX - spec.left) / spec.width - xOf(lch(c.hex).h)) * 360;
        const tol = off < 21 ? 0 : off < 33 ? 1 : 2;
        if (tol !== c.tol) { c.tol = tol; frames(); drawWall(); }
      }, draw);
    }
    const spec = e.target.closest("[data-role=spec]");
    if (spec && !e.target.closest(".spec-ticks")) {
      const box = spec.getBoundingClientRect();
      const [v, m] = [$(".spec-vivid"), $(".spec-muted")];
      return drag(e, (ev) => {
        const x = clamp((ev.clientX - box.left) / box.width, 0, 0.999);
        const y = ev.clientY - box.top;
        const low = y > m.offsetTop - 1;
        const el = low ? m : v;
        const L = LTOP - (LTOP - LBOT) * clamp((y - el.offsetTop) / el.clientHeight, 0, 1);
        const h = (H0 + x * 360) % 360;
        setColor(hexOf(L, low ? 0.046 : Math.max(0.07, maxC(L, h) * 0.94), h));
        frames();
        drawWall();
      }, draw);
    }
    const grey = e.target.closest("[data-role=grey]");
    if (grey && !e.target.closest(".spec-ticks")) {
      const box = grey.getBoundingClientRect();
      return drag(e, (ev) => { setColor(hexOf(1 - clamp((ev.clientX - box.left) / box.width, 0, 1) * 0.86, 0.004, 90)); frames(); drawWall(); }, draw);
    }
    const crop = e.target.closest(".crop-frame");
    if (crop) {
      const box = $("[data-role=crop]").getBoundingClientRect();
      const r = { ...st.ref.rect };
      const from = [e.clientX, e.clientY];
      const corner = [...crop.children].indexOf(e.target);
      const next = { ...r };
      return drag(e, (ev) => {
        const [dx, dy] = [(ev.clientX - from[0]) / box.width, (ev.clientY - from[1]) / box.height];
        if (corner < 0) { next.x = clamp(r.x + dx, 0, 1 - r.w); next.y = clamp(r.y + dy, 0, 1 - r.h); }
        else {
          const left = corner % 2 === 0;
          const top = corner < 2;
          const [x2, y2] = [r.x + r.w, r.y + r.h];
          if (left) { next.x = clamp(r.x + dx, 0, x2 - 0.08); next.w = x2 - next.x; } else next.w = clamp(r.w + dx, 0.08, 1 - r.x);
          if (top) { next.y = clamp(r.y + dy, 0, y2 - 0.05); next.h = y2 - next.y; } else next.h = clamp(r.h + dy, 0.05, 1 - r.y);
        }
        Object.assign(crop.style, { left: `${next.x * 100}%`, top: `${next.y * 100}%`, width: `${next.w * 100}%`, height: `${next.h * 100}%` });
      }, () => { if (["x", "y", "w", "h"].some((k) => Math.abs(next[k] - r[k]) > 0.004)) startWait(next); });
    }
  });
  app.addEventListener("input", (e) => {
    if (e.target.dataset.role !== "light") return;
    const now = active();
    if (now) { const { C, h } = lch(now.hex); now.hex = hexOf(+e.target.value, C, h); }
    wheelPaint();
    drawWall();
  });
  app.addEventListener("change", (e) => e.target.dataset.role === "light" && draw());
  addEventListener("keydown", (e) => {
    if (e.key === "Enter" && e.target.dataset?.role === "input" && e.target.value.trim()) { st.tags.push(e.target.value.trim()); draw(); }
    if (e.key === "Enter" && e.target.matches?.(".card")) e.target.click();
    if (e.key !== "Escape") return;
    if (st.picking) st.picking = false;
    else if (st.wait) return cancel();
    else if (st.panel || st.refOpen) Object.assign(st, { panel: false, refOpen: false });
    else return;
    draw();
  });

  // ---------------------------------------------------------------- 对照页自己的控制条，不属于产品
  const bar = $("#bar");
  const SCENES = {
    color: { name: "按颜色找图", set: { tags: ["夜景"], groups: () => parseColors("暖黄,蓝|青"), panel: true, ref: null, sel: "night-window" } },
    image: { name: "以图搜图", set: { tags: [], groups: () => [], panel: false, ref: { id: "blue-ref", rect: null }, sel: "blue-ref" } },
    wait: { name: "临时读取一块", set: { tags: [], groups: () => [], panel: false, ref: { id: "blue-ref", rect: null }, sel: "blue-ref" }, then: () => startWait({ ...EYE_RECT }) },
    edge: { name: "纯白与点缀色", set: { tags: [], groups: () => [], panel: false, ref: null, sel: "white-rabbit" } },
  };
  let scene = st.ref ? "image" : "color";
  const opt = (k, v, name, on) => `<button data-bar="${k}" data-v="${v}" aria-pressed="${on}">${name}</button>`;
  function controls() {
    if (!bar || bar.hidden) return;
    bar.innerHTML = `<div>${opt("plan", 1, "方案 1　颜料即入口", st.plan === 1)}${opt("plan", 2, "方案 2　标尺与索引", st.plan === 2)}</div><div>${opt("theme", "light", "日间", st.theme === "light")}${opt("theme", "dark", "夜间", st.theme === "dark")}</div><div>${Object.entries(SCENES).map(([k, s]) => opt("scene", k, s.name, scene === k)).join("")}</div><div>${opt("size", "wide", "宽窗口", !app.dataset.narrow)}${opt("size", "narrow", "最窄 640", !!app.dataset.narrow)}</div><p>剪贴板　<b>${st.clip ? esc(st.clip) : "没有动过"}</b></p>`;
  }
  bar?.addEventListener("click", (e) => {
    const b = e.target.closest("[data-bar]");
    if (!b) return;
    const { bar: k, v } = b.dataset;
    if (k === "plan") { st.plan = +v; st.refOpen = false; }
    if (k === "theme") st.theme = v;
    if (k === "size") { if (v === "narrow") app.dataset.narrow = "1"; else delete app.dataset.narrow; }
    if (k === "scene") {
      stopWait();
      scene = v;
      const s = SCENES[v].set;
      Object.assign(st, s, { groups: s.groups(), ref: s.ref && { ...s.ref }, at: [1, 1], open: false, refOpen: false, look: -1 });
      fixAt();
    }
    shell();
    if (k === "scene") SCENES[v].then?.();
  });
  if (q.has("embed")) bar.hidden = true;
  app.toggleAttribute("data-hold", q.has("hold"));
  if (q.has("view")) app.dataset.view = q.get("view");
  addEventListener("resize", () => shell());
  document.fonts.ready.then(() => {
    // 色卡特写用：正在按这张图的第几种颜色找
    if (q.has("find")) st.groups = q.get("find").split(",").map((i) => [{ hex: colorsOf(byId(st.sel))[+i].hex, tol: 1 }]);
    shell();
    if (q.has("wait")) startWait({ ...EYE_RECT }, +(q.get("wait") || 0));
    if (q.has("copied")) { st.copied = colorsOf(byId(st.sel))[+q.get("copied")].hex.toUpperCase(); redrawLook(); }
    if (q.has("scroll")) $(".wall").scrollTop = +q.get("scroll");
    document.documentElement.dataset.ready = "1";
  });
})();
