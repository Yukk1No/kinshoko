// 方案 3 调色碟：工具拿在手里。瓷碟在墙下沿，样图夹在画板边。
window.Scheme3 = (() => {
  const { ic, btn, seg, win } = Ui;
  // 颜料格：这个图库里最常见的十二种颜色，从图里算出来，不是固定色表
  const PANS = (() => {
    const out = [];
    const all = Lib.items.flatMap((a) => a.labs.filter((c) => c.share > 0.05)).sort((a, b) => b.share * (Color.chroma(b.lab) + 0.03) - a.share * (Color.chroma(a.lab) + 0.03));
    for (const c of all) if (out.length < 14 && out.every((o) => Color.far(o.lab, c.lab) > 0.13)) out.push(c);
    const hue = (c) => (Color.chroma(c.lab) < 0.035 ? 9 - c.lab[0] : (Math.atan2(c.lab[2], c.lab[1]) / 6.2832 + 1.06) % 1);
    return out.sort((a, b) => hue(a) - hue(b)).map((c) => c.hex);
  })();

  const dots = (g) => `<span class="dots">${g.map((d) => `<i style="background:${d.hex}"></i>`).join("")}</span>`;
  const top = (S, F) => {
    const color = S.view === "color" && S.drops.length ? `<span class="chip">${dots(S.drops)}颜色<button data-act="rinse" aria-label="去掉颜色条件">${ic("XSmall", 14)}</button></span>` : "";
    const like = S.view === "image" || S.view === "wait" ? `<span class="chip"><img src="${S.sample.src}" alt="">像这张图<button data-act="unclip" aria-label="去掉像这张图">${ic("XSmall", 14)}</button></span>` : "";
    const n = like ? Lib.items.length : F.list.length;
    return `<div class="search">${ic("Search", 16)}${like}${color}<span class="ph grow">${like || color ? "" : "查找标签或文字"}</span><span class="num">${n} 张</span></div>${btn("", "Download", "导入")}${btn("", "PanelRight", "详情面板")}${win()}`;
  };

  const readout = (S, F) => {
    const pools = Paint.pools(S.drops);
    const sel = S.drops[S.sel];
    if (!S.drops.length) return `<div class="say"><b>还没有颜色</b><p>点左边的颜料，或到图上取色</p></div>`;
    return `<div class="say"><b>${F.list.length} 张</b><p>${pools.map((g, i) => `<span class="term">${i ? "或 " : ""}${dots(g)}${g.length > 1 ? "同时有" : ""}</span>`).join("")}</p>${sel ? `<small>${Lib.reach(sel.tol)}</small>` : ""}</div>`;
  };
  const dish = (S, F, narrow) => `<section class="dish ${narrow ? "is-small" : ""}" aria-label="调色碟">
    ${narrow ? "" : `<div class="half-pans">${PANS.map((h) => `<button style="--c:${h}" data-act="add" data-hex="${h}" data-peek="${h}" data-tip="${h}" aria-label="放进 ${h}"></button>`).join("")}</div>`}
    <div class="basin" data-basin><canvas data-dish></canvas>${S.drops.map((d, i) => { const r = Paint.radius(d.tol); return `<div class="drop ${i === S.sel ? "is-sel" : ""}" tabindex="0" role="slider" aria-label="${d.hex} ${Lib.reach(d.tol)}" aria-valuetext="${Lib.reach(d.tol)}" data-drop="${i}" style="left:${d.x}px;top:${d.y}px;--r:${r}px"><b data-rim="${i}"></b><button data-act="drop-off" data-i="${i}" aria-label="拿掉 ${d.hex}">${ic("XSmall", 12)}</button></div>`; }).join("")}</div>
    <div class="dish-side">${readout(S, F)}<div class="dish-acts">${btn("pick-on", "Pipette", "到图上取色", { key: "I", cls: S.picking ? "is-on" : "" })}${btn("rinse", "Undo2", "清空")}</div></div></section>`;

  /** 夹子与样图。拖着文件时它是空夹板，等着接。 */
  const CLIP = `<svg class="clipper" viewBox="0 0 92 44" width="92" height="44" aria-hidden="true"><defs><linearGradient id="cl" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="var(--clip-a)"/><stop offset=".45" stop-color="var(--clip-b)"/><stop offset="1" stop-color="var(--clip-c)"/></linearGradient></defs><path d="M30 16 C30 2 62 2 62 16" fill="none" stroke="var(--clip-c)" stroke-width="4"/><path d="M8 40 L14 17 Q15 14 19 14 H73 Q77 14 78 17 L84 40 Q84 43 80 43 H12 Q8 43 8 40Z" fill="url(#cl)" stroke="var(--clip-line)" stroke-width=".7"/><path d="M15 19 H77" stroke="rgba(255,255,255,.5)" stroke-width="1"/></svg>`;
  const frame = (part) => (part ? `<i class="part" style="left:${part.x * 100}%;top:${part.y * 100}%;width:${part.w * 100}%;height:${part.h * 100}%"></i>` : "");
  const clip = (S, narrow) => {
    const s = S.sample;
    if (S.view === "drag") {
      const on = S.over === "find";
      return `<div class="clip-inner is-empty ${on ? "is-over" : ""}" data-zone="find">${CLIP}<div class="mat"><div class="mat-hole">${ic("ScanSearch", 28, 1.5)}</div></div><div class="zone-say"><b>找相像的图</b><small>只拿来比，不收进图库</small></div></div>`;
    }
    const wait = S.view === "wait";
    return `<div class="clip-inner">${CLIP}<div class="mat ${wait ? "is-wait" : ""}"><div class="photo" style="aspect-ratio:${s.w}/${s.h}"><img src="${s.src}" alt="${s.title}">${wait ? `<img class="dry" src="${s.src}" alt="">` : ""}${frame(S.part)}</div></div>
    ${wait ? `<div class="waiting"><b>正在读取${S.part ? "这一块" : "这张图"}</b><small>约 3 秒，图库照常能用</small><div class="line"><i></i></div>${btn("cancel", "", "取消", { text: "取消", key: "Esc" })}</div>`
      : `<div class="clip-tools">${S.part ? `<div class="bit-view" style="${cropStyle(s, S.part, narrow ? 64 : 88)}"></div>` : ""}<div class="grow">${seg("part", S.part ? "part" : "all", [["all", "整张"], ["part", "局部"]])}</div></div>
      <label class="strict"><span>更严</span><input type="range" min="0" max="100" value="${Math.round((1 - S.cut) * 100)}" data-act-input="cut" aria-label="多像才留在上面"><span>更宽</span></label>${btn("unclip", "", "取下", { text: "取下样图", cls: "is-quiet" })}`}</div>`;
  };
  const cropStyle = (a, p, h) => {
    const w = (h * p.w * a.w) / (p.h * a.h);
    return `width:${w}px;height:${h}px;background-image:url(${a.src});background-size:${w / p.w}px ${h / p.h}px;background-position:${-p.x * (w / p.w)}px ${-p.y * (h / p.h)}px`;
  };

  /** 贴在墙上的东西：毛边纸、让出来的一格。 */
  const deco = (S, F, box) => {
    if (S.view === "image")
      return `<div class="tear" style="top:${box.tear}px"><svg viewBox="0 0 1200 16" preserveAspectRatio="none" aria-hidden="true"><path d="${TORN}"/></svg><div class="tear-in"><b>${F.weak.length} 张不太像</b><small>多页图集已临时摊开方便挑图，退出搜图后自动恢复叠放</small><span class="grow"></span>${btn("open", S.open ? "ChevronUp" : "ChevronDown", S.open ? "收起" : "展开", { text: S.open ? "收起" : "展开", cls: "is-quiet" })}</div></div>`;
    if (S.view === "color" && !F.list.length) {
      const apart = Paint.pools(S.drops).some((g) => g.length > 1);
      return `<div class="none on-wall"><b>没有符合条件的参考图。</b><small>${apart ? "把颜料推开一些，改成有一种就行" : "把颜料边上的白柄往外拉，放宽一些"}</small>${apart ? btn("part-drops", "", "推开", { text: "把颜料分开" }) : ""}</div>`;
    }
    if (S.view === "drag") {
      const b = box.slot;
      return `<div class="slot ${S.over === "import" ? "is-over" : ""}" data-zone="import" style="left:${b.x}px;top:${b.y}px;width:${b.w}px;height:${b.h}px"><div><small>角色参考</small><b>导入到 人物</b><small>收进图库</small></div></div>`;
    }
    return "";
  };
  const TORN = (() => {
    let d = "M0 16 V8";
    let y = 8;
    for (let x = 0; x <= 1200; x += 7) { y = Math.min(13, Math.max(2, y + Math.sin(x * 12.9898) * 3.4)); d += ` L${x} ${y.toFixed(1)}`; }
    return `${d} V16 Z`;
  })();

  const pickCard = (S, W, H) => {
    const p = S.pick;
    const same = Lib.sameColor(p.hex);
    // 右边放不下就换到左边，两边都放不下就挪到放大镜下面
    const beside = p.x + 86 + 276 < W ? p.x + 86 : p.x - 86 - 268 > 8 ? p.x - 86 - 268 : null;
    const [left, top] = beside === null ? [Math.min(W - 280, Math.max(12, p.x - 134)), p.y + 246 < H ? p.y + 84 : p.y - 254] : [beside, Math.min(H - 180, Math.max(12, p.y - 34))];
    return `<div class="pick-card" style="left:${left}px;top:${top}px"><div class="pick-row"><canvas data-dab="${p.hex}" data-seed="3" data-size="48"></canvas><div><b class="mono">${p.hex}</b><small>${Lib.reach(0.085)}，有 ${same.length} 张</small></div></div>
    <div class="pick-thumbs">${same.slice(0, 5).map((a) => `<img src="${a.src}" alt="${a.title}">`).join("")}</div>
    <div class="pick-acts">${btn("copy", S.copied === p.hex ? "Check" : "Copy", "复制色号", { text: S.copied === p.hex ? "已复制" : "复制色号", key: "C" }).replace("data-act", `data-hex="${p.hex}" data-act`)}${btn("dip", "Droplets", "找同色", { text: "找同色", cls: "is-main", key: "Enter" }).replace("data-act", `data-hex="${p.hex}" data-act`)}</div></div>`;
  };
  const saucer = (S) => `<div class="saucer">${S.drops.map((d, i) => `<canvas data-dab="${d.hex}" data-seed="${i + 5}" data-size="32"></canvas>`).join("")}<span>${S.drops.length ? `调色碟 ${S.drops.length}` : "调色碟"}</span></div>`;
  return { top, dish, clip, deco, pickCard, saucer, cropStyle, frame, PANS };
})();
