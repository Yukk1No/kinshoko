// 截图拼版：每一格都是原型本身，状态写在网址里。boards.html?b=04
const R = { w: 860, h: 238 };
const ruler = (title, text, query, more = {}) => ({ title, text, query: `part=ruler&${query}`, ...R, ...more });
const both = (title, text, query) => [ruler(title, `${text}，日间`, query), ruler(title, `${text}，夜间`, `${query}&theme=dark`)];
const grey = (title, text, query, more = {}) => ({ title, text, query: `part=grey&scope=all&${query}`, w: 565, h: 180, ...more });
const small = (title, text, query) => ({ title, text, query: `side=0&insp=0&${query}`, w: 640, h: 480 });
/** 选色区里的一小块，放大了看。clip 是 [左, 上, 宽, 高]，照放大后的精度重新画，不是把截图拉大。 */
const near = (title, text, query, clip, zoom, more = {}) => ruler(title, text, query, { clip, zoom, ...more });
/** 同一个状态、同一个尺寸，左边第三轮，右边这一轮。 */
const pair = (f, text = "") => [{ ...f, title: "第三轮", text, v3: true }, { ...f, title: "第四轮", text }];

/** 一种画法一段：上面日夜两格整块，下面同样的五处放大。 */
const way = (id, name, tag, text) => {
  const m = `mark=${id}&`;
  return { way: [id.toUpperCase(), name, tag], text, rows: [
    { cols: 2, frames: [ruler("日间", "同时有灰紫，并且樱粉或暖黄；正在微调的是灰紫", m), ruler("夜间", "同一个状态", `${m}theme=dark`)] },
    { cols: 5, frames: [
      near("已选", "不在微调", m, [44, 44, 184, 86], 1.8),
      near("正在微调", "色相绕圈，这一头", m, [544, 124, 164, 77], 2.02),
      near("两种蓝叠着", "在微调天蓝", `${m}colors=蓝,天蓝&cur=1`, [462, 44, 184, 86], 1.8),
      near("正在拖边界", "夜间，虚线是另外两档", `${m}colors=灰粉&pull=1&theme=dark`, [44, 116, 184, 86], 1.8),
      near("黑白灰", "正在微调纸白", `${m}colors=纸白&scope=all`, [692, 108, 168, 78.5], 1.971),
    ] },
  ] };
};

const BOARDS = {
  "03": { title: "选色区，凑近看", text: "选中的地方颜料是足的，别处冲淡。底下有一道墨的，是正在微调的那一种", sections: [
    { title: "还没选", text: "整幅都是足的颜料。指到哪里，先亮出会选中多宽，底下一串墨点表示还没定", cols: 2, frames: [
      ...both("刚展开", "没有选颜色", "scope=all&colors="),
      ...both("指着灰粉", "还没点下去", "scope=all&colors=&hover=灰粉"),
    ] },
    { title: "选了一种和几种", text: "选中的是一笔足色，中间一小点白粉是点到的那个颜色。点哪一种，墨横就写到哪一种底下", cols: 2, frames: [
      ...both("选了一种", "选中就在微调", "scope=all&colors=暖黄"),
      ...both("选了三种", "正在微调樱粉", "cur=1"),
      ...both("两种相近的蓝", "叠在一起也分得清，正在微调天蓝", "colors=蓝,天蓝&cur=1"),
      ...both("已经选了三种，再指着天蓝", "先说加上后剩几张", "hover=天蓝"),
    ] },
    { title: "拖墨横的两头，或者颜料的左右两边，都能换档", text: "竖着的虚点是另外两档停的地方，拖过去就换到那一档", cols: 2, frames: [
      ...both("正在拖灰粉的右边", "差不多", "colors=灰粉&pull=1"),
    ] },
    { title: "色相绕圈", text: "灰紫靠着右头，多出来的一截从左头接着画。没画完的那一头，墨是越走越干的", cols: 2, frames: [
      ...both("灰紫", "差不多", "colors=灰紫"),
      near("左头放大", "收笔在这里", "colors=灰紫", [44, 118, 210, 68], 860 / 210),
      near("右头放大", "起笔在这里", "colors=灰紫&theme=dark", [500, 118, 210, 68], 860 / 210),
    ] },
    { title: "黑白灰，从纸白到墨黑", text: "很接近只有本格，差不多往旁边一格，同色系往旁边三格", cols: 3, frames: [
      grey("纸白", "很接近", "colors=纸白&tol=0"),
      grey("纸白", "差不多", "colors=纸白&tol=1"),
      grey("纸白", "同色系", "colors=纸白&tol=2"),
      grey("墨黑", "很接近", "colors=墨黑&tol=0&theme=dark"),
      grey("墨黑", "差不多", "colors=墨黑&tol=1&theme=dark"),
      grey("墨黑", "同色系", "colors=墨黑&tol=2&theme=dark"),
    ] },
  ] },
  "04": { title: "选中的记号，三种画法", text: "三种都能真的点和拖，状态一样，只有记号不同。原型里默认是 A", sections: [
    way("a", "润色一道墨", "主推", "把选中的颜色重新画足，像在淡彩上又补了一笔；正在微调的，底下添一道毛笔写的横，两头的顿点可以拖"),
    way("b", "留白", "最安静", "一点墨都不加，只在左右各留一道没上色的纸，像揭掉细胶带；正在微调的那两道更宽，从上到下贯通"),
    way("c", "括弧", "最有手写感", "左右各一笔弯弯的括弧，像在画稿上批注；正在微调的用墨，其余用自己的颜色"),
  ] },
  "05": { title: "最窄的窗口，640 × 480", text: "展开以后，记号跟着变小，仍然看得清选了什么、有多宽、正在微调哪一种", cols: 2, frames: [
    small("选了三种", "日间，正在微调灰紫", ""),
    small("选了三种", "夜间，正在微调灰紫", "theme=dark"),
    small("同色系", "日间，鲜艳和灰调两笔一起选中", "colors=灰粉&tol=2"),
    small("纸白和蓝", "夜间，正在微调纸白", "colors=纸白,蓝&theme=dark"),
  ] },
  "06": { title: "第三轮的框与第四轮的记号", text: "同一个状态、同一个尺寸，都是实际界面。只换了选中的记号", sections: [
    { title: "选色区", text: "左边第三轮，右边第四轮", cols: 2, frames: [
      ...pair(ruler("", "", ""), "日间"), ...pair(ruler("", "", "theme=dark"), "夜间"),
    ] },
    { title: "放大看", text: "圆角线框、白色把手和带投影的圆环没有了，换成一笔颜料和一道墨", cols: 4, frames: [
      ...[["正在微调灰紫", "", [552, 118, 158, 70]], ["两种蓝叠着", "colors=蓝,天蓝&cur=1", [462, 44, 194, 86]], ["正在拖边界", "colors=灰粉&pull=1", [44, 100, 214, 95]], ["纸白", "colors=纸白&scope=all", [692, 88, 168, 97]]].flatMap(([name, q, clip]) => {
        const z = 418 / clip[2];
        return [...pair(near("", "", q, clip, z), `${name}，日间`), ...pair(near("", "", `${q}&theme=dark`, clip, z), `${name}，夜间`)];
      }),
    ] },
  ] },
};
const b = BOARDS[new URLSearchParams(location.search).get("b") ?? "04"];
const px = (n) => Math.round(n);
const body = (f) => `<iframe src="${f.v3 ? "../v131-color-search-v3/" : ""}index.html?embed&${encodeURI(f.query).replaceAll("+", "%2B").replaceAll("#", "%23")}" width="${f.w}" height="${f.h}" ${f.clip ? `data-clip="${f.clip}" data-zoom="${f.zoom}" style="transform:scale(${f.zoom}) translate(${-f.clip[0]}px,${-f.clip[1]}px)"` : ""}></iframe>`;
const cut = (f) => (f.clip ? `<div class="cut" style="width:${px(f.clip[2] * f.zoom)}px;height:${px(f.clip[3] * f.zoom)}px">${body(f)}</div>` : body(f));
const figure = (f) => `<figure><figcaption><b>${f.title}</b>${f.text ?? ""}</figcaption>${cut(f)}</figure>`;
const grid = (s) => `<div class="grid" style="grid-template-columns:repeat(${s.cols},max-content);${s.cols === 5 ? "column-gap:22px" : ""}">${s.frames.map(figure).join("")}</div>`;
const head = (s) => (s.way ? `<div class="way"><b>${s.way[0]}　${s.way[1]}</b><em>${s.way[2]}</em></div>` : `<h2>${s.title}</h2>`);
document.querySelector("main").innerHTML = `<header><h1>${b.title}</h1><p>${b.text}</p></header>${b.sections ? b.sections.map((s) => `<section><div>${head(s)}<p>${s.text}</p></div>${(s.rows ?? [s]).map(grid).join("")}</section>`).join("") : grid(b)}`;
