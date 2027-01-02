// 截图拼版：每一格都是原型本身，状态写在网址里。boards.html?b=03
const R = { w: 860, h: 238 };
const ruler = (title, text, query, more = {}) => ({ title, text, query: `part=ruler&${query}`, ...R, ...more });
const both = (title, text, query) => [ruler(title, `${text}，日间`, query), ruler(title, `${text}，夜间`, `${query}&theme=dark`)];
const grey = (title, text, query, more = {}) => ({ title, text, query: `part=grey&scope=all&${query}`, w: 565, h: 170, ...more });
const card = (title, text, query, more = {}) => ({ title, text, query: `part=card&colors=&${query}`, w: 344, h: 130, ...more });
const seer = (title, text, query, more = {}) => ({ title, text, query: `insp=0&side=0&${query}`, w: 1080, h: 720, ...more });
const small = (title, text, query, h = 480) => ({ title, text, query: `side=0&insp=0&${query}`, w: 640, h: 480, cut: h });
/** 同一个状态、同一个尺寸，左边第二轮，右边这一轮。 */
const pair = (f, text = "") => [{ ...f, title: "第二轮", text, v2: true }, { ...f, title: "第三轮", text }];

const BOARDS = {
  "03": { title: "选色区，凑近看", text: "一幅水彩代替彩虹条。远山是库里每种颜色有多少图，山下鲜艳一笔、灰调一笔，右边墨分十色", sections: [
    { title: "还没选，整幅都是足的颜料", text: "指到哪里，那一片保持原色，周围退淡，旁边写有几张", cols: 2, frames: [
      ...both("刚展开", "没有选颜色", "scope=all&colors="),
      ...both("指着灰粉", "灰调和鲜艳差不多高，好点", "scope=all&colors=&hover=灰粉"),
    ] },
    { title: "选了以后，没框住的加水冲淡", text: "散在纸上的几种都要有，盛在同一只碟里的有一种就行。名字底下的墨线是正在微调的那一种", cols: 2, frames: [
      ...both("都要有", "两种蓝挨得再近，也各找各的", "colors=蓝,天蓝&cur=1"),
      ...both("任选其一", "再指着天蓝，先说加上后剩几张", "hover=天蓝"),
    ] },
    { title: "拖框边就是换档", text: "另外两档停在哪里用虚线画出来。落在哪一档，右上就亮哪一档", cols: 2, frames: [
      ...both("正在拖灰粉的框边", "差不多", "colors=灰粉&pull=1"),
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
  "04": { title: "详情里的色卡，凑近看", text: "颜料下面只留一行索引，像色样册里每条色样底下的编号。点颜料复制，点数字找图", sections: [
    { title: "点下去会发生什么", text: "数字是库里有几张同色图，平时就看得见。预告写在尺寸行里，不另弹浮层", cols: 4, frames: [
      card("平时", "一眼看到各有几张", "sel=night-window"),
      card("指着颜料", "占比和色号在上面", "sel=night-window&look=2"),
      card("点颜料", "只复制，找的颜色不变", "sel=night-window&look=2&copied=2"),
      card("指着数字", "对应的颜料亮着", "sel=night-window&dot=0"),
      card("平时", "夜间", "sel=night-window&theme=dark"),
      card("指着颜料", "夜间", "sel=night-window&look=2&theme=dark"),
      card("点颜料", "夜间", "sel=night-window&look=2&copied=2&theme=dark"),
      card("指着数字", "夜间", "sel=night-window&dot=0&theme=dark"),
    ] },
    { title: "连着点几种", text: "选中的一段底下划一道墨，数字前面打勾。再点一次就取消", cols: 4, frames: [
      card("选了一种，指着另一种", "先说点了剩几张", "sel=w01&find=0&dot=3"),
      card("选了两种", "日间", "sel=w01&find=0,3"),
      card("选了一种，指着另一种", "夜间", "sel=w01&find=0&dot=3&theme=dark"),
      card("选了两种", "夜间", "sel=w01&find=0,3&theme=dark"),
    ] },
    { title: "难认的颜色", text: "记号是墨色，写在纸上。颜料是纯白、鲜红、纯黑还是灰紫，都不影响看清", cols: 4, frames: [
      ...[["纯白与鲜红", "white-rabbit", "0,4"], ["纯黑", "ink-moon", "0"], ["灰紫", "dusk-mauve", "0,1"]].flatMap(([name, sel, find]) => [
        card(name, "日间，没选", `sel=${sel}`), card(name, "日间，选中", `sel=${sel}&find=${find}`),
        card(name, "夜间，没选", `sel=${sel}&theme=dark`), card(name, "夜间，选中", `sel=${sel}&find=${find}&theme=dark`),
      ]),
    ] },
  ] },
  "05": { title: "看图时取色", text: "移动时只跟一张小纸牌，点一下停住，长成一张色样纸。Esc 一次退一步，图的位置和大小都不变", cols: 2, frames: [
    seer("吸瞳色，日间", "一大笔刚吸到的颜色，下面是色号、张数和同色的图", "view=g01&at=0.62,0.455"),
    seer("吸灯光，夜间", "同一张纸，换成夜里的颜色", "view=night-window&at=0.17,0.36&theme=dark"),
    seer("移动时，日间", "放大的一小块、色号和张数", "view=g01&live=0.375,0.478"),
    seer("复制以后，夜间", "按钮原处变成已复制，纸牌留着", "view=night-window&at=0.72,0.2&copied=1&theme=dark"),
  ] },
  "06": { title: "最窄的窗口，640 × 480", text: "收起是一行，展开是三块：一句话、一幅水彩、一排试色", cols: 2, frames: [
    small("收起", "日间，每种颜色带叉，旁边是清空和微调", "panel=0"),
    small("展开微调", "日间，画作往下让，不被盖住", ""),
    small("收起，选满六种", "夜间，只留颜料，仍是一行", "panel=0&colors=灰紫,樱粉,灰粉,+暖黄,+天蓝,+蓝&theme=dark"),
    small("展开微调", "夜间，正在调纸白", "colors=纸白,蓝&tol=1&theme=dark"),
  ] },
  "07": { title: "第二轮与第三轮", text: "左边第二轮，右边这一轮，同一个状态、同一个尺寸，都是实际界面", sections: [
    { title: "整个窗口", text: "彩虹条换成一幅水彩，颜色胶囊收成角标，画作重新成为最亮的东西", cols: 2, frames: [
      ...pair({ query: "", w: 1304, h: 815 }, "日间"), ...pair({ query: "theme=dark", w: 1304, h: 815 }, "夜间"),
    ] },
    { title: "选色区", text: "彩虹条、柱状图和带边的胶囊，换成颜料、纸和字", cols: 2, frames: [
      ...pair(ruler("", "", "hover=天蓝", { w: 1304 }), "已经选了三种，指着天蓝"),
      ...pair(ruler("", "", "scope=all&colors=&theme=dark", { w: 1304 }), "还没选，夜间"),
    ] },
    { title: "详情色卡", text: "五颗带放大镜的圆球换成一行编号", cols: 6, frames: [
      ...pair(card("", "", "sel=w01", { w: 414, h: 156 }), "平时"), ...pair(card("", "", "sel=w01&find=0&dot=3", { w: 414, h: 156 }), "选了一种，指着另一种"), ...pair(card("", "", "sel=ink-moon&find=0&theme=dark", { w: 414, h: 156 }), "纯黑，夜间"),
    ] },
    { title: "看图时取色", text: "从一张信息卡变成一张色样纸", cols: 2, frames: [
      ...pair(seer("", "", "view=g01&at=0.62,0.455", { w: 1304, h: 760 }), "点一下停住"),
    ] },
    { title: "最窄的窗口", text: "展开后少一行，画作多露一截", cols: 4, frames: [
      ...pair(small("", "", "panel=0"), "收起"), ...pair(small("", "", "theme=dark"), "展开"),
    ] },
  ] },
};
const b = BOARDS[new URLSearchParams(location.search).get("b") ?? "03"];
const body = (f) => `<iframe src="${f.v2 ? "../v131-color-search-v2/" : ""}index.html?embed&${encodeURI(f.query).replaceAll("+", "%2B").replaceAll("#", "%23")}" width="${f.w}" height="${f.h}"></iframe>`;
/** 只露上面一截：窄窗的高度仍按 480 排，裁掉下面的画作。 */
const cut = (f) => (f.cut < f.h ? `<div class="cut" style="width:${f.w}px;height:${f.cut}px">${body(f)}</div>` : body(f));
const figure = (f) => `<figure><figcaption><b>${f.title}</b>${f.text ?? ""}</figcaption>${cut(f)}</figure>`;
const grid = (s) => `<div class="grid" style="grid-template-columns:repeat(${s.cols},max-content)">${s.frames.map(figure).join("")}</div>`;
document.querySelector("main").innerHTML = `<header><h1>${b.title}</h1><p>${b.text}</p></header>${b.sections ? b.sections.map((s) => `<section><div><h2>${s.title}</h2><p>${s.text}</p></div>${grid(s)}</section>`).join("") : grid(b)}`;
