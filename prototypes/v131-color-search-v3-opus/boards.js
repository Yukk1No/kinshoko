// 截图拼版：每一格都是原型本身，状态写在网址里。boards.html?b=03
const R = { w: 1000, h: 237 };
const ruler = (title, text, query, more = {}) => ({ title, text, query: `part=ruler&${query}`, ...R, ...more });
const both = (title, text, query, a = "日间", b = "夜间") => [ruler(title, `${text}，${a}`, query), ruler(title, `${text}，${b}`, `${query}&theme=dark`)];
const grey = (title, text, query, more = {}) => ({ title, text, query: `part=grey&scope=all&${query}`, w: 658, h: 141, ...more });
const card = (title, text, query, more = {}) => ({ title, text, query: `part=card&colors=&${query}`, w: 344, h: 152, ...more });
const seer = (title, text, query) => ({ title, text, query: `insp=0&side=0&${query}`, w: 1080, h: 720 });
const small = (title, text, query, h = 480) => ({ title, text, query: `side=0&${query}`, w: 640, h: 480, cut: h });
/** 整个窗口，只露上面一截。 */
const shell = (title, text, query, w, cut, h = 900) => ({ title, text, query, w, h, cut });
/** 同样的网址参数、同样大小，左边第二轮，右边第三轮。 */
const V2 = "../v131-color-search-v2/";
const pair = (query, w, h, a, b, cut = h) => [{ title: "第二轮", text: a, query, w, h, cut, dir: V2 }, { title: "第三轮", text: b, query, w, h, cut }];

const BOARDS = {
  "03": { title: "选色尺，凑近看", text: "三条试色笔触，从上往下越来越灰。笔触边上洇出来的淡色越高，这里这种颜色的图越多", sections: [
    { title: "展开时，颜色只在托盘里说一遍", text: "顶栏的颜色胶囊收成调色板图标上的一个数字；收起选色尺，胶囊原样回来", cols: 2, frames: [
      shell("展开", "顶栏只剩数字 3", "scope=all&insp=0&side=0", 1000, 330),
      shell("收起", "胶囊回到顶栏", "scope=all&insp=0&side=0&panel=0", 1000, 330),
    ] },
    { title: "指到哪里，就近告诉你几张", text: "虚线框是点下去会找的范围，那一段颜料洇得更浓。旁边写这种颜色有几张，加上后剩几张", cols: 2, frames: [
      ...both("指着天蓝", "还没点", "hover=天蓝"),
    ] },
    { title: "同时有和任选其一", text: "浮起来的那一张纸，就是尺上带把手的那一种。想换一只托盘，点放入，或者拖过去", cols: 2, frames: [
      ruler("两种相近的蓝", "连着选，默认都要有", "colors=蓝,天蓝&cur=1"),
      ruler("放入任选其一", "夜间", "colors=樱粉,+蓝,+天蓝&cur=2&theme=dark"),
    ] },
    { title: "拖框边就是换档", text: "拖的时候，另外两档会停在哪里用虚线画出来。松手落在哪一档，右上的按钮就亮哪一档", cols: 2, frames: [
      ...both("正在拖灰粉的框边", "差不多", "colors=灰粉&pull=1"),
    ] },
    { title: "黑白灰，三档一样看得出宽窄", text: "黑白灰分成十格。很接近只有本格，差不多往旁边一格，同色系往旁边三格", cols: 3, frames: [
      grey("纸白", "很接近", "colors=纸白&tol=0"),
      grey("纸白", "差不多", "colors=纸白&tol=1"),
      grey("纸白", "同色系", "colors=纸白&tol=2"),
      grey("墨黑", "很接近", "colors=墨黑&tol=0&theme=dark"),
      grey("墨黑", "差不多", "colors=墨黑&tol=1&theme=dark"),
      grey("墨黑", "同色系", "colors=墨黑&tol=2&theme=dark"),
    ] },
  ] },
  "04": { title: "详情里的色卡，凑近看", text: "点颜料只复制，点颜料珠只找图。两件事各有各的地方，互不影响", sections: [
    { title: "点下去会发生什么", text: "颜料珠对着自己那一段颜料，平时就看得见。指到哪颗，哪颗才变成放大镜", cols: 4, frames: [
      card("平时", "不写色号", "sel=night-window"),
      card("指着颜料", "占比和色号在上面出现", "sel=night-window&look=2"),
      card("点颜料", "复制，正在找的颜色不变", "sel=night-window&look=2&copied=2"),
      card("指着颜料珠", "先说有几张", "sel=night-window&dot=0"),
      card("平时", "夜间", "sel=night-window&theme=dark"),
      card("指着颜料", "夜间", "sel=night-window&look=2&theme=dark"),
      card("点颜料", "夜间", "sel=night-window&look=2&copied=2&theme=dark"),
      card("指着颜料珠", "夜间", "sel=night-window&dot=0&theme=dark"),
    ] },
    { title: "连着点几种", text: "选中的颜料珠变大，里面一个勾，外面一圈。再点一次就取消", cols: 4, frames: [
      card("选了一种，指着另一种", "说出加上后剩几张", "sel=w01&find=0&dot=3"),
      card("选了两种", "日间", "sel=w01&find=0,3"),
      card("选了一种，指着另一种", "夜间", "sel=w01&find=0&dot=3&theme=dark"),
      card("选了两种，指着选中的", "夜间", "sel=w01&find=0,3&dot=3&theme=dark"),
    ] },
    { title: "难认的颜色", text: "纯白、鲜红、纯黑、灰紫，没选和选中在日间和夜间的纸上都看得见边", cols: 4, frames: [
      card("纯白与鲜红", "日间，没选", "sel=white-rabbit", { h: 124 }),
      card("纯白与鲜红", "日间，选中", "sel=white-rabbit&find=0,4", { h: 124 }),
      card("纯白与鲜红", "夜间，没选", "sel=white-rabbit&theme=dark", { h: 124 }),
      card("纯白与鲜红", "夜间，选中", "sel=white-rabbit&find=0,4&theme=dark", { h: 124 }),
      card("纯黑", "日间，没选", "sel=ink-moon", { h: 124 }),
      card("纯黑", "日间，选中", "sel=ink-moon&find=0", { h: 124 }),
      card("纯黑", "夜间，没选", "sel=ink-moon&theme=dark", { h: 124 }),
      card("纯黑", "夜间，选中", "sel=ink-moon&find=0&theme=dark", { h: 124 }),
      card("灰紫", "日间，没选", "sel=dusk-mauve", { h: 124 }),
      card("灰紫", "日间，选中", "sel=dusk-mauve&find=0,1", { h: 124 }),
      card("灰紫", "夜间，没选", "sel=dusk-mauve&theme=dark", { h: 124 }),
      card("灰紫", "夜间，选中", "sel=dusk-mauve&find=0,1&theme=dark", { h: 124 }),
    ] },
  ] },
  "05": { title: "看图时取色", text: "移动时只跟一张小纸条，点一下停住，卡片上刮出吸到的那一笔颜料。按 Esc 先收起卡片，再按一次放下吸管，图的位置和大小都不变", cols: 2, frames: [
    seer("吸瞳色，日间", "点一下停住，细线连着刚吸到的颜色", "view=g01&at=0.62,0.455"),
    seer("吸灯光，夜间", "同样的卡片", "view=night-window&at=0.17,0.36&theme=dark"),
    seer("移动时，日间", "放大的一小块、吸到的颜色、色号和张数", "view=g01&live=0.383,0.455"),
    seer("复制以后，夜间", "按钮原处变成已复制，卡片留着", "view=night-window&at=0.72,0.2&copied=1&theme=dark"),
  ] },
  "06": { title: "最窄的窗口，640 × 480", text: "顶栏下面一条写明在找什么，每种颜色带叉，旁边是清空和微调，始终只有一行", cols: 2, frames: [
    small("收起", "日间，一行里去掉一种或全部清空", "insp=0&panel=0"),
    small("展开微调", "日间，张数和清空在顶栏，三档和常用色同一行", "insp=0"),
    small("收起，选满六种", "夜间，只留颜色，仍是一行", "insp=0&panel=0&colors=灰紫,樱粉,灰粉,+暖黄,+天蓝,+蓝&theme=dark"),
    small("展开微调", "夜间，正在调纸白", "insp=0&colors=纸白,蓝&tol=1&theme=dark"),
  ] },
  "07": { wide: true, title: "第二轮与第三轮，同样大小", text: "左边是第二轮，右边是第三轮。同样的窗口、同样的颜色、同样的状态，都是原型实拍", sections: [
    { title: "整个窗口，日间", text: "顶栏收成一个数字；荧光色谱换成三条试色笔触；黑描边都去掉，只有正在看的那一种浮起来", cols: 2, frames: pair("", 1440, 900, "同一份选择说了四遍，七处粗描边", "焦点只在托盘", 720) },
    { title: "整个窗口，夜间", text: "暗处的荧光最晃眼。颜料的颜色日夜不变，亮度收在纸能压得住的范围", cols: 2, frames: pair("theme=dark", 1440, 900, "色谱比画亮", "画最亮，尺子退后", 720) },
    { title: "选色尺", text: "柱子改成颜料洇出来的一层淡色，黑白灰从右边的竖条挪到最下面一条", cols: 2, frames: [
      { title: "第二轮", text: "指着天蓝", query: "part=ruler&hover=天蓝", w: 1440, h: 226, dir: V2 }, { title: "第三轮", text: "指着天蓝", query: "part=ruler&hover=天蓝", w: 1440, h: 237 },
    ] },
    { title: "详情里的色卡", text: "五个放大镜收成一个，圆点变成颜料珠，指到才放大", cols: 8, frames: ["", "&theme=dark"].flatMap((t) => [
      ...pair(`part=card&colors=&sel=w01${t}`, 336, 152, "平时", "平时"), ...pair(`part=card&colors=&sel=w01&find=0&dot=3${t}`, 336, 152, "指着", "指着"),
    ]) },
    { title: "看图时取色", text: "圈套圈的放大镜换成刚吸到的一笔颜料，和色卡同一套画法", cols: 2, frames: pair("insp=0&side=0&view=g01&at=0.62,0.455", 1440, 900, "点一下停住", "点一下停住", 760) },
    { title: "最窄的窗口，展开", text: "选色尺从 233 像素降到 201 像素，画作从 175 像素高到 207 像素", cols: 4, frames: ["", "&theme=dark"].flatMap((t) => pair(`side=0&insp=0${t}`, 640, 480, "640 × 480", "640 × 480")) },
  ] },
};
const b = BOARDS[new URLSearchParams(location.search).get("b") ?? "03"];
const body = (f) => `<iframe src="${f.dir ?? ""}index.html?embed&${encodeURI(f.query).replaceAll("+", "%2B").replaceAll("#", "%23")}" width="${f.w}" height="${f.h}"></iframe>`;
/** 只露上面一截：窄窗的高度仍按 480 排，裁掉下面的画作。 */
const cut = (f) => (f.cut < f.h ? `<div class="cut" style="width:${f.w}px;height:${f.cut}px">${body(f)}</div>` : body(f));
const figure = (f) => `<figure><figcaption><b>${f.title}</b>${f.text ?? ""}</figcaption>${cut(f)}</figure>`;
const grid = (s) => `<div class="grid" style="grid-template-columns:repeat(${s.cols},max-content)">${s.frames.map(figure).join("")}</div>`;
document.body.classList.toggle("is-wide", !!b.wide);
document.querySelector("main").innerHTML = `<header><h1>${b.title}</h1><p>${b.text}</p></header>${b.sections ? b.sections.map((s) => `<section><div><h2>${s.title}</h2><p>${s.text}</p></div>${grid(s)}</section>`).join("") : grid(b)}`;
