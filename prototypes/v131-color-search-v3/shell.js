// 应用外壳：图标轨、侧栏、顶栏、图片墙、详情面板。结构照 main 上的界面，样式来自 vendor/app-styles.css。
(() => {
  const { nameOf, IMAGES, FOLDERS, SMART, TOL, paint } = window.Lib;
  const { st, $, esc, icon, tip, byId, groups, groupName, alone, together, narrowed } = window.App;
  const { dabTag } = window.Wash;

  const railIcon = (body) => `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
  const rail = () => `<nav class="rail" aria-label="主导航"><div class="brand"><svg viewBox="0 0 32 32" width="28" height="28" aria-hidden="true"><path class="brand-mark" fill-rule="evenodd" d="M12 6 H20 A2 2 0 0 1 22 8 V27 L16 22.5 L10 27 V8 A2 2 0 0 1 12 6 Z M14.8 15.75 A3 3 0 1 1 17.2 15.75 L18 19.5 H14 Z"/></svg></div>
    <div class="rail-nav"><div class="rail-items"><span class="rail-indicator" style="transform:translateY(12px);height:24px"></span>
    <button class="rail-btn is-active" ${tip("图片与文件夹")}>${railIcon('<path d="M6 8H4a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-2"/><rect x="8" y="2" width="14" height="14" rx="2"/><path d="m22 11-1.296-1.296a2.4 2.4 0 0 0-3.408 0L11 16"/><circle cx="13" cy="7" r="1" fill="currentColor"/>')}</button>
    <button class="rail-btn" ${tip("参考组")}>${icon("LayoutDashboard", 20)}</button>
    <button class="rail-btn" ${tip("截图")}>${railIcon('<path d="M2 6.5V4a2 2 0 0 1 2-2h2.5M17.5 2H20a2 2 0 0 1 2 2v2.5M22 17.5V20a2 2 0 0 1-2 2h-2.5M6.5 22H4a2 2 0 0 1-2-2v-2.5"/><path d="m8.15 15.85 3.3-3.3 2.2 2.2 1.65-1.65 1.65 1.65"/><circle cx="14.75" cy="9.25" r="1.32" fill="currentColor" stroke="none"/>')}</button>
    <button class="rail-btn" ${tip("订阅")}>${railIcon('<path d="M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z"/><polyline points="22 12 16 12 14 15 10 15 8 12 2 12"/>')}</button></div></div>
    <div class="rail-drag"></div><div class="rail-foot"><button class="rail-btn seal-book is-sealed" ${tip("安全模式：开启")}><svg width="24" height="24" viewBox="0 0 24 24" aria-hidden="true"><path fill-rule="evenodd" fill="var(--ink)" d="M4 6 A4 4 0 0 1 8 2 H18.5 A1.5 1.5 0 0 1 20 3.5 V15.5 A1 1 0 0 1 19 16.5 H19 V19 H19 A1 1 0 0 1 19 21 H5.5 A1.5 1.5 0 0 1 4 19.5 Z M7 17 H16 A1 1 0 0 1 17 18 A1 1 0 0 1 16 19 H7 A1 1 0 0 1 7 17 Z"/><path d="M8 11 A4 4 0 1 0 16 11 A4 4 0 1 0 8 11 Z M10.5 9.6 V7 A1.5 1.5 0 0 1 13.5 7 V8.8" fill="var(--rail)" stroke="var(--rail)" stroke-width="3"/><path d="M10.5 9.6 V7 A1.5 1.5 0 0 1 13.5 7 V8.8" fill="none" stroke="var(--seal-acc)"/><path d="M9 11 A3 3 0 1 0 15 11 A3 3 0 1 0 9 11 Z M11.7 11.34 A0.8 0.8 0 1 1 12.3 11.34 L12.5 13.1 H11.5 Z" fill-rule="evenodd" fill="var(--seal-acc)"/></svg></button><button class="rail-btn" ${tip("设置")}>${icon("Settings", 20)}</button></div></nav>`;

  const side = () => {
    const row = (scope, name, n, ic) => `<div class="k-fluid-row"><button class="sidebar-item k-row" data-act="scope" data-v="${scope}" ${st.scope === scope ? 'aria-current="page"' : ""}><span class="k-row-icon">${icon(ic, 16)}</span><span class="k-name sidebar-label k-label">${name}</span><span class="sidebar-count k-label">${n}</span></button></div>`;
    const inFolder = (f) => IMAGES.filter((i) => i.folder === f).length;
    return `<aside class="side-sheet" aria-label="文件夹"><header class="pane-head"><div class="pane-library-title"><h2 class="k-title">图库</h2><button class="k-icon-btn lib-add" ${tip("打开、新建或管理图库")}>${icon("Plus")}</button></div><button class="k-icon-btn" data-act="side" ${tip("收起侧栏")}>${icon("PanelLeftClose")}</button></header>
      <div class="pane-body"><nav class="workspace-scope side-bands"><div class="side-top">${row("all", "全部图片", IMAGES.length, "Images")}</div>
      <div class="side-list"><section class="lib-group"><div class="workspace-provider-root lib-head"><button class="workspace-expand" ${tip("收起工作参考")}>${icon("ChevronDown", 14)}</button><button class="sidebar-item lib-head-name"><span class="k-name sidebar-label k-label">工作参考</span><span class="sidebar-count k-label">${IMAGES.length}</span></button></div>
      <div class="lib-fold"><nav class="sidebar">${row("smart", SMART.name, IMAGES.filter((i) => i.tags.includes(SMART.tag)).length, "FolderSearch")}${FOLDERS.map((f) => row(f, f, inFolder(f), "Folder")).join("")}</nav></div></section></div>
      <div class="side-foot"><button class="sidebar-item k-row"><span class="k-row-icon">${icon("Trash", 16)}</span><span class="sidebar-label k-label">回收站</span><span class="sidebar-count k-label">2</span></button></div></nav></div></aside>`;
  };

  // ---------------------------------------------------------------- 顶栏
  const lead = () => {
    if (st.scope === "all") return "";
    if (st.scope === "smart")
      return `<button class="search-lead" aria-label="${SMART.name} ${SMART.scope}"><span class="search-lead-icon">${icon("FolderSearch", 14)}</span><span class="search-lead-text"><span class="search-lead-name"><span class="k-name">${SMART.name}</span></span></span><span class="search-lead-chevron-box">${icon("ChevronDown", 12, 2)}</span></button>`;
    return `<span class="search-lead is-place"><span class="search-lead-icon">${icon("Folder", 14)}</span><span class="k-name">${st.scope}</span></span>`;
  };
  const tagChips = () => st.tags.map((t) => `<li class="k-token is-condition is-topbar is-28"><span class="k-token-name">${esc(t)}</span><button class="k-token-action is-20" data-act="tag" data-v="${esc(t)}" ${tip(`去掉${t}`)}>${icon("X", 12)}</button></li>`).join("");
  /** 选色区开着时，颜色都在下面摆着，顶栏只留一枚角标：几笔颜料叠在一起，写着几种。收起以后才写全。 */
  const colorBadge = () => `<li class="color-sum"><button data-act="panel" aria-label="在找 ${st.colors.length} 种颜色，收起选色" title="${esc(groups().map(groupName).join("，"))}"><span class="sum-dabs">${st.colors.map((c) => dabTag(c.hex, 13, 13, "", 'data-r="6.5" data-rough="0.6"')).join("")}</span><span>${st.colors.length} 种颜色</span></button></li>`;
  const colorChips = () => groups().map((g) => `<li class="k-token is-condition is-topbar is-28 color-chip"><button class="chip-main" data-act="chip" data-i="${st.colors.indexOf(g[0])}" aria-label="颜色：${groupName(g)}"><span class="chip-dabs">${g.map((c) => dabTag(c.hex, 18, 13)).join("")}</span><span>${groupName(g)}</span></button><button class="k-token-action is-20" data-act="group-x" data-i="${st.colors.indexOf(g[0])}" ${tip(`去掉${groupName(g)}`)}>${icon("X", 12)}</button></li>`).join("");
  const chips = () => tagChips() + (!st.colors.length ? "" : st.panel ? colorBadge() : colorChips());
  const winButtons = () => `<div class="k-win-ctrls"><span class="k-win-div"></span><button class="k-win-btn" ${tip("最小化")}>${icon("Minus", 12)}</button><button class="k-win-btn" ${tip("最大化")}>${icon("Square", 10)}</button><button class="k-win-btn is-close" ${tip("关闭")}>${icon("X", 12)}</button></div>`;
  const tools = () => `<div class="topbar-tools"><button class="k-import" ${tip("导入")}>${icon("Download", 18)}${icon("ChevronDown", 12)}</button>${st.insp ? "" : `<button class="k-icon-btn" data-act="insp" ${tip("展开详情")}>${icon("PanelRight")}</button>${winButtons()}`}</div>`;
  const colorButton = () => `<button class="k-groups-btn color-btn" data-act="panel" ${st.panel ? "data-popup-open" : ""} aria-expanded="${st.panel}" ${tip("按颜色找")}>${icon("Palette", 17)}</button>`;
  const topbar = (count) => {
    const some = st.tags.length + st.colors.length;
    if (st.fold) return `${st.side ? "" : ""}${lead()}<button class="fold-find" aria-label="查找，${some} 个条件">${icon("Search")}${st.tags.length ? `<b>${st.tags.length}</b>` : ""}</button><button class="fold-find is-color" data-act="panel" ${st.panel ? "data-on" : ""} aria-expanded="${st.panel}" ${tip("按颜色找")}>${icon("Palette", 17)}</button><span class="topbar-gap"></span>${tools()}`;
    return `<div class="search">${lead()}<span class="search-icon">${icon("Search")}</span><ul class="search-chips" aria-label="查找条件">${chips()}</ul>
      <div class="search-field"><input aria-label="查找参考图" placeholder="${some ? "" : "查找标签或文字"}" data-role="input"></div>
      <div class="search-extras">${some ? `<button class="k-icon-btn search-clear" data-act="clear" ${tip("清除查找条件")}>${icon("X", 14)}</button><span class="result-count">${count} 张</span>` : ""}${colorButton()}<button class="k-groups-btn" ${tip("标签分组")}>${icon("Tag", 17)}</button></div>
      <button class="k-exact" ${tip("精确查找")}><svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" aria-hidden="true"><path d="M2.5 6.4c1.8-1.9 3.6-1.9 5.5-.4s3.700 1.500 5.500-.4M2.500 10.800c1.800-1.900 3.600-1.900 5.500-.4s3.700 1.500 5.500-.4"/></svg></button></div>${tools()}`;
  };

  // ---------------------------------------------------------------- 图片墙
  const GAP = 8;
  const card = (it, x, y, w, h, stack) => {
    const box = `left:${x.toFixed(1)}px;top:${y.toFixed(1)}px;width:${w.toFixed(1)}px;height:${h.toFixed(1)}px`;
    const on = st.sel === it.id;
    return `<div class="card ${stack ? "is-stack" : ""}" data-id="${it.id}" role="option" tabindex="0" aria-selected="${on}" aria-label="${esc(it.author)}，${esc(it.line)}" style="${box}"><img src="art/${it.id}.webp" alt="" draggable="false"></div><div class="k-marks" style="${box}">${stack ? `<div class="k-media-corner is-topStart"><span class="k-mark">${icon("GalleryVerticalEnd", 12, 2)}<span class="k-mark-text">${stack}</span></span></div>` : ""}${on ? `<div class="k-media-corner is-topEnd"><button class="k-mark is-check card-check" aria-checked="true" role="checkbox" tabindex="-1" aria-label="选择">${icon("Check", 12, 2)}</button></div>` : ""}</div>`;
  };
  /** 图集收成一摞，写着这次找到了其中几张；张数照图片算，不照格子算。 */
  function wall(list, W) {
    if (!list.length) {
      const wide = st.tol === 2;
      return `<div class="none"><span class="none-pips">${st.colors.map((c) => dabTag(c.hex, 34, 20)).join("")}</span><b>${st.colors.length > 1 ? "没有同时带这些颜色的图" : "没有这种颜色的图"}</b><div>${wide ? "" : '<button class="k-btn" data-act="tol" data-v="2">放宽到同色系</button>'}<button class="k-btn" data-act="colors-clear">清空颜色</button></div></div>`;
    }
    const n = Math.max(2, Math.round(W / 236));
    const w = (W - GAP * (n - 1)) / n;
    const cols = Array(n).fill(0);
    const seen = new Set();
    const html = list.flatMap((it) => {
      if (it.set && seen.has(it.set)) return [];
      if (it.set) seen.add(it.set);
      const many = it.set ? list.filter((o) => o.set === it.set).length : 0;
      const c = cols.indexOf(Math.min(...cols));
      const h = (w * it.h) / it.w;
      const out = card(it, c * (w + GAP), cols[c], w, h, many > 1 ? many : 0);
      cols[c] += h + GAP;
      return [out];
    });
    return `<div class="lay" style="height:${Math.max(0, ...cols) - GAP}px">${html.join("")}</div>`;
  }

  // ---------------------------------------------------------------- 详情面板
  const RATIOS = [[1, 1], [5, 4], [4, 3], [3, 2], [16, 9], [2, 1], [3, 1]];
  const ratio = (w, h) => {
    const r = Math.log(Math.max(w, h) / Math.min(w, h));
    const off = ([a, b]) => Math.abs(Math.log(a / b) - r);
    const [a, b] = RATIOS.reduce((m, o) => (off(o) < off(m) ? o : m));
    return w >= h ? `${a}:${b}` : `${b}:${a}`;
  };
  const colorsOf = (it) => window.Stroke.arrange(it.palette.map(([hex, share]) => ({ hex, share })));
  const finding = (hex) => st.colors.find((c) => c.hex === hex);
  /** 色卡：点颜料照旧复制，在原处告诉你。色号只在指着或刚复制时出现。 */
  function look(it) {
    const colors = colorsOf(it);
    const c = colors[st.look];
    const long = Math.max(it.w, it.h);
    const hex = c?.hex.toUpperCase();
    const done = st.copied && (!c || st.copied === hex);
    const amount = c ? `<span class="insp-amount">${st.values ? `明度 ${Math.round(window.Stroke.lightness(c.hex))}` : `${Math.round(c.share * 100)}%`}</span>` : "";
    const all = st.copied?.includes(" ");
    const seek = !done && colors[st.dot] ? dotTip(colors[st.dot].hex) : "";
    const reading = seek ? seek : done ? `<span class="insp-copied">${icon("Check", 12, 2)}<span>已复制</span></span>${all ? "" : `<b>${st.copied}</b>`}` : c ? `${amount}<b>${hex}</b>` : "";
    return `<div class="insp-look"><div class="insp-size"><span class="insp-frame" style="width:${(it.w / long) * 12}px;height:${(it.h / long) * 12}px"></span><span class="insp-dims">${it.w} × ${it.h}</span><span class="insp-ratio">${ratio(it.w, it.h)}</span><span class="insp-reading ${seek ? "dot-tip" : ""}" ${reading ? "data-reading" : ""} role="status">${reading}</span><button class="k-icon-btn is-sm insp-values" data-act="values" aria-pressed="${st.values}" ${tip("看明度")}>${icon("Contrast", 16)}</button><button class="k-icon-btn is-sm" data-act="copy-all" ${tip("复制整组配色")}>${icon("Copy", 16)}</button></div>
      <div class="card-look" data-role="look" ${c ? "data-looking" : ""} ${st.values ? "data-values" : ""}><div class="insp-stroke" role="group" aria-label="这张图的颜色" ${st.values ? "data-values" : ""}><canvas data-on></canvas><div class="stroke-hits"></div></div>${st.values ? `<div class="insp-ruler is-shown" aria-hidden="true">${colors.map((o, i) => `<i ${i === st.look ? "data-on" : ""} style="left:${window.Stroke.lightness(o.hex)}%;--own:${o.hex};--dot:${Math.round(7 + 8 * Math.sqrt(o.share))}px"></i>`).join("")}</div>` : ""}<div class="find-row"></div></div></div>`;
  }
  /** 找同色的预告，写在尺寸行里平时写占比和色号的地方，不另弹浮层：库里几张；已经有条件时，再说点了以后剩几张。 */
  const dotTip = (hex) => {
    const on = finding(hex);
    const n = alone(hex, IMAGES).length;
    const more = on ? "再点取消" : st.colors.length ? `点了剩 ${together(hex).length} 张` : narrowed() ? `这里有 ${together(hex).length} 张` : "";
    return `<span>${n ? `库里有 ${n} 张` : "库里没有"}</span>${more ? `<b>${more}</b>` : ""}`;
  };
  /** 色卡要量宽度才排得出分界，画完再补上按钮。 */
  function lookPaint() {
    const it = byId(st.sel);
    const box = $(".insp-stroke");
    if (!it || !box || !box.clientWidth) return;
    const colors = colorsOf(it);
    const W = box.clientWidth;
    const S = window.Stroke;
    paint($("canvas", box), { id: it.id, colors, width: W, focus: st.values ? -1 : st.look >= 0 ? st.look : st.dot, values: st.values });
    const hits = S.hitsOf(S.strokeStyle(it.id).medium, colors, W);
    $(".stroke-hits", box).innerHTML = colors.map((c, i) => `<button type="button" data-act="copy" data-hex="${c.hex}" data-i="${i}" ${st.look === i ? "data-look" : ""} aria-label="复制 ${c.hex.toUpperCase()}" style="left:${hits[i]}px;width:${hits[i + 1] - hits[i]}px"></button>`).join("");
    // 每段颜料下面一格索引：一道细线对着自己那一段，线下写库里有几张同色图。第一段最长，把“找”和“张”写全，后面几格只写数
    $(".find-row").innerHTML = colors.map((c, i) => {
      const on = finding(c.hex);
      const n = alone(c.hex, IMAGES).length;
      const [x, w] = [hits[i], hits[i + 1] - hits[i]];
      const say = i ? `${n}` : w >= 92 ? `同色 ${n} 张` : w >= 56 ? `${n} 张` : `${n}`;
      const tight = w < 44; // 最短的几段：勾小一号，字仍对着自己那一段
      const mark = on ? icon("Check", tight ? 10 : 12, 2.4) : i ? "" : icon("Search", 12, 2);
      return `<button data-act="find" data-hex="${c.hex}" data-i="${i}" aria-pressed="${!!on}" ${st.dot === i ? "data-hot" : ""} ${n ? "" : "data-none"} ${tight ? "data-tight" : ""} aria-label="找${nameOf(c.hex)}的图，库里有 ${n} 张" style="left:${x.toFixed(1)}px;width:${w.toFixed(1)}px"><span>${mark}${say}</span></button>`;
    }).join("");
  }
  const inspBody = () => {
    const it = byId(st.sel);
    return `<div class="selection is-specimen"><div class="insp-single"><header class="insp-name"><div><h3 class="insp-author">${esc(it.author)}</h3><p class="insp-line">${esc(it.line)}</p></div><div class="insp-acts"><button class="k-icon-btn" ${tip("钉住")}>${icon("Pin", 16)}</button><button class="k-icon-btn" ${tip("加入参考组")}>${icon("LayoutDashboard", 16)}</button></div></header>
      ${look(it)}
      <section class="insp-tagsec"><h4 class="k-section-label">标签</h4><ul>${it.tags.map((t) => `<li><button data-act="tag" data-v="${t}">${t}</button></li>`).join("")}</ul></section>
      <dl class="insp-facts is-tray"><dt>来源</dt><dd>pixiv 作品</dd><dt>位置</dt><dd>${it.folder}</dd><dt>分级</dt><dd class="insp-rating">全年龄 <span class="insp-auto">${icon("Sparkles", 12)}自动</span><time>2026-12-20</time></dd></dl>
      <div class="note-box"><h4 class="k-section-label note-label">备注</h4><div class="note">写点什么，例如看哪里</div></div></div></div>`;
  };
  const inspector = () => `<aside class="inspector" aria-label="详情"><header class="insp-head"><button class="k-icon-btn" data-act="insp" ${tip("收起详情")}>${icon("PanelRightClose")}</button><span class="insp-title">详情</span>${winButtons()}</header><div class="insp-body">${inspBody()}</div></aside>`;

  Object.assign(window.App, { rail, side, topbar, winButtons, wall, look, lookPaint, inspBody, inspector, colorsOf, TOL });
})();
