// 方案 4 折页长卷：没有查找面板。整个图库折成一本经折装，拉开哪里就看哪里。
window.Scheme4 = (() => {
  const { ic, btn, seg, win } = Ui;
  /** 题签：选了哪些颜色。两块颜色叠着是同时有，并排是有一种就行。 */
  const slip = (S, F) => {
    if (S.view === "image" || S.view === "wait")
      return `<div class="slip"><img src="${S.sample.src}" alt=""><b>像这张图</b><button class="x" data-act="unclip" aria-label="去掉像这张图">${ic("XSmall", 14)}</button></div>`;
    if (S.view === "drag") return `<div class="slip"><b>松手前可以换一页</b></div>`;
    if (S.wall) return `<div class="slip"><b>全部图片</b><small>点左上角折起来</small></div>`;
    if (!S.drops.length) return `<div class="slip"><b>全部图片</b><small>点一折，从那里打开</small></div>`;
    const both = S.rel === "both";
    return `<div class="slip"><button class="blots ${both ? "is-both" : ""}" data-act="rel" data-tip="${S.drops.length > 1 ? (both ? "改成有一种就行" : "改成同时有") : "再选一种颜色可以搭配"}">${S.drops.map((d) => `<i style="--c:${d.hex}"></i>`).join("")}</button>${S.drops.length > 1 ? `<b>${both ? "同时有" : "有一种就行"}</b>` : `<b class="mono">${S.drops[0].hex}</b>`}<small>${Lib.reach(S.tol)}</small><button class="x" data-act="rinse" aria-label="去掉颜色条件">${ic("XSmall", 14)}</button></div>`;
  };
  const top = (S, F) => {
    const color = S.view === "color" && S.drops.length && !S.wall;
    const n = `<span class="tally"><b>${color ? F.list.length : 42}</b>${color ? " / 42 张" : " 张"}</span>`;
    return `${btn("fold", "GalleryVerticalEnd", S.wall ? "折起来" : "收回图片墙", { cls: S.wall ? "is-on" : "" })}${btn("pick-on", "Pipette", "到图上取色", { key: "I", cls: S.picking ? "is-on" : "" })}<span class="grow"></span>${slip(S, F)}<span class="grow"></span>${n}${win()}`;
  };
  const pull = (style, tip) => `<button class="pull" data-pull style="${style}" aria-label="${tip}" data-tip="${tip}">${ic("ChevronsLeftRight", 14, 2)}</button>`;
  const deco = (S, F, box, narrow) => {
    if (S.view === "color" && box.open && F.active) {
      const o = box.open;
      const empty = F.list.length ? "" : `<div class="none" style="left:${o.x}px;top:${o.y}px;width:${o.w}px;height:${o.h}px"><b>没有符合条件的参考图。</b>${btn("rel", "", "改成有一种就行", { text: "改成有一种就行" })}</div>`;
      return empty + (narrow
        ? pull(`left:50%;top:${o.y - 14}px`, "拉开，颜色放宽") + pull(`left:50%;top:${o.y + o.h + 14}px`, "拉开，颜色放宽")
        : pull(`left:${o.x - 18}px;top:50%`, "拉开，颜色放宽") + pull(`left:${o.x + o.w + 18}px;top:50%`, "拉开，颜色放宽"));
    }
    if (S.view === "image" && box.edge) {
      const say = `<b>${F.weak.length} 张不太像</b>`;
      return (narrow ? pull(`left:50%;top:${box.edge.y}px`, "拉开，多看几张") : pull(`left:${box.edge.x}px;top:50%`, "拉开，多看几张")) +
        `<button class="shore" data-act="open" style="${narrow ? `top:${box.edge.y + 8}px` : `left:${box.edge.x + (S.open ? 6 : 14)}px`}">${say}${S.open ? "折起来" : "全部展开"}</button>`;
    }
    if (S.view === "drag") {
      const o = box.open;
      const page = (z, icon, t, d, extra) => `<div class="leaf ${z} ${S.over === z ? "is-over" : ""}" data-zone="${z}">${extra}<div class="leaf-say">${ic(icon, 26, 1.5)}<b>${t}</b><small>${d}</small></div></div>`;
      return `<div class="book" style="left:${o.x}px;top:${o.y}px;width:${o.w}px;height:${o.h}px">${page("find", "ScanSearch", "找相像的图", "只拿来比，不收进图库", '<i class="corners"></i>')}${page("import", "Download", "导入到 人物", "收进图库，放在角色参考里", '<i class="stackup"></i>')}</div>`;
    }
    return "";
  };
  /** 卷首：样图自己占第一页。 */
  const lead = (S, narrow) => {
    if (S.view !== "image" && S.view !== "wait") return "";
    const s = S.sample;
    const wait = S.view === "wait";
    return `<section class="lead ${wait ? "is-wait" : ""}"><div class="photo" style="aspect-ratio:${s.w}/${s.h}"><img src="${s.src}" alt="${s.title}">${Scheme3.frame(S.part)}</div>
    <div class="lead-foot">${wait ? `<b>正在读取${S.part ? "这一块" : "这张图"}</b><small>约 3 秒，算好就从${narrow ? "上往下" : "左往右"}打开</small>${btn("cancel", "", "取消", { text: "取消", key: "Esc" })}` : `${S.part ? `<div class="bit-view" style="${Scheme3.cropStyle(s, S.part, 62)}"></div>` : ""}<div>${seg("part", S.part ? "part" : "all", [["all", "整张"], ["part", "局部"]])}<small class="hint">越往${narrow ? "下" : "右"}越不像</small></div>`}</div>
    ${wait ? "" : `<p class="sets">多页图集已临时摊开方便挑图，退出搜图后自动恢复叠放</p>`}</section>`;
  };
  /** 看图时下沿的一条：边移边看，有这种颜色的折页自己打开。 */
  const strip = (S) => {
    const hex = S.pick?.hex ?? S.live ?? S.peek;
    const same = hex ? Lib.sameColor(hex) : [];
    const on = new Set(same.map((a) => a.id));
    return `<div class="strip"><div class="strip-ink">${hex ? `<canvas data-dab="${hex}" data-seed="2" data-size="52"></canvas><div><b class="mono">${hex}</b><button class="link" data-act="copy" data-hex="${hex}">${S.copied === hex ? `${ic("Check", 13, 2)}已复制` : `${ic("Copy", 13)}复制色号`}</button></div>` : `<small>移到画面上取色</small>`}</div>
    <div class="strip-folds">${Lib.spectrum.map((a, i) => `<i class="${on.has(a.id) ? "is-on" : ""} ${i % 2 ? "odd" : ""}" data-act="view" data-id="${a.id}" style="background-image:url(${a.src})"></i>`).join("")}</div>
    ${hex ? btn("dip", "UnfoldHorizontal", "找同色", { text: `铺开 ${same.length} 张`, cls: "is-main", key: "Enter" }).replace("data-act", `data-hex="${hex}" data-act`) : ""}</div>`;
  };
  return { top, deco, lead, strip };
})();
