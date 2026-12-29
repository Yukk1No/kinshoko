// 查看器：顶行照应用里的样子。吸管指到哪里，旁边就写色号和张数；点一下停住，可以复制或去找同色。
(() => {
  const { nameOf, IMAGES, paint } = window.Lib;
  const { st, $, icon, tip, byId, clamp, alone, pip } = window.App;

  // ---- 读像素。双击打开网页时浏览器不让读旁边的图片文件，所以读 vendor/px 里的一份
  const boards = new Map();
  const board = (id) => {
    if (!boards.has(id))
      boards.set(id, (async () => {
        if (!window.PX?.[id]) await new Promise((ok, no) => { const s = document.createElement("script"); s.src = `vendor/px/${id}.js`; s.onload = ok; s.onerror = no; document.head.append(s); });
        const image = new Image();
        image.src = window.PX[id];
        await image.decode();
        const canvas = document.createElement("canvas");
        canvas.width = image.naturalWidth;
        canvas.height = image.naturalHeight;
        const c = canvas.getContext("2d", { willReadFrequently: true });
        c.drawImage(image, 0, 0);
        return { canvas, c, w: canvas.width, h: canvas.height };
      })());
    return boards.get(id);
  };
  const colorAt = (b, u, v) => {
    const [x, y] = [clamp(Math.floor(u * b.w), 1, b.w - 2), clamp(Math.floor(v * b.h), 1, b.h - 2)];
    const { data } = b.c.getImageData(x - 1, y - 1, 3, 3);
    const sum = [0, 0, 0];
    for (let i = 0; i < data.length; i += 4) for (const k of [0, 1, 2]) sum[k] += data[i + k];
    return `#${sum.map((s) => Math.round(s / 9).toString(16).padStart(2, "0")).join("")}`;
  };
  /** 放大的一小块，中间一格就是吸到的颜色。 */
  const zoomPaint = (canvas, b, u, v) => {
    const n = 11;
    const k = 3 * n * 2;
    canvas.width = canvas.height = k * 2;
    const c = canvas.getContext("2d");
    c.imageSmoothingEnabled = false;
    c.drawImage(b.canvas, Math.floor(u * b.w) - (n - 1) / 2, Math.floor(v * b.h) - (n - 1) / 2, n, n, 0, 0, k * 2, k * 2);
  };

  // ---------------------------------------------------------------- 顶行与舞台
  const FLIP = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 14v2M12 20v2M12 2v2M12 8v2M20.288 16.703A1 1 0 0022 16V8a1 1 0 00-1.712-.703l-3.990 3.991a1 1 0 00-.001 1.424zM3.712 16.703A1 1 0 012 16V8a1 1 0 011.712-.703l3.990 3.991a1 1 0 01.001 1.424z"/></svg>';
  const dock = (id, label, body, attr = "") => `<div class="k-dock-cell" data-dock-id="${id}"><button type="button" class="k-dock-item" ${tip(label)} ${attr}><span class="k-dock-icon">${body}</span></button></div>`;
  const viewer = () => {
    if (!st.view) return "";
    const it = byId(st.view.id);
    const i = IMAGES.indexOf(it);
    return `<section class="viewer" role="region" aria-label="原图查看器" ${st.view.drop ? "data-drop" : ""}><header class="viewer-bar"><button class="k-icon-btn viewer-back" data-act="view-back" ${tip("返回图片墙")}>${icon("ArrowLeft")}</button><div class="viewer-caption"><span class="viewer-title"><span class="viewer-title-head">${it.line}</span><span class="viewer-title-tail">.png</span></span></div>
      <div class="viewer-navigation"><button class="k-icon-btn" data-act="view-step" data-v="-1" ${tip("上一张")}>${icon("ChevronLeft")}</button><span class="viewer-index">${i + 1} / ${IMAGES.length}</span><button class="k-icon-btn" data-act="view-step" data-v="1" ${tip("下一张")}>${icon("ChevronRight")}</button></div>
      <div class="viewer-zoom"><button class="k-icon-btn viewer-zoom-toggle" data-act="view-fit" ${tip("适应窗口")}><span class="viewer-zoom-icon">${icon("Scan")}</span><output></output></button></div>
      <div class="viewer-tools"><div class="k-dock" role="toolbar" aria-label="查看工具">${dock("flip", "水平翻转，H", FLIP)}${dock("grayscale", "黑白预览，G", icon("Contrast"))}<span class="k-dock-sep"></span>${dock("pick", "取色，I", icon("Pipette"), `data-act="view-drop" aria-pressed="${st.view.drop}"`)}${dock("pin", "钉住整图，P", icon("Pin"))}${dock("crop", "框选局部", icon("Crop"))}<span class="k-dock-sep"></span>${dock("overflow", "更多工具", icon("MoreHorizontal"))}</div></div><button class="k-icon-btn viewer-focus" ${tip("只看画")}>${icon("Maximize")}</button></header>
      <div class="viewer-stage" data-background="mid" data-role="stage"><img class="viewer-image" src="art/${it.id}.webp" alt="${it.line}" draggable="false"><div class="drops"></div></div></section>`;
  };
  /** 图在舞台里的位置：zoom 是 [倍数, 横向中心, 纵向中心]，没有就适应窗口。 */
  const fit = () => {
    const stage = $(".viewer-stage");
    const it = byId(st.view.id);
    const [W, H] = [stage.clientWidth, stage.clientHeight];
    const base = Math.min(W / it.w, H / it.h, 1);
    const [k, cx, cy] = st.view.zoom ?? [1, 0.5, 0.5];
    const s = base * k;
    const [w, h] = [it.w * s, it.h * s];
    const hold = (at, full, room) => (full <= room ? (room - full) / 2 : clamp(room / 2 - at * full, room - full, 0));
    return { x: hold(cx, w, W), y: hold(cy, h, H), w, h, s, W, H };
  };
  const viewerPaint = async () => {
    if (!st.view) return;
    const f = fit();
    const img = $(".viewer-image");
    Object.assign(img.style, { width: `${f.w}px`, height: `${f.h}px`, left: 0, top: 0, transform: `translate(${f.x}px, ${f.y}px)` });
    $(".viewer-zoom-toggle output").textContent = `${Math.round(f.s * 100)}%`;
    await drops();
  };
  /** 点击处在图里的位置；点在图外返回 null。 */
  const spot = (e) => {
    const b = $(".viewer-image").getBoundingClientRect();
    const [u, v] = [(e.clientX - b.left) / b.width, (e.clientY - b.top) / b.height];
    return u >= 0 && u < 1 && v >= 0 && v < 1 ? [u, v] : null;
  };

  const thumbs = (list) => {
    const show = list.slice(0, 5);
    const rest = list.length - show.length;
    return show.length ? `<div class="drop-thumbs">${show.map((a, i) => `<span style="background-image:url(art/${a.id}.webp)">${rest > 0 && i === show.length - 1 ? `<b>+${rest}</b>` : ""}</span>`).join("")}</div>` : "";
  };
  /** 跟着指针的小纸条：左边放大的一小块，挨着一格吸到的颜色，右边色号和张数。 */
  const slip = (hex, n) => `<div class="drop-live"><span class="lens" style="--own:${hex}"><canvas></canvas><i></i></span><div class="drop-words"><b class="drop-hex">${hex.toUpperCase()}</b><p>${nameOf(hex)}<span>${n ? `${n} 张同色` : "没有同色图"}</span></p></div></div>`;
  /** 一直跟着的是小条，点一下停住后长成小卡片；两样都放在取色点旁边，不盖住它。 */
  const drops = async () => {
    const v = st.view;
    const host = $(".drops");
    if (!v || !host) return;
    const at = v.at ?? (v.drop ? v.live : null);
    if (!at) { host.innerHTML = ""; return; }
    const b = await board(v.id);
    if (st.view !== v || !host.isConnected) return;
    const [u, y] = at;
    const hex = colorAt(b, u, y);
    const same = alone(hex, IMAGES);
    const f = fit();
    const [px, py] = [f.x + u * f.w, f.y + y * f.h];
    const HEX = hex.toUpperCase();
    const key = `${v.at ? "card" : "live"}/${hex}/${st.copied === HEX}`;
    if (host.dataset.key !== key || !host.firstChild) {
      host.dataset.key = key;
      host.innerHTML = `<i class="drop-line"></i><i class="drop-at" style="--own:${hex}"></i>` + (v.at
        ? `<div class="drop-card" role="dialog" aria-label="取到的颜色"><div class="drop-stroke"><canvas></canvas></div><div class="drop-read"><b class="drop-hex">${HEX}</b><span class="drop-name">${nameOf(hex)}</span><span class="drop-n">${same.length ? `库里有 ${same.length} 张` : "库里没有同色图"}</span></div>${thumbs(same)}<div class="drop-acts"><button class="k-btn" data-act="copy" data-hex="${hex}" data-from="drop">${st.copied === HEX ? `${icon("Check", 14, 2)}已复制` : `${icon("Copy", 14)}复制色号`}<kbd>C</kbd></button><button class="k-btn is-primary" data-act="view-find" data-hex="${hex}" ${same.length ? "" : "disabled"}>${icon("Search", 14)}找同色<kbd>Enter</kbd></button></div></div>`
        : slip(hex, same.length));
      // 吸到什么颜色，就在卡片上刮一笔；和详情里的色卡同一把刀
      if (v.at) window.App.sweep($(".drop-stroke", host), host.dataset.hex !== hex);
      host.dataset.hex = v.at ? hex : "";
      if (v.at) paint($(".drop-stroke > canvas", host), { id: v.id, medium: "knife", colors: [{ hex, share: 1 }], width: $(".drop-stroke", host).clientWidth, height: 44 });
    }
    if (!v.at) zoomPaint($(".lens > canvas", host), b, u, y);
    // 往画面外侧放，少挡中间的画；那边放不下就换一边，上下都收在舞台里
    const card = $(".drop-card, .drop-live", host);
    const [w, h] = [card.offsetWidth, card.offsetHeight];
    const away = v.at ? 34 : 28;
    const roomR = px + away + w + 12 <= f.W;
    const roomL = px - away - w >= 12;
    const right = roomR && (px >= f.W / 2 || !roomL);
    const left = right ? px + away : px - away - w;
    const fits = left >= 8;
    const top = fits ? clamp(py - (v.at ? 36 : h / 2), 12, f.H - h - 12) : py + away + h + 12 <= f.H ? py + away : py - away - h;
    Object.assign(card.style, { left: `${clamp(left, 8, f.W - w - 8)}px`, top: `${top}px` });
    Object.assign($(".drop-at", host).style, { left: `${px}px`, top: `${py}px` });
    Object.assign($(".drop-line", host).style, { display: v.at && fits ? "" : "none", left: `${right ? px + 9 : px - away}px`, top: `${py}px`, width: `${away - 9}px` });
  };
  const viewerMove = (e) => {
    if (!st.view?.drop || st.view.at || window.App.dragging) return;
    st.view.live = e.target.closest?.(".viewer-stage") ? spot(e) : null;
    drops();
  };
  const viewerClick = (e) => {
    if (!st.view?.drop || e.target.closest(".drop-card")) return;
    const at = spot(e);
    st.copied = null;
    st.view.at = at;
    st.view.live = at;
    drops();
  };
  const viewerWheel = (e) => {
    if (!e.target.closest?.(".viewer-stage") || e.target.closest(".drop-card")) return;
    e.preventDefault();
    const at = spot(e);
    const [k, cx, cy] = st.view.zoom ?? [1, 0.5, 0.5];
    const next = clamp(k * (e.deltaY < 0 ? 1.18 : 1 / 1.18), 1, 8);
    const f = fit();
    // 指针底下的那一点不动
    const [mx, my] = at ?? [cx, cy];
    const g = next / k;
    const cur = [(f.W / 2 - f.x) / f.w, (f.H / 2 - f.y) / f.h];
    st.view.zoom = next === 1 ? null : [next, mx + (cur[0] - mx) / g, my + (cur[1] - my) / g];
    viewerPaint();
  };

  // ---------------------------------------------------------------- 在图片墙上取色：同一个小条，跟着指针
  let wallKey = "";
  const wallLens = async (e) => {
    const host = $(".wall-lens");
    const el = st.picking && e.target.closest?.(".card");
    if (!host) return;
    if (!el) { host.hidden = true; return; }
    const r = el.getBoundingClientRect();
    const at = [(e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height];
    const key = (wallKey = `${el.dataset.id}/${at}`);
    const b = await board(el.dataset.id);
    if (wallKey !== key || !st.picking) return;
    const hex = colorAt(b, ...at);
    const n = alone(hex).length;
    host.hidden = false;
    host.innerHTML = slip(hex, n);
    zoomPaint($(".lens > canvas", host), b, ...at);
    const main = $(".app-main").getBoundingClientRect();
    const [w, h] = [host.offsetWidth, host.offsetHeight];
    const x = e.clientX - main.left + 20;
    host.style.left = `${x + w > main.width - 8 ? e.clientX - main.left - 20 - w : x}px`;
    host.style.top = `${clamp(e.clientY - main.top - h / 2, 60, main.height - h - 8)}px`;
  };
  const wallPick = async (el, e) => {
    const r = el.getBoundingClientRect();
    const at = [(e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height];
    return colorAt(await board(el.dataset.id), ...at);
  };

  Object.assign(window.App, { viewer, viewerPaint, viewerMove, viewerClick, viewerWheel, drops, wallLens, wallPick });
})();
