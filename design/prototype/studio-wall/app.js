// 新界面原型（一次性代码，不进正式程序）。状态全在内存里，刷新就复原。
import { images as seedImages, fresh, canvasArt } from "./art.js";
import { sealBookSVG, OPEN_MS, SEAL_MS } from "./sealbook.js";

const $ = (s, r = document) => r.querySelector(s), $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const P = {
  search: "M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14M20 20l-4-4", pin: "M9 4h6l-1 6 4 4H6l4-4-1-6M12 14v6", x: "M6 6l12 12M18 6L6 18", down: "M6 9l6 6 6-6", imp: "M12 4v11M7.5 10.5L12 15l4.5-4.5M4 16v3.5h16V16",
  sort: "M4 5h16v14H4zM9 5v14M15 5v14", back: "M19 12H5M11 6l-6 6 6 6", l: "M15 6l-6 6 6 6", r: "M9 6l6 6-6 6", fit: "M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5", one: "M6 8l2-2v12M16 8l2-2v12M12 9.5v.01M12 14.5v.01", mir: "M12 3v18M8 7l-5 10h5zM16 7l5 10h-5z",
  tuck: "M4 12h11M10 7l5 5-5 5M20 5v14", all: "M4 4h7v9H4zM13 4h7v5h-7zM13 11h7v9h-7zM4 15h7v5H4z", dir: "M3 6h6l2 2h10v11H3z", crop: "M7 3v14h14M3 7h14v14", cap: "M4 8V4h4M16 4h4v4M20 16v4h-4M8 20H4v-4", bin: "M5 7h14M9 7V4h6v3M7 7l1 13h8l1-13", neu: "M12 5v14M5 12h14", get: "M12 5v10M8 11l4 4 4-4M5 19h14", check: "M5 12.5l4.5 4.5L19 7.5", min: "M4 12h16", max: "M5 5h14v14H5z", star: "M12 4l2.4 5.2 5.6.6-4.2 3.8 1.2 5.6-5-2.9-5 2.9 1.2-5.6L4 9.8l5.6-.6z", heart: "M12 20C5 15 3.5 11.500 4.500 8.500 6 5 10 5 12 8c2-3 6-3 7.500.500 1 3-.500 6.500-7.500 11.500z",
};
const ic = (n) => `<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="${P[n]}"/></svg>`;
const MARK = `<svg width="26" height="26" viewBox="6 4 20 25" aria-hidden="true"><path fill="var(--ink)" fill-rule="evenodd" d="M12 6 H20 A2 2 0 0 1 22 8 V27 L16 22.5 L10 27 V8 A2 2 0 0 1 12 6 Z M14.800 15.750 A3 3 0 1 1 17.200 15.750 L18 19.500 H14 Z"/></svg>`;

const GROUPS = { 瞳色: ["蓝瞳", "红瞳", "金瞳", "紫瞳", "绿瞳"], 发色: ["银发", "黑发", "粉发", "金发", "蓝发", "棕发", "紫发"], 发型: ["长发", "短发", "双马尾"], 画面: ["特写", "线稿", "黑白"], 光线: ["晴天", "逆光", "夕阳", "夜晚", "室内光"], 表情: ["微笑", "大笑", "害羞", "平静", "闭眼"], 服装: ["水手服", "衬衫", "和服", "卫衣", "蝴蝶结", "发卡", "耳机", "花"], 背景: ["天空", "森林", "城市", "室内", "海"] };
const groupOf = (t) => Object.keys(GROUPS).find((g) => GROUPS[g].includes(t));
const PX = { new: "新作", rec: "推荐", rank: "榜单", fav: "我的收藏" };
const TONES = [["亮", "#f6f6f6"], ["浅灰", "#c2c2c2"], ["深灰", "#474747"], ["黑", "#1d1d1d"]];

let images, S, desk, undoFn;
const byTitle = (t) => images.find((i) => i.tags.includes(t[0]) && i.tags.includes(t[1]) && !i.tags.includes("特写") && !i.tags.includes("线稿") && !i.tags.includes("黑白"));
let n = 0; const nid = () => "m" + ++n;
function init() {
  images = seedImages.map((i) => ({ ...i, tags: [...i.tags], note: "", del: false, cap: ["午后积云", "眼睛练习4"].includes(i.title) }));
  S = { place: "all", cond: {}, q: "", open: null, posture: "draw", view: null, sel: new Set(), size: 190, safe: true, tuck: false, got: new Set(), artist: null, done: new Set(), scroll: 0 };
  const it = (t, part, open, x, y, w) => { const im = byTitle(t); return { id: nid(), img: im.id, rect: part && im[part], open, x, y, w }; };
  desk = { cur: "a", groups: [
    { id: "a", name: "生日贺图", items: [it(["银发", "天空"], null, true, .06, .56, 176), it(["蓝发", "水手服"], "hairArea", true, .64, .10, 210), it(["银发", "和服"], "eyes", false, .5, .4, 220)] },
    { id: "b", name: "和服练习", items: [it(["黑发", "和服"], null, true, .08, .08, 170), it(["金发", "和服"], null, true, .62, .1, 180), it(["蓝发", "和服"], "eyes", true, .6, .72, 230)] },
    { id: "c", name: "夜景", items: [it(["银发", "夜晚"], null, true, .1, .5, 160), { ...it(["黑发", "耳机"], null, true, .55, .1, 280) }] },
  ] };
}
const img = (id) => images.find((i) => i.id === id) || fresh.find((i) => i.id === id);
const group = () => desk.groups.find((g) => g.id === desk.cur);
const FULL = [0, 0, 1, 1];
const ratio = (im, r) => (im.H * (r || FULL)[3]) / (im.W * (r || FULL)[2]);
/** 图的一块，填满 w × h。fill 时按上部居中裁。 */
function crop(im, r, w, h, fill) {
  r = r || FULL; let iw = w / r[2], ih = iw * im.H / im.W, dx = -r[0] * iw, dy = -r[1] * ih;
  if (fill) { const k = Math.max(w / (im.W * r[2]), h / (im.H * r[3])); iw = im.W * k; ih = im.H * k; dx = -r[0] * iw - (r[2] * iw - w) / 2; dy = -r[1] * ih - (r[3] * ih - h) * .38; }
  return `<img src="${im.src}" alt="" draggable="false" style="width:${iw}px;height:${ih}px;left:${dx}px;top:${dy}px">`;
}
const cropBox = (im, r, w, h) => `<span class="crop" style="width:${w}px;height:${h}px">${crop(im, r, w, h, true)}</span>`;

/* ---------- 现在看的是哪些图 ---------- */
const ok = (i) => !(S.safe && i.adult);
const isPx = () => S.place.startsWith("px:");
function pool() {
  const k = S.place;
  if (k === "parts") { const seen = new Set(), out = []; for (const g of desk.groups) for (const m of g.items) if (m.rect && ok(img(m.img))) { const key = m.img + m.rect.map((v) => v.toFixed(2)); if (!seen.has(key)) { seen.add(key); out.push({ key: "p" + key, im: img(m.img), rect: m.rect }); } } return out; }
  if (isPx()) { const o = { new: [0, 1, 2, 3, 4, 5, 6, 7], rec: [5, 2, 7, 0, 3], rank: [3, 6, 1, 4, 7, 2], fav: [2, 5] }[k.slice(3)]; return o.map((q) => fresh[q]).filter(ok).map((im) => ({ key: im.id, im })); }
  return images.filter((i) => (k === "trash") === i.del && ok(i) && (k === "all" || k === "trash" || (k === "caps" ? i.cap : k.startsWith("lib:") ? i.lib === k.slice(4) : i.lib === "工作参考" && i.folder === k.slice(4)))).map((im) => ({ key: im.id, im }));
}
const passes = (im, skip) => Object.entries(S.cond).every(([g, set]) => g === skip || !set.length || set.some((t) => im.tags.includes(t))) && (!S.q || [...im.tags, im.name, im.artist, im.note || ""].some((t) => t.toLowerCase().includes(S.q.toLowerCase()))) && (!S.artist || im.artist === S.artist);
const list = () => pool().filter((t) => passes(t.im));
const placeName = () => ({ all: "全部图片", parts: "钉过的局部", caps: "截图", trash: "回收站" })[S.place] || (S.place === "dir:" ? "未归类" : isPx() ? "pixiv " + PX[S.place.slice(3)] : S.place.slice(4));

/* ---------- 图片墙 ---------- */
const nodes = new Map(), GAP = 4;
function wall() {
  const W = $("#wall").clientWidth, items = list(), size = S.size;
  const most = Math.max(1, Math.round((W + GAP) / (size + GAP))), cols = Math.max(Math.ceil(most / 2), Math.min(most, items.length)), cw = (W - GAP * (cols - 1)) / cols, ys = Array(cols).fill(0), live = new Set();
  for (const t of items) {
    const h = Math.min(cw * ratio(t.im, t.rect), cw * 2.2), c = ys.indexOf(Math.min(...ys)), x = c * (cw + GAP), y = ys[c];
    ys[c] += h + GAP; live.add(t.key);
    let el = nodes.get(t.key); const fresh_ = !el;
    if (!el) { el = document.createElement("div"); el.className = "t new"; el.dataset.key = t.key; el.setAttribute("role", "option"); el.tabIndex = 0; nodes.set(t.key, el); $("#tiles").append(el); }
    el._t = t; el.setAttribute("aria-label", `${t.im.name}，${t.im.tags.slice(0, 4).join("、")}`); el.setAttribute("aria-selected", S.sel.has(t.key));
    const got = isPx() ? S.got.has(t.im.id) : null;
    const html = crop(t.im, t.rect, cw, h) + `<i class="k4"></i>` + (S.place === "trash" ? "" : isPx() ? `<button class="pinb${got ? " done" : ""}" tabindex="-1">${ic(got ? "check" : "get")}${got ? "已收进" : "收进图库"}</button><span class="who">${esc(t.im.artist)}</span>` : `<button class="pinb" tabindex="-1">${ic("pin")}钉住</button>`);
    const sig = cw.toFixed(1) + html.length + got + S.place; if (el._sig !== sig) { el.innerHTML = html; el._sig = sig; }
    el.style.width = cw + "px"; el.style.height = h + "px"; el.style.transform = `translate(${x}px,${y}px)`;
    if (fresh_) requestAnimationFrame(() => requestAnimationFrame(() => el.classList.remove("new")));
    el.classList.remove("gone");
  }
  for (const [k, el] of nodes) if (!live.has(k)) { el.classList.add("gone"); nodes.delete(k); setTimeout(() => el.remove(), 220); }
  // 抽屉打开时让最后一排能滚到抽屉上方
  $("#tiles").style.height = Math.max(...ys, 0) + ($("#drawer").hidden ? 0 : $("#drawer").offsetHeight) + "px";
  const none = $("#none"); none.hidden = items.length > 0;
  if (!items.length) none.innerHTML = Object.keys(S.cond).length || S.q || S.artist ? `<span>没有同时符合这些条件的图</span><button class="b on" data-act="clear">清掉条件</button>` : `<span>${S.place === "trash" ? "回收站是空的" : "这里还没有图"}</span>`;
}

/* ---------- 各处 ---------- */
function top() {
  const c = list().length;
  $("#top").innerHTML = `<button class="b" data-act="menu" aria-label="Kinshoko 菜单">${MARK}</button><button class="b" id="where" data-act="places" aria-expanded="${S.pop === "places"}"><span>${esc(placeName())}</span>${ic("down")}</button><span id="count">${c} 张</span><span class="sp"></span>
  <button class="b" data-act="import" aria-label="导入">${ic("imp")}<span class="lbl">导入</span></button><button class="b${S.posture === "sort" ? " on" : ""}" data-act="sort" aria-pressed="${S.posture === "sort"}" aria-label="整理" title="整理（I）">${ic("sort")}<span class="lbl">整理</span></button>
  <span class="win" aria-hidden="true">${ic("min")}</span><button class="win" data-act="max" aria-label="${document.body.dataset.mode === "fill" ? "还原" : "最大化"}">${ic("max")}</button><span class="win" aria-hidden="true">${ic("x")}</span>`;
}
const countIn = (k) => { const s = S.place; S.place = k; const c = pool().length; S.place = s; return c; };
function placesHTML() {
  const row = (k, icon, name, sub, lib) => `<button class="row${sub ? " sub" : ""}${lib ? " lib" : ""}" data-place="${k}" aria-current="${S.place === k}">${icon ? ic(icon) : ""}<span>${esc(name)}</span><small>${countIn(k)}</small></button>`;
  const folders = ["人物", "眼睛", "服装", "背景", "线稿"];
  return row("all", "all", "全部图片") + row("parts", "crop", "钉过的局部") + row("caps", "cap", "截图") + row("lib:工作参考", "", "工作参考", 0, 1) + folders.map((f) => row("dir:" + f, "dir", f, 1)).join("") + row("dir:", "", "未归类", 1) + row("lib:私人收藏", "", "私人收藏", 0, 1)
    + `<div class="gap"></div>` + Object.entries(PX).map(([k, v]) => row("px:" + k, { new: "neu", rec: "star", rank: "max", fav: "heart" }[k], (k === "new" ? "pixiv " : "") + v)).join("") + `<div class="gap"></div>` + row("trash", "bin", "回收站");
}
function bar() {
  const seal = `<button id="seal" data-act="seal" aria-pressed="${S.safe}" aria-label="安全模式：${S.safe ? "开启" : "关闭"}" title="安全模式：${S.safe ? "开启" : "关闭"}"><svg width="26" height="26" viewBox="0 0 24 24"></svg>${S.safe ? "" : "<b>已关</b>"}</button>`;
  if (S.view) {
    const L = list(), at = L.findIndex((t) => t.key === S.view.key);
    $("#bar").innerHTML = `<button class="b" data-act="back">${ic("back")}返回</button><button class="b" data-act="prev" aria-label="上一张">${ic("l")}</button><button class="b" data-act="next" aria-label="下一张">${ic("r")}</button><span class="vlbl">${at + 1} / ${L.length}</span><span class="tip">${isPx() ? esc(S.view.im.artist) : "拖一下框住想看的部分，松手就钉住"}</span>
    <button class="b" data-act="fit" aria-label="完整显示" title="完整显示">${ic("fit")}</button><button class="b" data-act="one" aria-label="原始像素" title="原始像素">${ic("one")}</button><button class="b${S.view.mir ? " on" : ""}" data-act="mir" aria-pressed="${!!S.view.mir}" aria-label="镜像" title="镜像">${ic("mir")}</button>
    ${isPx() ? `<button class="b on" data-act="get">${ic("get")}${S.got.has(S.view.im.id) ? "已收进" : "收进图库"}</button>` : `<button class="b on" data-act="pinall">${ic("pin")}整张钉住</button>`}`;
    return;
  }
  const old = $("#groups")?.scrollLeft || 0, focused = document.activeElement?.id === "q", caret = focused ? $("#q").selectionStart : 0;
  const tabs = isPx() ? Object.entries(PX).map(([k, v]) => `<button class="b g${S.place === "px:" + k ? " on" : ""}" data-place="px:${k}">${v}</button>`).join("") + tab("画师", S.artist ? [S.artist] : [])
    : Object.keys(GROUPS).map((g) => tab(g, S.cond[g] || [])).join("");
  const keep = focused && $("#q");
  if (keep) { $("#groups").innerHTML = tabs; } else {
    $("#bar").innerHTML = `<label id="find">${ic("search")}<input id="q" type="search" autocomplete="off" placeholder="查找" aria-label="查找标签或文字" value="${esc(S.q)}"></label><div id="groups">${tabs}</div><input id="size" type="range" min="110" max="420" value="${S.size}" aria-label="图片大小" title="图片大小">${seal}`;
    drawSeal(sealP);
  }
  $("#groups").scrollLeft = old;
}
const tab = (g, on) => on.length ? `<span class="b g has"><button data-group="${g}" aria-expanded="${S.open === g}">${on.map(esc).join("、")}</button><button class="x" data-clear="${g}" aria-label="去掉${on.join("、")}">${ic("x")}</button></span>` : `<button class="b g" data-group="${g}" aria-expanded="${S.open === g}">${g}</button>`;
function drawer() {
  const el = $("#drawer"), was = el.hidden, sl = el.firstElementChild?.scrollLeft || 0;
  const typing = S.typing && S.q && !S.view && !isPx();
  el.hidden = !!S.view || !(S.open || typing);
  if (el.hidden) return;
  const base = pool();
  const tags = typing ? Object.values(GROUPS).flat().filter((t) => t.includes(S.q)) : S.open === "画师" ? [...new Set(base.map((t) => t.im.artist))] : GROUPS[S.open];
  if (typing && !tags.length) { el.innerHTML = `<p>没有叫“${esc(S.q)}”的标签，正在按文件名、画师和备注查找</p>`; return; }
  const q = S.q; if (typing) S.q = "";
  el.innerHTML = `<div>${tags.map((t) => {
    const g = groupOf(t), hit = base.filter((b) => S.open === "画师" ? b.im.artist === t : passes(b.im, g) && b.im.tags.includes(t)), on = S.open === "画师" ? S.artist === t : (S.cond[g] || []).includes(t);
    return `<button class="tag" data-tag="${esc(t)}" aria-pressed="${on}" ${hit.length || on ? "" : "disabled"}>${hit[0] ? cropBox(hit[0].im, hit[0].rect, 84, 72) : `<span class="crop"></span>`}<i class="k4"></i><span class="n">${esc(t)}<small>${hit.length}</small></span></button>`;
  }).join("")}</div>`;
  S.q = q; if (!was) { el.style.animation = "none"; el.firstElementChild.scrollLeft = sl; } else el.style.animation = "";
}
function strip() {
  const g = group();
  $("#strip").innerHTML = `<button class="name" data-act="groups" aria-expanded="${S.pop === "groups"}" aria-label="参考组：${g ? esc(g.name) : "没有"}，换一组"><span>${g ? esc(g.name) : "新的一组"}</span>${ic("down")}</button><div class="list">${g?.items.length ? g.items.map((m) => { const im = img(m.img), h = Math.max(46, Math.min(92, 64 * ratio(im, m.rect))); return `<div class="m${m.open ? "" : " off"}"><button data-m="${m.id}" aria-pressed="${m.open}" aria-label="${m.open ? "收起" : "钉回"}这张">${cropBox(im, m.rect, 64, h)}<em>${m.open ? "收起" : "钉回"}</em></button>${m.open ? "" : `<button class="rm" data-rm="${m.id}" aria-label="移出这一组" title="移出这一组">${ic("bin")}</button>`}</div>`; }).join("") : `<div class="hint">把图拖到这里</div>`}</div><button class="b" data-act="tuck" aria-pressed="${S.tuck}" title="${S.tuck ? "放回桌面（F4）" : "全部收到一边（F4）"}" aria-label="${S.tuck ? "放回桌面" : "全部收到一边"}"><span style="${S.tuck ? "rotate:180deg" : ""}">${ic("tuck")}</span></button>`;
}
function pins() {
  const box = $("#pins"), g = group(), H = canvasH(); box.classList.toggle("tuck", S.tuck);
  const keep = new Set();
  for (const m of g?.items || []) if (m.open && ok(img(m.img))) {
    keep.add(m.id); let el = box.querySelector(`[data-pin="${m.id}"]`); const im = img(m.img), h = m.w * ratio(im, m.rect);
    if (!el) { el = document.createElement("div"); el.className = "pin"; el.dataset.pin = m.id; box.append(el); }
    const px = canvasW(); if (!m.abs) m.w = Math.min(m.w, px * .4, (H - 50) * .62 * m.w / h); const x = m.abs ? m.x : 44 + m.x * (px - 44), y = m.abs ? m.y : 36 + m.y * (H - 36);
    if (!m.abs && px > 0) { m.x = Math.max(44, Math.min(x, px - m.w - 8)); m.y = Math.max(40, Math.min(y, H - m.w * ratio(im, m.rect) - 8)); m.abs = true; }
    const h2 = m.w * ratio(im, m.rect); Object.assign(el.style, { left: m.x + "px", top: m.y + "px", width: m.w + "px", height: h2 + "px" });
    if (el._w !== m.w) { el.innerHTML = crop(im, m.rect, m.w, h2); el.firstChild.style.position = "absolute"; el.firstChild.style.maxWidth = "none"; el.insertAdjacentHTML("beforeend", `<button data-close="${m.id}" aria-label="收起这张">${ic("x")}</button>`); el._w = m.w; el.style.overflow = "hidden"; if (m.mir) el.style.scale = "-1 1"; }
  }
  $$(".pin", box).forEach((el) => keep.has(el.dataset.pin) || el.remove());
}
const narrow = () => innerWidth <= 820;
const canvasH = () => narrow() && document.body.dataset.mode !== "fill" ? $("#kin").offsetTop : $("#desk").clientHeight;
const canvasW = () => { const w = $("#desk").clientWidth; return document.body.dataset.mode === "fill" ? w * .58 : narrow() ? w : w - $("#kin").offsetWidth; };
function info() {
  if (S.posture !== "sort") return;
  const L = [...S.sel].map((k) => list().find((t) => t.key === k)?.im).filter(Boolean), el = $("#info"); if (S.view) L.splice(0, 9, S.view.im);
  if (!L.length) { el.innerHTML = `<h2>没有选中图片</h2><p>点一张，或按住 Ctrl 点几张。拖到左边的文件夹就放进去。</p>`; return; }
  const im = L[0], many = L.length > 1, common = im.tags.filter((t) => L.every((i) => i.tags.includes(t))), folders = ["人物", "眼睛", "服装", "背景", "线稿"];
  el.innerHTML = `<h2>${many ? `已选 ${L.length} 张` : esc(im.name)}</h2><p>${many ? "改动会用到每一张" : `${Math.round(im.W * 6)} × ${Math.round(im.H * 6)}，${im.at} 收进`}</p>
  <h3>标签</h3><div class="chips">${common.map((t) => `<span class="chip">${esc(t)}<button class="x" data-untag="${esc(t)}" aria-label="去掉${esc(t)}">${ic("x")}</button></span>`).join("")}</div><input id="addtag" list="alltags" placeholder="加标签" aria-label="加标签"><datalist id="alltags">${Object.values(GROUPS).flat().map((t) => `<option>${t}</option>`).join("")}</datalist>
  <h3>文件夹</h3><div class="chips">${folders.map((f) => `<button class="b${L.every((i) => i.folder === f) ? " on" : ""}" style="background:${L.every((i) => i.folder === f) ? "" : "var(--dip)"}" data-dir="${f}">${f}</button>`).join("")}</div>
  <h3>分级</h3><div class="rate">${["全年龄", "轻度", "敏感", "成人"].map((r) => `<button data-rate="${r}" aria-pressed="${L.every((i) => (i.rate || (i.adult ? "敏感" : "全年龄")) === r)}">${r}</button>`).join("")}</div>
  ${many ? "" : `<h3>来源</h3><p>${im.artist ? `pixiv，${esc(im.artist)}` : "本机文件"}</p><h3>备注</h3><textarea id="note" rows="2" placeholder="写点什么" aria-label="备注">${esc(im.note || "")}</textarea>`}
  <div class="acts"><button class="b" data-act="pinsel">${ic("pin")}钉住</button><button class="b" data-act="${S.place === "trash" ? "undel" : "del"}">${ic("bin")}${S.place === "trash" ? "放回去" : "移到回收站"}</button></div>`;
}
function pop() {
  const el = $("#pop"); el.hidden = !S.pop; if (!S.pop) return;
  el.removeAttribute("style");
  if (S.pop === "places") { el.style.cssText = "left:38px;top:40px;width:250px"; el.innerHTML = placesHTML(); }
  if (S.pop === "menu") { el.style.cssText = "left:6px;top:40px;width:200px"; el.innerHTML = ["设置", "标签与分组", "备份", "导入任务", "关于"].map((t) => `<button class="row" data-act="later">${t}</button>`).join(""); }
  if (S.pop === "groups") { el.style.cssText = "right:80px;top:44px;width:268px"; el.innerHTML = `<button class="row" data-act="newgroup">${ic("neu")}新的一组</button><button class="row" data-place="parts">${ic("crop")}钉过的局部</button>` + desk.groups.map((g) => { const on = g.id === desk.cur, T = on ? "div" : "button"; return `<${T} class="grp" ${on ? 'aria-current="true"' : `data-g="${g.id}"`}>${on ? `<input id="gname" value="${esc(g.name)}" aria-label="改这一组的名字" title="改名">` : `<b>${esc(g.name)}</b>`}<small>${g.items.length} 张</small><div>${g.items.slice(0, 4).map((m) => cropBox(img(m.img), m.rect, 58, 44)).join("")}</div></${T}>`; }).join(""); }
}
function proto() {
  document.body.dataset.posture = S.posture;
  $$("#modes button").forEach((b) => b.setAttribute("aria-pressed", b.dataset.mode === document.body.dataset.mode));
  $("#tones").innerHTML = TONES.map(([t, c], i) => `<button data-tone="${i}" aria-pressed="${document.body.dataset.tone === String(i)}"><i style="background:${c}"></i>${t}</button>`).join("");
  $("#tries").innerHTML = [["find", "找蓝瞳的图"], ["part", "框住眼睛钉到画布旁"], ["swap", "换到“和服练习”那组"]].map(([k, t]) => `<li class="${S.done.has(k) ? "ok" : ""}"><i></i>${t}</li>`).join("");
}
function render() { proto(); top(); $("#tree").innerHTML = placesHTML(); bar(); drawer(); strip(); info(); pop(); pins(); wall(); }

/* ---------- 动作 ---------- */
let tt; function toast(text, undo) { const el = $("#toast"); el.innerHTML = `<span>${esc(text)}</span>` + (undo ? `<button data-act="undo">撤销</button>` : `<span style="width:8px"></span>`); el.classList.remove("off"); undoFn = undo; el.style.bottom = ($("#drawer").hidden ? 12 : $("#drawer").offsetHeight + 12) + "px"; clearTimeout(tt); tt = setTimeout(() => el.classList.add("off"), undo ? 6000 : 2600); }
const snap = () => { const d = structuredClone(desk), im = images.map((i) => ({ ...i, tags: [...i.tags] })); return () => { desk = d; images = im; render(); }; };
const done = (k) => { S.done.add(k); proto(); };
const still = matchMedia("(prefers-reduced-motion:reduce)");
function pinIt(im, rect, from, drop, mir) {
  const back = snap(); let g = group();
  if (!g) { g = { id: nid(), name: "新的一组", items: [] }; desk.groups.unshift(g); desk.cur = g.id; }
  const same = g.items.find((m) => m.img === im.id && String(m.rect) === String(rect || undefined));
  if (same) { same.open = true; if (drop) { same.x = drop.x - same.w / 2; same.y = drop.y - same.w * ratio(im, rect) / 2; same.abs = true; } if (document.body.dataset.mode !== "fill") S.tuck = false; if (rect) done("part"); render(); toast(drop ? "已挪到这里" : "它已经在这一组里"); return; }
  const H = canvasH(), cw = canvasW(), r = ratio(im, rect); let w = rect ? 220 : 170; if (w * r > H * .45) w = H * .45 / r; w = Math.min(w, cw * .5);
  const free = () => { const h = w * r, used = g.items.filter((q) => q.open && q.abs).map((q) => [q.x, q.y, q.w, q.w * ratio(img(q.img), q.rect)]); for (const x of [cw - w - 14, 54]) for (let y = 48; y < H - h - 8; y += 12) if (!used.some((u) => x < u[0] + u[2] + 8 && u[0] < x + w + 8 && y < u[1] + u[3] + 8 && u[1] < y + h + 8)) return [x, y]; return [cw - w - 14 - 24 * (used.length % 6), 60 + 24 * (used.length % 6)]; };
  const [fx, fy] = drop ? [drop.x - w / 2, drop.y - w * r / 2] : free();
  const m = { id: nid(), img: im.id, rect: rect || undefined, open: true, w, mir, abs: true, x: fx, y: fy };
  g.items.push(m); const wasTuck = S.tuck; if (document.body.dataset.mode !== "fill") S.tuck = false;
  if (rect) done("part");
  strip(); pins(); info(); bar(); if (S.place === "parts") wall(); S.view && old();
  const target = S.tuck ? $(`[data-m="${m.id}"]`) : $(`[data-pin="${m.id}"]`);
  if (from && target && !still.matches) { const b = target.getBoundingClientRect(); target.animate([{ transformOrigin: "0 0", transform: `translate(${from.left - b.left}px,${from.top - b.top}px) scale(${from.width / b.width},${from.height / b.height})` }, { transformOrigin: "0 0", transform: "none" }], { duration: 380, easing: "cubic-bezier(.2,.8,.2,1)" }); }
  toast(rect ? "已钉住这一块" : S.tuck && wasTuck ? "已放进这一组" : "已钉住", back);
}
function collect(ims) { const back = snap(), g = new Set(S.got); for (const im of ims) if (!S.got.has(im.id)) { S.got.add(im.id); images.unshift({ ...im, id: "c" + im.id, tags: [...im.tags], remote: false, del: false, note: "", lib: "工作参考", folder: "" }); } render(); toast("已收进 工作参考", () => { back(); S.got = g; render(); }); }
let sealP = 0, sealRaf;
function drawSeal(p) { sealP = p; const s = $("#seal svg"); if (s) s.innerHTML = sealBookSVG(p); }
function seal() { S.safe = !S.safe; const from = sealP, to = S.safe ? 0 : 1, at = performance.now(), ms = still.matches ? 1 : (S.safe ? SEAL_MS : OPEN_MS) * Math.abs(to - from); cancelAnimationFrame(sealRaf); const f = (t) => { const k = Math.min(1, Math.max(0, (t - at) / ms)); drawSeal(from + (to - from) * k); if (k < 1) sealRaf = requestAnimationFrame(f); }; if (S.view && !ok(S.view.im)) close(); const was = S.safe; render(); const n2 = list().length; S.safe = !was; const d = Math.abs(n2 - list().length); S.safe = was; toast(was ? `安全模式已开启${d ? `，收起了 ${d} 张` : ""}` : `安全模式已关闭${d ? `，多出 ${d} 张` : ""}`); sealRaf = requestAnimationFrame(f); }
function go(place) { S.place = place; S.pop = null; S.open = null; S.artist = null; S.sel.clear(); if (place.startsWith("px:")) { S.cond = {}; } if (S.view) close(); $("#wall").scrollTop = 0; render(); }
function toggleTag(t) {
  if (S.open === "画师") S.artist = S.artist === t ? null : t;
  else { const g = groupOf(t), a = S.cond[g] || []; S.cond[g] = a.includes(t) ? a.filter((x) => x !== t) : [...a, t]; if (!S.cond[g].length) delete S.cond[g]; if (S.typing) { S.q = ""; S.typing = false; $("#q").value = ""; } if (t === "蓝瞳" && S.cond[g]) done("find"); }
  $("#wall").scrollTop = 0; render();
}

/* ---------- 大图 ---------- */
let V;
function openView(t) { S.view = { key: t.key, im: t.im, rect: t.rect }; S.pop = null; S.open = null; S.typing = false; $("#view").hidden = false; document.activeElement?.blur?.(); fit(true); render(); }
function close() { const k = S.view?.key; S.view = null; $("#view").hidden = true; $("#view").innerHTML = ""; render(); nodes.get(k)?.focus({ preventScroll: true }); }
function fit(first) {
  const v = $("#view"), im = S.view.im, W = v.clientWidth, H = v.clientHeight, r = first && S.view.rect || FULL, m = first && S.view.rect ? .82 : 1, k = Math.min(W * m / (im.W * r[2]), H * m / (im.H * r[3]));
  V = { k, x: W / 2 - (r[0] + r[2] / 2) * im.W * k, y: H / 2 - (r[1] + r[3] / 2) * im.H * k }; paint();
}
function paint() {
  const v = $("#view"), im = S.view.im; let e = $("img", v); if (!e || e.dataset.id !== im.id) { v.innerHTML = `<img data-id="${im.id}" alt="${esc(im.name)}" src="${im.src}">`; e = $("img", v); }
  e.style.width = im.W * V.k + "px"; e.style.transform = S.view.mir ? `translate(${V.x + im.W * V.k}px,${V.y}px) scaleX(-1)` : `translate(${V.x}px,${V.y}px)`; old();
}
const flip = (r) => S.view.mir ? [1 - r[0] - r[2], r[1], r[2], r[3]] : r;
function old() { // 以前钉过的部分：再点一下就钉回来
  const v = $("#view"), im = S.view.im; $$(".old", v).forEach((e) => e.remove()); if (isPx()) return; const seen = new Set();
  for (const g of desk.groups) for (const m of g.items) if (m.img === im.id && m.rect && !seen.has(String(m.rect))) { seen.add(String(m.rect)); const r = flip(m.rect), b = document.createElement("button"); b.className = "old"; b._r = m.rect; b.setAttribute("aria-label", `钉过的部分，在${g.name}`); b.innerHTML = `<i class="k4"></i><span>${g.id === desk.cur && m.open ? "正钉着" : "再钉一次"}</span>`; Object.assign(b.style, { left: V.x + r[0] * im.W * V.k + "px", top: V.y + r[1] * im.H * V.k + "px", width: r[2] * im.W * V.k + "px", height: r[3] * im.H * V.k + "px" }); v.append(b); }
}
function zoom(f, cx, cy) { const k = Math.max(.1, Math.min(24, V.k * f)); f = k / V.k; V.x = cx - (cx - V.x) * f; V.y = cy - (cy - V.y) * f; V.k = k; paint(); }
function step(d) { const L = list(), i = L.findIndex((t) => t.key === S.view.key), t = L[(i + d + L.length) % L.length]; S.view = { key: t.key, im: t.im, rect: t.rect }; fit(true); bar(); info(); }
let space = false;
$("#view").addEventListener("wheel", (e) => { e.preventDefault(); const b = $("#view").getBoundingClientRect(); zoom(Math.exp(-e.deltaY * .0016), e.clientX - b.left, e.clientY - b.top); }, { passive: false });
$("#view").addEventListener("pointerdown", (e) => {
  const v = $("#view"), b = v.getBoundingClientRect(), x0 = e.clientX - b.left, y0 = e.clientY - b.top, o = e.target.closest(".old"), im = S.view.im;
  v.setPointerCapture(e.pointerId); const panning = e.button === 1 || space || isPx(), from = { ...V }; let f, rc;
  const mv = (q) => { const x = q.clientX - b.left, y = q.clientY - b.top;
    if (panning) { V.x = from.x + x - x0; V.y = from.y + y - y0; paint(); return; }
    if (!f && Math.hypot(x - x0, y - y0) < 6) return; if (!f) { f = document.createElement("div"); f.id = "frame"; f.innerHTML = `<i class="k4"></i>`; v.append(f); }
    const X0 = Math.max(V.x, 0), Y0 = Math.max(V.y, 0), X1 = Math.min(V.x + im.W * V.k, b.width), Y1 = Math.min(V.y + im.H * V.k, b.height), c = (q, a, z) => Math.max(a, Math.min(z, q));
    const l = c(Math.min(x0, x), X0, X1), r = c(Math.max(x0, x), X0, X1), t = c(Math.min(y0, y), Y0, Y1), d = c(Math.max(y0, y), Y0, Y1); rc = { l, t, w: r - l, h: d - t }; Object.assign(f.style, { left: l + "px", top: t + "px", width: rc.w + "px", height: rc.h + "px" }); };
  const up = (ev) => { v.removeEventListener("pointermove", mv); v.removeEventListener("pointerup", up); v.removeEventListener("pointercancel", up); f?.remove();
    if (ev.type === "pointercancel" || panning) return;
    if (rc && rc.w > 14 && rc.h > 14) { const r = [(rc.l - V.x) / (im.W * V.k), (rc.t - V.y) / (im.H * V.k), rc.w / (im.W * V.k), rc.h / (im.H * V.k)]; pinIt(im, flip(r), { left: b.left + rc.l, top: b.top + rc.t, width: rc.w, height: rc.h }, null, S.view.mir); }
    else if (o) pinIt(im, o._r, o.getBoundingClientRect(), null, S.view.mir); };
  v.addEventListener("pointermove", mv); v.addEventListener("pointerup", up); v.addEventListener("pointercancel", up);
});

/* ---------- 图片墙上的指针：点开、选中、拖出去钉 ---------- */
let swallow = false;
$("#tiles").addEventListener("pointerdown", (e) => {
  const el = e.target.closest(".t"); if (!el || e.button || e.target.closest(".pinb") || e.pointerType === "touch") return;
  const t = el._t, x0 = e.clientX, y0 = e.clientY; let g, over; swallow = false;
  const mv = (q) => {
    if (!g) { if (Math.hypot(q.clientX - x0, q.clientY - y0) < 7) return; if (S.place === "trash") return; const w = 150, h = w * ratio(t.im, t.rect); g = document.createElement("div"); g.id = "ghost"; g.innerHTML = `<span class="crop" style="width:${w}px;height:${h}px">${crop(t.im, t.rect, w, h)}</span>`; document.body.append(g); swallow = true; }
    g.style.left = q.clientX - 75 + "px"; g.style.top = q.clientY - 60 + "px"; const u = document.elementFromPoint(q.clientX, q.clientY); over?.classList.remove("drop"); over = u?.closest("#strip,[data-place^='dir:']"); over?.classList.add("drop");
  };
  const up = (q) => { removeEventListener("pointermove", mv); removeEventListener("pointerup", up); removeEventListener("pointercancel", up); if (!g) return; const from = g.getBoundingClientRect(); g.remove(); over?.classList.remove("drop"); if (q.type === "pointercancel") return;
    const d = $("#desk").getBoundingClientRect(), k = $("#kin").getBoundingClientRect(), out = q.clientX < k.left || q.clientY < k.top;
    if (over?.id === "strip" || (out && q.clientY < d.bottom)) { if (isPx() && !S.got.has(t.im.id)) collect([t.im]); pinIt(isPx() ? img("c" + t.im.id) : t.im, t.rect, from, out ? { x: q.clientX - d.left, y: q.clientY - d.top } : null); }
    else if (over) { const f = over.dataset.place.slice(4), back = snap(), ids = S.sel.has(t.key) ? [...S.sel] : [t.key]; images.forEach((i) => { if (ids.includes(i.id)) { i.folder = f; if (f) i.lib = "工作参考"; } }); render(); toast(f ? `已放进 ${f}` : "已移出文件夹", back); } };
  addEventListener("pointermove", mv); addEventListener("pointerup", up); addEventListener("pointercancel", up);
});
let lastKey;
$("#wall").addEventListener("click", (e) => {
  if (swallow) { swallow = false; return; }
  const el = e.target.closest(".t");
  if (!el) { if (e.target.closest("[data-act]")) return; if (S.sel.size) { S.sel.clear(); render(); } return; }
  const t = el._t;
  if (e.target.closest(".pinb")) return isPx() ? collect([t.im]) : pinIt(t.im, t.rect, el.getBoundingClientRect());
  if (S.posture === "draw" && !e.ctrlKey && !e.shiftKey && !e.metaKey) return openView(t);
  if (S.posture === "draw") S.posture = "sort";
  if (e.shiftKey && lastKey) { const L = list().map((q) => q.key), a = L.indexOf(lastKey), b = L.indexOf(t.key); L.slice(Math.min(a, b), Math.max(a, b) + 1).forEach((k) => S.sel.add(k)); }
  else if (e.ctrlKey || e.metaKey) S.sel.has(t.key) ? S.sel.delete(t.key) : S.sel.add(t.key);
  else { S.sel.clear(); S.sel.add(t.key); }
  lastKey = t.key; render();
});
$("#wall").addEventListener("dblclick", (e) => { const el = e.target.closest(".t"); if (el && S.posture === "sort" && !e.target.closest(".pinb")) openView(el._t); });

/* ---------- 钉图：拖着走，滚轮改大小，双击收起 ---------- */
$("#pins").addEventListener("pointerdown", (e) => { if (e.target.closest("[data-close]")) return; const el = e.target.closest(".pin"); if (!el) return; const m = group().items.find((q) => q.id === el.dataset.pin), x = e.clientX - m.x, y = e.clientY - m.y; $$(".pin.act").forEach((q) => q.classList.remove("act")); el.classList.add("act"); el.parentNode.append(el); el.setPointerCapture(e.pointerId); el.style.transition = "none"; el.onpointermove = (q) => { m.x = q.clientX - x; m.y = q.clientY - y; el.style.left = m.x + "px"; el.style.top = m.y + "px"; }; el.onpointerup = el.onpointercancel = () => { el.onpointermove = null; el.style.transition = ""; }; });
$("#pins").addEventListener("wheel", (e) => { const el = e.target.closest(".pin"); if (!el) return; e.preventDefault(); const m = group().items.find((q) => q.id === el.dataset.pin), w = Math.max(60, Math.min(900, m.w * Math.exp(-e.deltaY * .0012))), b = $("#pins").getBoundingClientRect(), f = w / m.w; m.x = e.clientX - b.left - (e.clientX - b.left - m.x) * f; m.y = e.clientY - b.top - (e.clientY - b.top - m.y) * f; m.w = w; pins(); }, { passive: false });
$("#pins").addEventListener("dblclick", (e) => { const el = e.target.closest(".pin"); if (el) { group().items.find((q) => q.id === el.dataset.pin).open = false; render(); } });

/* ---------- 点击 ---------- */
const chosen = () => S.view ? [S.view.im] : [...S.sel].map((k) => list().find((t) => t.key === k)?.im).filter(Boolean);
const mode = (m) => { document.body.dataset.mode = m; S.tuck = m === "fill"; if (S.view) requestAnimationFrame(() => fit()); render(); };
const ACT = {
  places: () => { S.pop = S.pop === "places" ? null : "places"; }, menu: () => { S.pop = S.pop === "menu" ? null : "menu"; }, groups: () => { S.pop = S.pop === "groups" ? null : "groups"; }, max: () => mode(document.body.dataset.mode === "fill" ? "side" : "fill"), later: () => { S.pop = null; toast("原型里没有做这一页"); }, import: () => $("#own").click(),
  sort: () => { S.posture = S.posture === "sort" ? "draw" : "sort"; if (S.posture === "draw") S.sel.clear(); if (S.view) requestAnimationFrame(() => fit()); }, clear: () => { S.cond = {}; S.q = ""; S.artist = null; const q = $("#q"); if (q) q.value = ""; },
  back: close, prev: () => step(-1), next: () => step(1), fit: () => fit(), one: () => { const v = $("#view"); zoom(3 / V.k, v.clientWidth / 2, v.clientHeight / 2); }, mir: () => { S.view.mir = !S.view.mir; paint(); }, get: () => collect([S.view.im]),
  pinall: () => { const b = $("#view img").getBoundingClientRect(); pinIt(S.view.im, null, b, null, S.view.mir); }, seal, undo: () => { undoFn?.(); $("#toast").classList.add("off"); if (S.view) old(); }, tuck: () => { S.tuck = !S.tuck; },
  newgroup: () => { desk.cur = null; S.pop = null; toast("桌面已空，钉下的第一张会开一组"); }, pinsel: () => chosen().forEach((im) => pinIt(im)), del: () => { const back = snap(), c = chosen(); c.forEach((i) => { i.del = true; }); S.sel.clear(); if (S.view) close(); setTimeout(() => toast(`${c.length} 张已移到回收站`, back)); }, undel: () => { chosen().forEach((i) => { i.del = false; }); S.sel.clear(); },
};
const SELF = new Set(["back", "prev", "next", "seal", "undo", "pinall", "get", "fit", "one"]);
document.addEventListener("click", (e) => {
  const hit = (a) => e.target.closest(`[${a}]`)?.getAttribute(a); let v;
  if (e.target.closest("#proto")) { if ((v = hit("data-tone")) && e.target.closest("#tones")) { document.body.dataset.tone = v; proto(); drawSeal(sealP); } else if ((v = hit("data-mode")) && e.target.closest("#modes")) mode(v); else if (e.target.id === "reset") { init(); $("#pins").innerHTML = ""; $("#view").hidden = true; mode("side"); drawSeal(0); } return; }
  if (!e.target.isConnected) return;
  if (S.pop && !e.target.closest("#pop,[data-act=places],[data-act=menu],[data-act=groups]")) { S.pop = null; pop(); top(); strip(); }
  if (S.typing && !e.target.closest("#find,#drawer")) { S.typing = false; drawer(); }
  if (S.open && !e.target.closest("#drawer,#bar,#toast,#wall") && !e.target.closest("[data-place]")) { S.open = null; bar(); drawer(); }
  if ((v = hit("data-act"))) { ACT[v]?.(); SELF.has(v) || render(); return; }
  if ((v = hit("data-place"))) return go(v);
  if ((v = hit("data-clear"))) { delete S.cond[v]; if (v === "画师") S.artist = null; return render(); }
  if ((v = hit("data-group"))) { S.open = S.open === v ? null : v; S.typing = false; return render(); }
  if ((v = hit("data-tag"))) return toggleTag(v);
  if ((v = hit("data-m"))) { const m = group().items.find((q) => q.id === v); m.open = !m.open || S.tuck; S.tuck = document.body.dataset.mode === "fill" && S.tuck; return render(); }
  if ((v = hit("data-close"))) { group().items.find((q) => q.id === v).open = false; render(); return toast("已收起，在右边那一列点一下就钉回来"); }
  if ((v = hit("data-rm"))) { const back = snap(), g = group(); g.items = g.items.filter((q) => q.id !== v); render(); return toast("已移出这一组", back); }
  if ((v = hit("data-g"))) { desk.cur = v; S.pop = null; $("#pins").innerHTML = ""; if (group().name === "和服练习") done("swap"); render(); if (S.view) old(); return; }
  if ((v = hit("data-untag"))) { const back = snap(); chosen().forEach((i) => { i.tags = i.tags.filter((t) => t !== v); }); render(); return toast(`已去掉 ${v}`, back); }
  if ((v = hit("data-dir"))) { const back = snap(); chosen().forEach((i) => { i.folder = v; i.lib = "工作参考"; }); render(); return toast(`已放进 ${v}`, back); }
  if ((v = hit("data-rate"))) { chosen().forEach((i) => { i.rate = v; i.adult = v === "敏感" || v === "成人"; }); render(); }
});
document.addEventListener("input", (e) => {
  if (e.target.id === "q") { S.q = e.target.value.trim(); S.typing = true; S.open = null; bar(); top(); drawer(); wall(); }
  if (e.target.id === "size") { S.size = +e.target.value; wall(); }
  if (e.target.id === "gname" && e.target.value.trim()) { group().name = e.target.value.trim(); $("#strip .name span").textContent = group().name; }
  if (e.target.id === "note") { chosen()[0].note = e.target.value; }
});
document.addEventListener("keydown", (e) => {
  if (e.isComposing) return; const inField = e.target.matches("input:not([type=range]),textarea"), k = e.key;
  if (k === "Enter" && e.target.id === "gname") { S.pop = null; return render(); }
  if (k === "Enter" && e.target.id === "q") { const t = $("#drawer .tag:not([disabled])"); if (S.typing && t) toggleTag(t.dataset.tag); return; }
  if (k === "Enter" && e.target.id === "addtag" && e.target.value.trim()) { const v = e.target.value.trim(), back = snap(); chosen().forEach((i) => { i.tags.includes(v) || i.tags.push(v); }); render(); toast(`已加上 ${v}`, back); $("#addtag").focus(); return; }
  if (k === "Escape") { if (S.pop) S.pop = null; else if (S.open || S.typing) { S.open = null; S.typing = false; } else if (S.view) return close(); else if (S.sel.size) S.sel.clear(); else if (S.posture === "sort") S.posture = "draw"; if (inField) e.target.blur(); return render(); }
  if ((k === "/" && !inField) || (k.toLowerCase() === "f" && (e.ctrlKey || e.metaKey))) { e.preventDefault(); if (S.view) close(); $("#q").focus(); return $("#q").select(); }
  if (k === "F4") { e.preventDefault(); S.tuck = !S.tuck; return render(); }
  if (inField) return;
  if (k === " " && S.view) { e.preventDefault(); space = true; $("#view").classList.add("pan"); return; }
  if (e.ctrlKey || e.metaKey) { if (k.toLowerCase() === "z" && undoFn) { undoFn(); undoFn = null; $("#toast").classList.add("off"); } return; }
  if (k === "i") { ACT.sort(); return render(); }
  if (S.view) { if (k === "ArrowLeft") step(-1); if (k === "ArrowRight") step(1); if (k === "p" && !isPx()) ACT.pinall(); if (k === "0") fit(); return; }
  const el = e.target.closest?.(".t"); if (!el) return;
  if (k === "Enter" || k === " ") { e.preventDefault(); S.posture === "sort" && k === " " ? el.click() : openView(el._t); }
  if (k === "p") pinIt(el._t.im, el._t.rect, el.getBoundingClientRect());
  if (k === "Delete" && S.sel.size) { ACT.del(); render(); }
  if (k.startsWith("Arrow")) { e.preventDefault(); const a = el.getBoundingClientRect(), dx = { ArrowLeft: -1, ArrowRight: 1 }[k] || 0, dy = { ArrowUp: -1, ArrowDown: 1 }[k] || 0; let best, bd = 1e9; for (const o of nodes.values()) if (o !== el) { const b = o.getBoundingClientRect(), ux = b.left + b.width / 2 - a.left - a.width / 2, uy = b.top + b.height / 2 - a.top - a.height / 2, al = ux * dx + uy * dy, off = Math.abs(ux * dy) + Math.abs(uy * dx); if (al > 8 && al + off * 2.5 < bd) { bd = al + off * 2.5; best = o; } } best?.focus(); }
});
addEventListener("keyup", (e) => { if (e.key === " ") { space = false; $("#view").classList.remove("pan"); } });

/* ---------- 放进自己的图：只在这个页面里打开，不上传 ---------- */
async function own(files) {
  const add = []; for (const f of files) if (f.type.startsWith("image/")) { const src = URL.createObjectURL(f), e = new Image(); e.src = src; try { await e.decode(); } catch { continue; } const k = 300 / e.naturalWidth; add.push({ id: "o" + nid(), src, W: 300, H: e.naturalHeight * k, name: f.name, tags: [], artist: "", lib: "工作参考", folder: "", at: "2026/12/22", note: "", del: false }); }
  if (!add.length) return toast("没有读到图片"); images.unshift(...add); go("all"); toast(`放进了 ${add.length} 张，只在这个页面里`);
}
$("#own").addEventListener("change", (e) => { own([...e.target.files]); e.target.value = ""; });
addEventListener("dragover", (e) => e.preventDefault()); addEventListener("drop", (e) => { e.preventDefault(); own([...e.dataTransfer.files]); });

/* ---------- 窗口宽度 ---------- */
let kw = 0; const width = (w) => { kw = Math.max(380, Math.min(w, innerWidth - 260)); $("#desk").style.setProperty("--kw", kw + "px"); };
$("#edge").addEventListener("pointerdown", (e) => { e.target.setPointerCapture(e.pointerId); e.target.onpointermove = (q) => { width(innerWidth - q.clientX); wall(); if (S.view) fit(); }; e.target.onpointerup = () => { e.target.onpointermove = null; }; });
addEventListener("resize", () => { width(kw); wall(); pins(); if (S.view) fit(); });

$("#wip").src = canvasArt;
$("#tools").innerHTML = ["M5 19l3-1L19 7l-2-2L6 16z", "M5 12c4-7 10-7 14 0-4 7-10 7-14 0", "M6 18L16 8l2 2L10 18zM5 20h14", "M12 4c4 5 6 7 6 10a6 6 0 0 1-12 0c0-3 2-5 6-10", "M5 5h14v14H5z", "M12 5v14M5 12h14"].map((d, i) => `<i class="${i ? "" : "on"}"><svg class="ic" viewBox="0 0 24 24"><path d="${d}"/></svg></i>`).join("");
init(); width(Math.round(innerWidth * .46)); render(); drawSeal(0);
new ResizeObserver(() => wall()).observe($("#wall"));
