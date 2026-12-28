// 截图拼版：每一格都是原型本身，状态写在网址里。boards.html?b=03
const R = { w: 860, h: 226 };
const ruler = (title, text, query, more = {}) => ({ title, text, query: `part=ruler&${query}`, ...R, ...more });
const both = (title, text, query, a = "日间", b = "夜间") => [ruler(title, `${text}，${a}`, query), ruler(title, `${text}，${b}`, `${query}&theme=dark`)];
const grey = (title, text, query, more = {}) => ({ title, text, query: `part=grey&scope=all&${query}`, w: 565, h: 178, ...more });
const card = (title, text, query, more = {}) => ({ title, text, query: `part=card&colors=&${query}`, w: 344, h: 156, ...more });
const seer = (title, text, query) => ({ title, text, query: `insp=0&side=0&${query}`, w: 1080, h: 720 });
const small = (title, text, query, h = 480) => ({ title, text, query: `side=0&${query}`, w: 640, h: 480, cut: h });
/** 第一轮的截图，或者写明原来没有。 */
const old = (text, img, w, h) => ({ title: "第一轮", text, img, w, h });
const now = (f) => ({ ...f, title: "第二轮" });

const BOARDS = {
  "03": { title: "选色尺，凑近看", text: "常用色是一排能按下去的按钮。灰调单独一带，和鲜艳那一带差不多高。柱子越高，这里这种颜色的图越多", sections: [
    { title: "指到哪里，就近告诉你几张", text: "虚线框是点下去会找的范围，对应的柱子亮起来。旁边写这种颜色有几张，加上后剩几张", cols: 2, frames: [
      ...both("指着天蓝", "还没点", "hover=天蓝"),
    ] },
    { title: "两种相近的蓝", text: "尺上只画范围，不画关系，挨得再近也各找各的。同时有还是任选其一，只看颜色放在哪个托盘里", cols: 2, frames: [
      ruler("连着选", "默认都要有，两个框互不相干", "colors=蓝,天蓝&cur=1"),
      ruler("连着选", "夜间", "colors=蓝,天蓝&cur=1&theme=dark"),
      ruler("放入任选其一", "点虚线格，或把颜色拖过去", "colors=樱粉,+蓝,+天蓝&cur=2"),
      ruler("放入任选其一", "夜间", "colors=樱粉,+蓝,+天蓝&cur=2&theme=dark"),
    ] },
    { title: "拖框边就是换档", text: "拖的时候，另外两档会停在哪里用虚线画出来。松手落在哪一档，右上的按钮就亮哪一档", cols: 2, frames: [
      ...both("正在拖灰粉的框边", "差不多", "colors=灰粉&pull=1"),
    ] },
    { title: "黑白灰也看得出宽窄", text: "黑白灰分成十格。框进去的伸到头，没框进去的缩回一半：很接近只有本格，差不多往旁边一格，同色系往旁边三格", cols: 3, frames: [
      grey("纸白", "很接近", "colors=纸白&tol=0"),
      grey("纸白", "差不多", "colors=纸白&tol=1"),
      grey("纸白", "同色系", "colors=纸白&tol=2"),
      grey("墨黑", "很接近", "colors=墨黑&tol=0&theme=dark"),
      grey("墨黑", "差不多", "colors=墨黑&tol=1&theme=dark"),
      grey("墨黑", "同色系", "colors=墨黑&tol=2&theme=dark"),
    ] },
  ] },
  "04": { title: "详情里的色卡，凑近看", text: "点颜料只复制，点圆点只找图。两件事各有各的地方，互不影响", sections: [
    { title: "点下去会发生什么", text: "圆点对着自己那一段颜料，平时就看得见", cols: 4, frames: [
      card("平时", "不写色号", "sel=night-window"),
      card("指着颜料", "占比和色号在上面出现", "sel=night-window&look=2"),
      card("点颜料", "复制，正在找的颜色不变", "sel=night-window&look=2&copied=2"),
      card("指着圆点", "先说有几张", "sel=night-window&dot=0"),
      card("平时", "夜间", "sel=night-window&theme=dark"),
      card("指着颜料", "夜间", "sel=night-window&look=2&theme=dark"),
      card("点颜料", "夜间", "sel=night-window&look=2&copied=2&theme=dark"),
      card("指着圆点", "夜间", "sel=night-window&dot=0&theme=dark"),
    ] },
    { title: "连着点几种", text: "选中的圆点换成勾，外面隔一圈再描边。再点一次就取消", cols: 4, frames: [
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
  "05": { title: "看图时取色", text: "移动时只跟一张小牌子，点一下才停住展开。按 Esc 先收起牌子，再按一次放下吸管，图的位置和大小都不变", cols: 2, frames: [
    seer("吸瞳色，日间", "点一下停住：同色张数、几张小图、复制和找同色", "view=g01&at=0.62,0.455"),
    seer("吸灯光，夜间", "同样的牌子", "view=night-window&at=0.17,0.36&theme=dark"),
    seer("移动时，日间", "只有色样、色号和张数", "view=g01&live=0.383,0.455"),
    seer("复制以后，夜间", "按钮原处变成已复制，牌子留着", "view=night-window&at=0.72,0.2&copied=1&theme=dark"),
  ] },
  "06": { title: "最窄的窗口，640 × 480", text: "顶栏下面一条写明在找什么，每种颜色带叉，旁边是清空和微调，始终只有一行", cols: 2, frames: [
    small("收起", "日间，一行里去掉一种或全部清空", "insp=0&panel=0"),
    small("展开微调", "日间，画作往下让，不被盖住", "insp=0"),
    small("收起，选满六种", "夜间，只留颜色，仍是一行", "insp=0&panel=0&colors=灰紫,樱粉,灰粉,+暖黄,+天蓝,+蓝&theme=dark"),
    small("展开微调", "夜间，正在调纸白", "insp=0&colors=纸白,蓝&tol=1&theme=dark"),
  ] },
  "07": { title: "第一轮与第二轮", text: "左边是上一轮的方案 2，右边是这一轮，都是同样大小的实际界面", sections: [
    { title: "1　灰调好点，常用色一看就能按", text: "灰调从 18 像素加到 44 像素；常用色从刻度字变成按钮，多了灰粉和冷灰", cols: 2, frames: [
      old("灰调只有一窄条，色名像刻度", "v1-ruler", 834, 167.5), now(ruler("", "灰调和鲜艳差不多高，下面一排颜料按钮", "colors=&hover=灰粉", { w: 834 })),
    ] },
    { title: "2　同时有、任选其一，各放一个托盘", text: "不再用连线表示关系，挨着的颜色不会被看成一组", cols: 2, frames: [
      old("挨着的两框头上连着“任一”，和、或要自己猜能不能点", "v1-ruler", 834, 167.5), now(ruler("", "想改成任选其一，点虚线格放进去", "colors=暖黄,+蓝,+青&cur=0", { w: 834 })),
    ] },
    { title: "3　黑白灰换档看得出，拖框边和按钮是一回事", text: "左边一对是很接近和同色系，右边一对也是", cols: 4, frames: [
      old("很接近", "v1-grey-0", 271, 167.5), old("同色系", "v1-grey-2", 271, 167.5), now(grey("", "很接近", "colors=墨黑&tol=0", { w: 539 })), now(grey("", "同色系", "colors=墨黑&tol=2", { w: 539 })),
    ] },
    { title: "4　哪种颜色图多，一眼看得出", text: "柱子加高，用自己的颜色；指到哪里就写几张，几乎没有图的地方没有柱子", cols: 2, frames: [
      old("浅墨细线，像装饰", "v1-near", 834, 167.5), now(ruler("", "指着天蓝：亮起来的一段就是会找的范围", "colors=蓝&hover=天蓝", { w: 834 })),
    ] },
    { title: "5　看图时取色", text: "上一轮的吸管只能在图库里吸缩略图", cols: 2, frames: [
      { title: "第一轮", text: "", none: "没有", w: 400, h: 600 }, now({ text: "就近弹出，不挡住正在看的地方", query: "insp=0&side=0&view=g01&at=0.62,0.455", w: 1268, h: 600 }),
    ] },
    { title: "6　点圆点前先说有几张", text: "单击颜料还是复制，两轮都没动。圆点改为对着自己那一段颜料", cols: 4, frames: [
      old("五个圆点靠右排，不说有几张", "v1-card", 336, 156), now(card("", "指着就说有几张", "sel=night-window&dot=3")), now(card("", "点几种就叠几种", "sel=night-window&find=0,2")), now(card("", "点颜料照旧复制", "sel=night-window&look=2&copied=2")),
    ] },
    { title: "窄窗里直接删", text: "条带原来 44 像素高，现在 40 像素，还多了删和清空", cols: 2, frames: [
      old("只写条件，想删要先展开", "v1-narrow", 640, 300), now(small("", "每种带叉，还有清空和微调", "insp=0&panel=0&sel=night-window&colors=暖黄,+蓝,+青", 300)),
    ] },
  ] },
};
const b = BOARDS[new URLSearchParams(location.search).get("b") ?? "03"];
const body = (f) => f.none ? `<div class="none" style="width:${f.w}px;height:${f.h}px">${f.none}</div>` : f.img ? `<img src="compare/${f.img}.webp" width="${f.w}" height="${f.h}" alt="">` : `<iframe src="index.html?embed&${encodeURI(f.query).replaceAll("+", "%2B").replaceAll("#", "%23")}" width="${f.w}" height="${f.h}"></iframe>`;
/** 只露上面一截：窄窗的高度仍按 480 排，裁掉下面的画作。 */
const cut = (f) => (f.cut < f.h ? `<div class="cut" style="width:${f.w}px;height:${f.cut}px">${body(f)}</div>` : body(f));
const figure = (f) => `<figure><figcaption><b>${f.title}</b>${f.text ?? ""}</figcaption>${cut(f)}</figure>`;
const grid = (s) => `<div class="grid" style="grid-template-columns:repeat(${s.cols},max-content)">${s.frames.map(figure).join("")}</div>`;
document.querySelector("main").innerHTML = `<header><h1>${b.title}</h1><p>${b.text}</p></header>${b.sections ? b.sections.map((s) => `<section><div><h2>${s.title}</h2><p>${s.text}</p></div>${grid(s)}</section>`).join("") : grid(b)}`;
