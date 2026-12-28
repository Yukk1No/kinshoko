// 两套方案共用的外壳：图标轨、侧栏、顶栏、详情面板、查看器、放大镜。
window.Ui = (() => {
  const ic = (name, size = 16, sw = 1.75) =>
    `<svg class="ic" viewBox="0 0 24 24" width="${size}" height="${size}" aria-hidden="true" style="--sw:${sw}">${ICONS[name].replaceAll('stroke-width="1.75"', 'stroke-width="var(--sw)"')}</svg>`;
  const btn = (act, icon, label, { cls = "", key = "", text = "" } = {}) =>
    `<button class="${text ? "btn" : "icon-btn"} ${cls}" data-act="${act}" aria-label="${label}" data-tip="${label}${key ? `  ${key}` : ""}">${icon ? ic(icon, text ? 16 : 18) : ""}${text ? `<span>${text}</span>` : ""}</button>`;
  const seg = (act, now, list) =>
    `<div class="seg" role="radiogroup">${list.map(([v, t]) => `<button role="radio" aria-checked="${v === now}" data-act="${act}" data-v="${v}">${t}</button>`).join("")}</div>`;
  const count = (kinds) => Lib.items.filter((a) => kinds.includes(a.kind)).length;

  const rail = () => `<svg class="brand" viewBox="0 0 32 32" width="26" height="26" aria-label="Kinshoko"><path fill="currentColor" fill-rule="evenodd" d="M12 6 H20 A2 2 0 0 1 22 8 V27 L16 22.5 L10 27 V8 A2 2 0 0 1 12 6 Z M14.8 15.75 A3 3 0 1 1 17.2 15.75 L18 19.5 H14 Z"/></svg>
    <button class="rail-btn is-on" aria-label="图片">${ic("Images", 20)}</button><button class="rail-btn" aria-label="参考组">${ic("LayoutDashboard", 20)}</button><button class="rail-btn" aria-label="订阅">${ic("Inbox", 20)}</button><button class="rail-btn" aria-label="截图">${ic("Scan", 20)}</button><span class="grow"></span><button class="rail-btn" aria-label="设置">${ic("Settings", 20)}</button>`;
  const side = (S) => {
    const row = (icon, name, n, cls = "") => `<div class="row ${cls}">${icon ? ic(icon, 16) : ""}<span class="grow">${name}</span><span class="num">${n}</span></div>`;
    const at = S.view === "drag" ? "人物" : "";
    return `<div class="side-head"><b>图库</b><span class="grow"></span>${btn("", "PanelLeftClose", "收起侧栏", { key: "Ctrl B" })}</div>
    ${row("Images", "全部图片", 42, at ? "" : "is-on")}${row("Inbox", "未归类", 0)}
    <div class="lib">角色参考<span class="num">${count(["girl", "eye", "cloth"])}</span></div><div class="tray">${row("Folder", "人物", count(["girl"]), at ? "is-on" : "")}${row("Folder", "眼睛", count(["eye"]))}${row("Folder", "裙褶", count(["cloth"]))}</div>
    <div class="lib">光影练习<span class="num">${count(["sky", "sea", "city", "forest", "snow", "flower", "fish"])}</span></div><div class="tray">${row("Folder", "天空与海", count(["sky", "sea"]))}${row("Folder", "夜街", count(["city"]))}${row("Folder", "林与雪", count(["forest", "snow"]))}${row("Folder", "花与鱼", count(["flower", "fish"]))}</div>
    <span class="grow"></span><div class="side-foot">${row("Trash", "回收站", 2)}</div>`;
  };
  const win = () => `<span class="win-btns"><i></i>${["Minus", "Square", "XSmall"].map((n) => `<button aria-label="${{ Minus: "最小化", Square: "最大化", XSmall: "关闭" }[n]}">${ic(n, 14)}</button>`).join("")}</span>`;

  const sizeRow = (a, right) => `<div class="insp-size"><i class="frame" style="aspect-ratio:${a.w}/${a.h};${a.ratio > 1 ? "width:12px" : "height:12px"}"></i>${a.w} × ${a.h}<span class="grow"></span>${right}</div>`;
  const NAMES = { girl: ["汐见凪", "原创"], eye: ["汐见凪", "眼睛练习"], cloth: ["汐见凪", "裙褶练习"] };
  const TAGS = { girl: ["单人", "看向观众", "长发", "蓝瞳", "水手服", "发饰"], eye: ["眼睛", "特写", "睫毛"], cloth: ["裙子", "褶皱", "蝴蝶结"] };
  const inspector = (S, a) => {
    const [who, what] = NAMES[a.kind] ?? ["远山绿", "原创"];
    const card = S.v === 3 ? pansCard(S, a) : foldCard(S, a);
    return `<div class="insp-head">${ic("PanelRight", 18)}<span>详情</span><span class="grow"></span>${win()}</div>
    <div class="insp-body"><div class="insp-name"><div><b>${who}</b><small>${what}　${a.title}</small></div><span class="grow"></span>${btn("", "LayoutDashboard", "加入参考组")}</div>
    ${card}
    <div class="insp-sec"><h4>标签</h4><div class="tags">${(TAGS[a.kind] ?? ["风景", "天空", "光"]).map((t, i) => `<span class="tag ${i > 3 ? "is-mid" : ""}">${t}</span>`).join("")}</div><div class="tag-add">${ic("Plus", 16)}添加标签</div></div>
    <dl class="facts"><dt>来源</dt><dd>pixiv 作品 ›<span class="grow"></span>${ic("Heart", 14)}</dd><dt>位置</dt><dd>角色参考 / 人物</dd><dt>分级</dt><dd>全年龄<span class="grow"></span><span class="num">12月21日</span></dd></dl>
    <div class="note">高光偏冷，下半圈虹膜的浅蓝可以直接用。</div>
    <div class="insp-file">${ic("ChevronRight", 12, 2)}文件与详情<span class="num">${a.title}.png</span></div></div>`;
  };
  // 方案 3：颜料与色号分成两样东西。点颜料拿去找，点色号复制
  const pansCard = (S, a) => `<div class="look3">${sizeRow(a, btn("copy-all", "Copy", "复制整组配色"))}
    <div class="pans">${a.colors.map((c, i) => `<div class="pan ${S.hot === i ? "is-hot" : ""}"><button class="paint" data-act="dip" data-hex="${c.hex}" data-peek="${c.hex}" data-tip="找同色 ${Lib.sameColor(c.hex).length} 张"><canvas data-dab="${c.hex}" data-seed="${i}"></canvas></button><button class="hex ${S.copied === c.hex ? "is-done" : ""}" data-act="copy" data-hex="${c.hex}" data-tip="复制 ${c.hex}">${S.copied === c.hex ? "已复制" : c.hex.slice(1)}</button></div>`).join("")}</div></div>`;
  // 方案 4：笔触照旧是复制；每段颜色下面的张数是另一个按钮，点了就铺开
  const foldCard = (S, a) => {
    const w = 280;
    const at = Paint.seams(a.colors, w);
    const hot = S.hot ?? -1;
    const c = a.colors[hot];
    const read = S.copied ? `<span class="done">${ic("Check", 12, 2)}已复制</span><span class="mono">${S.copied}</span>` : c ? `<span>${Math.round(c.share * 100)}%</span><span class="mono">${c.hex}</span>` : btn("copy-all", "Copy", "复制整组配色");
    return `<div class="look4">${sizeRow(a, read)}<div class="stroke" style="width:${w}px"><canvas data-stroke="${a.id}" data-focus="${hot}"></canvas>${a.colors.map((k, i) => `<button class="bit" style="left:${at[i]}px;width:${at[i + 1] - at[i]}px" data-act="copy" data-hex="${k.hex}" data-peek="${k.hex}" data-hot="${i}" aria-label="复制 ${k.hex}"></button>`).join("")}</div>
    <div class="same" style="width:${w}px">${a.colors.map((k, i) => `<button class="${i === hot ? "is-hot" : ""}" style="left:${at[i]}px;width:${at[i + 1] - at[i]}px" data-act="dip" data-hex="${k.hex}" data-peek="${k.hex}" data-hot="${i}" data-tip="找同色 ${Lib.sameColor(k.hex).length} 张"><i style="background:${k.hex}"></i>${Lib.sameColor(k.hex).length}</button>`).join("")}</div></div>`;
  };

  /** 放大镜：圈里是放大的真像素，圈边上半是指着的颜色，下半是上一次取的。 */
  const loupe = (canvas, board, x, y, hex, last) => {
    const [D, k] = [148, 2];
    Object.assign(canvas, { width: D * k, height: D * k });
    const c = canvas.getContext("2d");
    c.scale(k, k);
    const m = D / 2;
    c.save();
    c.beginPath();
    c.arc(m, m, m - 13, 0, 7);
    c.clip();
    c.imageSmoothingEnabled = false;
    const n = 15;
    const cell = (D - 26) / n;
    c.drawImage(board, Math.round(x) - 7, Math.round(y) - 7, n, n, 13, 13, D - 26, D - 26);
    c.strokeStyle = "rgba(255,255,255,.13)";
    c.lineWidth = 0.5;
    for (let i = 1; i < n; i++) { c.beginPath(); c.moveTo(13 + i * cell, 13); c.lineTo(13 + i * cell, D - 13); c.moveTo(13, 13 + i * cell); c.lineTo(D - 13, 13 + i * cell); c.stroke(); }
    c.restore();
    const ring = (from, to, color) => { c.beginPath(); c.arc(m, m, m - 8, from, to); c.lineWidth = 10; c.strokeStyle = color; c.stroke(); };
    ring(Math.PI, Math.PI * 2, hex);
    ring(0, Math.PI, last ?? hex);
    for (const [r, s, w] of [[m - 2.4, "rgba(255,255,255,.95)", 2], [m - 13.4, "rgba(255,255,255,.95)", 1.4], [m - 1, "rgba(20,16,32,.45)", 1]]) { c.beginPath(); c.arc(m, m, r, 0, 7); c.lineWidth = w; c.strokeStyle = s; c.stroke(); }
    c.strokeStyle = "rgba(20,16,32,.8)";
    c.lineWidth = 2.6;
    c.strokeRect(m - cell / 2 - 0.6, m - cell / 2 - 0.6, cell + 1.2, cell + 1.2);
    c.strokeStyle = "#fff";
    c.lineWidth = 1.3;
    c.strokeRect(m - cell / 2 - 0.6, m - cell / 2 - 0.6, cell + 1.2, cell + 1.2);
  };
  return { ic, btn, seg, rail, side, win, inspector, loupe };
})();
