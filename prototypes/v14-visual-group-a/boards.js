// 截图拼版：每一格都是对照页本身，状态写在网址里。boards.html?b=01
const eyes = "ref=blue-ref&crop=eyes&sel=blue-ref";
const P1 = "方案 1　颜料即入口";
const P2 = "方案 2　标尺与索引";
const mix = "tags=夜景&colors=暖黄,蓝|青&panel";
const card = (title, text, query) => ({ title, text, query: `view=card&${query}`, w: 336, h: 156 });
const BOARDS = {
  "01": { title: P1, text: "夜景里同时找暖黄，和蓝或青。两种颜料湿着接在一起就是任选其一，分开放就是都要有", cols: 1, frames: [
    { title: "日间", query: `plan=1&${mix}`, w: 1440, h: 860 },
    { title: "夜间", query: `plan=1&${mix}&theme=dark`, w: 1440, h: 860 },
  ] },
  "02": { title: P2, text: "同样的条件写成一句话，下面一条色谱尺。框落在哪里就找哪里，框有多宽就找多宽", cols: 1, frames: [
    { title: "日间", query: `plan=2&${mix}`, w: 1440, h: 860 },
    { title: "夜间", query: `plan=2&${mix}&theme=dark`, w: 1440, h: 860 },
  ] },
  "03": { title: "详情面板的色卡，两套手感", text: "同一张图、同一笔颜料，区别只在点下去会发生什么", sections: [
    { title: P1, text: "点颜色就找同色。复制在下面单独挂着的纸签上，中间那段空隙点了没有反应", cols: 4, frames: [
      card("平时", "和现在一样", "plan=1&colors="),
      card("指到", "浮出放大镜，纸签挂下来", "plan=1&colors=&look=2"),
      card("点颜色", "开始找，下面留一道墨线", "plan=1&find=2&look=2"),
      card("点纸签", "只复制这一种", "plan=1&colors=&look=2&copied=2"),
    ] },
    { title: P2, text: "点颜色仍是复制，位置和反应都不变。找同色是下面单独一排，平时就看得见，能连着点几种", cols: 4, frames: [
      card("平时", "多出一排找同色", "plan=2&colors="),
      card("指到", "照旧显示占比和色号", "plan=2&colors=&look=2"),
      card("点颜色", "照旧复制，在原处告诉你", "plan=2&colors=&look=2&copied=2"),
      card("点圆点", "开始找，这里连点了两种", "plan=2&find=0,2"),
    ] },
    { title: "难认的颜色", text: "纯白、浅灰、鲜红、纯黑、灰紫，在日间和夜间的纸上都要看得见边", cols: 4, frames: [
      card("纯白与鲜红", "方案 1", "plan=1&sel=white-rabbit&find=0&look=0"),
      card("纯白与鲜红", "方案 2，夜间", "plan=2&sel=white-rabbit&find=4&theme=dark"),
      card("纯黑", "方案 1，夜间", "plan=1&sel=ink-moon&find=0&look=0&theme=dark"),
      card("灰紫", "方案 2", "plan=2&sel=dusk-mauve&find=0&look=0"),
    ] },
  ] },
  "04": { title: `${P1}，以图搜图`, text: "参考样图夹在查找框最前面。没那么像的图收在画册插袋里，露出一截，一张不少", cols: 1, frames: [
    { title: "收着", text: "只看眼睛这一块，很像 6 张，没那么像 22 张", query: `plan=1&${eyes}`, w: 1440, h: 980 },
    { title: "抽出来以后", text: "点开样图可以换一块看，也可以放宽到比较像", query: `plan=1&${eyes}&refopen&open&theme=dark`, w: 1440, h: 980 },
  ] },
  "05": { title: `${P2}，以图搜图`, text: "参考样图一直放在左边对着看。分界是一条带裁切角线的尺，三档就在线上，滚动时也贴在底边", cols: 1, frames: [
    { title: "收着", text: "没那么像的先露一行小图", query: `plan=2&${eyes}&scroll=400`, w: 1440, h: 860 },
    { title: "展开以后", text: "整张图来比，放宽到比较像", query: "plan=2&ref=blue-ref&sel=blue-ref&sim=1&open&scroll=560&theme=dark", w: 1440, h: 860 },
  ] },
  "06": { title: "临时框出一块，要等一会儿", text: "等的时候墙照常能翻能点，仍按上一次的先后排；取消就回到框之前", cols: 1, frames: [
    { title: P1, text: "一张小条，样图像相纸一样慢慢显出来", query: `plan=1&${eyes}&wait=4&hold`, w: 1440, h: 780 },
    { title: P2, text: "左边写着走到哪一步，读数线扫过框住的那块", query: `plan=2&${eyes}&wait=12&hold&theme=dark`, w: 1440, h: 780 },
  ] },
  "07": { title: "最窄的窗口，640 × 480", text: "左边方案 1，颜色和样图直接放进收起的查找钮；右边方案 2，顶栏下面留一条写明在找什么", cols: 2, frames: [
    { title: "方案 1", text: "按颜色找，日间", query: "plan=1", w: 640, h: 480 },
    { title: "方案 2", text: "按颜色找，日间", query: "plan=2", w: 640, h: 480 },
    { title: "方案 1", text: "以图搜图，夜间", query: `plan=1&${eyes}&theme=dark`, w: 640, h: 480 },
    { title: "方案 2", text: "以图搜图，夜间", query: `plan=2&${eyes}&theme=dark`, w: 640, h: 480 },
    { title: "方案 1", text: "正在读取", query: `plan=1&${eyes}&wait=3&hold`, w: 640, h: 480 },
    { title: "方案 2", text: "正在读取", query: `plan=2&${eyes}&wait=3&hold`, w: 640, h: 480 },
  ] },
  "08": { title: "选颜色的地方，凑近看", text: "三档接近程度：很接近、差不多、同色系。圈和框的大小跟着变", sections: [
    { title: P1, text: "色轮越靠外越鲜艳，竖条管深浅", cols: 2, frames: [
      { title: "日间", text: "差不多", query: `plan=1&${mix}&insp=0&side=0`, w: 900, h: 440 },
      { title: "夜间", text: "同色系，正在调灰紫", query: "plan=1&tags=&colors=墨黑,樱粉|灰紫&tol=2&panel&insp=0&side=0&theme=dark", w: 900, h: 440 },
    ] },
    { title: P2, text: "横着是色相，竖着是深浅，下面一条灰调，右边从白到黑。上沿的浅墨表示图库里有这种颜色", cols: 2, frames: [
      { title: "日间", text: "差不多", query: `plan=2&${mix}&insp=0&side=0`, w: 900, h: 440 },
      { title: "夜间", text: "同色系，正在调灰紫", query: "plan=2&tags=&colors=墨黑,樱粉|灰紫&tol=2&panel&insp=0&side=0&theme=dark", w: 900, h: 440 },
    ] },
  ] },
};
const b = BOARDS[new URLSearchParams(location.search).get("b") ?? "01"];
const figure = (f) => `<figure><figcaption><b>${f.title}</b>${f.text ?? ""}</figcaption><iframe src="index.html?embed&${encodeURI(f.query)}" width="${f.w}" height="${f.h}"></iframe></figure>`;
const grid = (s) => `<div class="grid" style="grid-template-columns:repeat(${s.cols},max-content)">${s.frames.map(figure).join("")}</div>`;
document.querySelector("main").innerHTML = `<header><h1>${b.title}</h1><p>${b.text}</p></header>${b.sections ? b.sections.map((s) => `<section><div><h2>${s.title}</h2><p>${s.text}</p></div>${grid(s)}</section>`).join("") : grid(b)}`;
