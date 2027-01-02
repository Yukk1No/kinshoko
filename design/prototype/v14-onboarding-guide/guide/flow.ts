// 教程的流程：看真实界面此刻的样子，决定教程条说什么、红笔圈哪里。不拦任何操作；画师换个做法、换个顺序做成了，也算做成。
// 规矩：只有画师动了手，教程条才换内容。没有倒计时，也不替画师点、不替画师挪任何看得见的东西。
import { appWindow, backend, bridge, captureWindow, focusApp, openApp, signals, startCapture, tidy } from "../host/desk";
import { barBox, frameOf, onBar, setUi, ui } from "../host/ui";
import { changeGuide, fact, STEPS, type StepId, world } from "../world/store";
import type { Rect } from "./Pencil";

export type Button = { text: string; run: () => void; main?: boolean };
export type Scene = {
  /** 换了一句话才换，用来重画红笔。 */
  id: string;
  say: string;
  more?: string;
  /** 红笔圈的地方，按整块屏幕算。 */
  ring?: Rect | null;
  /** 画在教程条右边的按键。手里拿着笔、不想换手的人直接点它也行。 */
  key?: string;
  press?: () => void;
  /** 写在红圈旁边的短话：眼睛已经看到目标了，不用再回头看教程条。 */
  tag?: string;
  /** 只在目标旁边写一句，不出教程条。 */
  quiet?: boolean;
  swatch?: string;
  buttons?: Button[];
  /** 走错了：先说刚才发生了什么。 */
  oops?: string;
  /** 刚做成了什么，或者离开后回来从哪里接着。 */
  note?: string;
  noteKind?: "done" | "back";
  /** 画师先做了后面那件时，教程条上亮的是正在做的这件。 */
  as?: StepId;
  /** 没有要接着做的了：不再出“跳过这件”。 */
  end?: boolean;
};

// —— 看真实界面 ——
const page = () => appWindow()?.document ?? null;
/** 主窗口在眼前：开着，也没有被绘画软件盖住。 */
export const inView = () => world.window === "open" && !(ui.front === "paint" && ui.paint === "open");
const local = (node: Element): Rect => {
  const box = node.getBoundingClientRect();
  return { x: box.left, y: box.top, w: box.width, h: box.height };
};
/** 换算成屏幕上的位置。 */
const rectOf = (node: Element): Rect => {
  const box = local(node);
  if (node.ownerDocument === document) return box;
  const frame = frameOf();
  return { ...box, x: box.x + frame.x, y: box.y + frame.y };
};
/** 看得见、没被别的东西盖住的那个元素。 */
function seen(selector: string, pick: (node: HTMLElement) => boolean = () => true): HTMLElement | null {
  const doc = page();
  if (!doc) return null;
  for (const node of doc.querySelectorAll<HTMLElement>(selector)) {
    if (!pick(node)) continue;
    const { x, y, w, h } = local(node);
    if (w < 2 || h < 2) continue;
    const top = doc.elementFromPoint(x + w / 2, y + h / 2);
    if (top && (node.contains(top) || top.contains(node))) return node;
  }
  return null;
}
/** 右下角的“导入完成”也是 role=dialog，只认盖住界面的那种。 */
const DIALOG = "[role=dialog]:not(.k-toast)";
const says = (word: string) => (node: HTMLElement) => node.textContent?.trim().startsWith(word) ?? false;
/** 被教程条压住的那一截不圈进去。 */
const ringOf = (node: Element | null) => {
  const ring = node && rectOf(node);
  if (!ring || !barShown()) return ring;
  const bar = barBox();
  const aside = ring.x > bar.x + bar.w || ring.x + ring.w < bar.x || ring.y + ring.h < bar.y - 12 || ring.y > bar.y - 40;
  return aside ? ring : { ...ring, h: bar.y - 12 - ring.y };
};
/** 有弹出的窗口盖在主界面上：钉图给它让开。 */
export const dialogOpen = () => inView() && seen(DIALOG) !== null;

// —— 此刻的一点记忆（刷新就忘） ——
type Passing = {
  note: { text: string; kind: "done" | "back"; until: string | null } | null;
  oops: string | null;
  tile: string | null;
  /** 从什么时候起停在别的页面上；刚点开的那一下不催。 */
  awaySince: number | null;
  dragging: boolean;
};
export const passing: Passing = {
  note: world.guide.status === "on" && (world.guide.done.length > 0 || world.guide.step !== "add") ? { text: "接着上次的做", kind: "back", until: null } : null,
  oops: null,
  tile: null,
  awaySince: null,
  dragging: false,
};
// 正看着最后那张小卡时刷新：回到“去画画”那一句，开机启动还能再定。
if (world.guide.finale) changeGuide({ finale: false });
export const guideOn = () => world.guide.status === "on" && !world.guide.finale;
/** 教程条在不在。 */
export const barShown = () => world.running && (guideOn() || (world.guide.status === "new" && ui.welcome));
/** 刚离开教程：在齿轮旁边说一句教程在哪里，不用回答，画师接着做别的就收走。 */
const parting = () => world.running && world.guide.status === "off" && world.guide.farewell;

/** 某一步做成了：记下来，马上接下一步，做成的话写在下一步的头上。 */
function finish(step: StepId, text: string) {
  const { guide } = world;
  // 教程收起来以后自己做成的，也记上，清单上的数对得上记忆。
  const done = [...new Set([...guide.done, step])];
  const passed = guide.passed.filter((one) => one !== step);
  if (!guideOn()) {
    if (guide.status === "off" && !guide.done.includes(step)) changeGuide({ done, passed });
    return;
  }
  passing.note = { text, kind: "done", until: null };
  passing.oops = null;
  if (guide.step !== step) return changeGuide({ done, passed });
  if (guide.solo) return changeGuide({ done, passed, ending: text });
  changeGuide({ done, passed });
  goOn(text);
}
/** 接下一件；都走完了就停在教程条上，画师看完结果自己点“去画画”，不拿整页盖住刚做成的东西。 */
function goOn(text = "") {
  const { done, passed, step } = world.guide;
  const rest = [...STEPS.slice(STEPS.indexOf(step)), ...STEPS].find((one) => !done.includes(one) && !passed.includes(one));
  if (rest) changeGuide({ step: rest });
  else {
    passing.note = null;
    changeGuide({ ending: text || "走完了" });
  }
}
/** 去画画：绘画软件到前面来，图库还开着，在任务栏上。教程条换成最后那张小卡。 */
function toPainting() {
  changeGuide({ finale: true });
  setUi({ front: "paint", paint: "open" });
}
/** 教程到此结束。 */
export function endGuide() {
  passing.note = null;
  passing.oops = null;
  changeGuide({ status: "off", finale: false, left: false, solo: false, ending: null });
}
export function skipStep() {
  const { step } = world.guide;
  passing.oops = null;
  passing.note = null;
  // 图库空着时，找图和钉图都没法做，一次跳过去，不让人连着点两下。
  const skipped: StepId[] = (step === "find" || step === "pin") && !live() ? ["find", "pin"] : [step];
  changeGuide((guide) => ({ passed: [...new Set([...guide.passed, ...skipped.filter((one) => !guide.done.includes(one))])] }));
  goOn();
  focusApp();
}
export function leave() {
  passing.note = null;
  passing.oops = null;
  ensureLibrary();
  const { solo, ending } = world.guide;
  if (solo || ending) {
    endGuide();
    // 没点“去画画”就关掉：不再问别的，只在齿轮旁边说一句以后在哪里。
    if (!solo) changeGuide({ farewell: true });
  }
  else changeGuide({ status: "off", finale: false, farewell: true, left: true });
  focusApp();
}
/** 点错了“收起教程”：回到刚才那一步，什么都没丢。 */
export const comeBack = () => changeGuide({ status: "on", farewell: false, left: false });
let partedAt = 0;
/** 画师做了下一件事，那句话就收走；刚出来的一瞬间不算，免得没看见就没了。 */
export function dismissParting() {
  if (parting() && partedAt && performance.now() - partedAt > 700) changeGuide({ farewell: false });
}
/** 借 12 张示例图。先清掉查找条件：空图库里选过的颜色还留着的话，进来的图会少一半。 */
export function borrow() {
  tidy();
  fact({ colored: false, typed: false });
  backend.addSamples();
}
export function ensureLibrary(parent?: string) {
  if (!world.libraries.length) backend.createLibrary(parent ?? "C:\\Users\\画师\\Pictures", "Kinshoko");
}
function start(step: StepId, edit: Partial<typeof world.guide> = {}) {
  ensureLibrary();
  passing.oops = null;
  changeGuide({ status: "on", finale: false, farewell: false, left: false, solo: false, ending: null, facts: {}, step, ...edit });
  closeDialogs();
  // 上次找到一半的条件先清掉，从全部图片开始找。
  if (step === "find") tidy();
  focusApp();
}
export function begin(step?: StepId) {
  passing.note = null;
  // 单独练一件，原来做过的都还算数，中途关掉也不丢。
  start(step ?? "add", step ? { solo: true } : { done: [], passed: [] });
}
/** 从停下的那一件接着做；那件已经做完，就做它后面还没做的。 */
export function resume() {
  const { done, step, facts } = world.guide;
  const next = [...STEPS.slice(STEPS.indexOf(step)), ...STEPS].find((one) => !done.includes(one));
  passing.note = { text: "接着上次的做", kind: "back", until: null };
  const pinned = world.pins.some((one) => one.id === facts.pinned);
  start(next ?? "add", { passed: [], facts: pinned ? facts : { picked: facts.picked } });
}
function pressEscape() {
  const win = appWindow();
  if (!win) return;
  const target = win.document.activeElement ?? win.document.body;
  target.dispatchEvent(new (win as unknown as typeof globalThis).KeyboardEvent("keydown", { key: "Escape", code: "Escape", bubbles: true, cancelable: true }));
}
export function closeDialogs() {
  seen(`${DIALOG} button[aria-label^='关闭']`)?.click();
}
function backToWall() {
  const viewer = seen(".viewer-back");
  if (viewer) viewer.click();
  else if (seen(DIALOG)) closeDialogs();
  else if (seen("[role=menu]")) pressEscape();
  else seen(".rail-btn[data-section=browse]")?.click();
  focusApp();
}

// —— 画师做了什么 ——
signals.saw = (what, id) => {
  const { step, facts } = world.guide;
  passing.oops = null;
  if (what === "importing") importing = true;
  else if (what === "imported") {
    importing = false;
    const pictures = world.pictures.filter((one) => !one.deletedAt);
    if (pictures.some((one) => !one.sample)) finish("add", `${pictures.length} 张图进来了，以后点上面的“导入”放图`);
    else if (guideOn()) {
      // 借的图不算自己放过，清单上还留着这一件。
      passing.note = { text: "12 张示例图进来了，以后能一次移走", kind: "done", until: null };
      if (step === "add") {
        changeGuide({ passed: [...new Set([...world.guide.passed, step])] });
        goOn();
      }
    }
  } else if (what === "colored") {
    fact({ colored: true, typed: false });
    if (!guideOn()) finish("find", "");
  } else if (what === "typed") {
    fact({ typed: true });
    if (!guideOn()) finish("find", "");
  } else if (what === "cleared") {
    if (facts.colored || facts.typed) fact({ colored: false, typed: false });
  } else if (what === "pinned" && id) {
    if (world.pins.find((one) => one.id === id)?.kind === "reference") {
      fact({ pinned: id, moved: false });
      if (!guideOn()) finish("pin", "");
      else if (!world.guide.solo && (step === "add" || step === "find")) {
        // 画师先钉了图，就跟着他走到钉图，不再催他回头找图。
        const { done, passed } = world.guide;
        const ahead = (["add", "find"] as const).filter((one) => !done.includes(one));
        passing.note = { text: done.includes("find") ? "钉上了" : "钉上了，找图先放一放", kind: "done", until: null };
        changeGuide({ step: "pin", passed: [...new Set([...passed, ...ahead])] });
      }
    }
  } else if (what === "moved") {
    if (facts.pinned) fact({ moved: true });
  } else if (what === "closedPin") {
    passing.note = null;
    if (guideOn() && step === "pin" && facts.pinned === id) {
      fact({ pinned: undefined, moved: false });
      passing.oops = "刚才把钉图关掉了";
    }
  } else if (what === "restored" && id) {
    if (guideOn() && step === "pin") fact({ pinned: id });
  } else if (what === "shot") {
    fact({ shot: id });
    finish("shot", "截好了，也钉住了");
  } else if (what === "copied") {
    if (step === "shot") passing.oops = "刚才点的是复制，图钉在它旁边";
  } else if (what === "captureCancelled" && step === "shot") passing.oops = "刚才取消了";
  else if (what === "pickedNothing" && step === "add") passing.oops = "刚才没有选图";
  // 没开着教程，自己关了又从右下角打开，也算会了。
  else if (what === "opened" && !guideOn() && facts.closed && facts.reopened) finish("stay", "");
  wake();
};
let wake = () => {};
export const onWake = (run: () => void) => {
  wake = run;
};

/** 按错键：只在等一个键的时候提醒。 */
export function wrongKey(event: KeyboardEvent, scene: Scene | null) {
  if (!scene?.key || event.repeat || ["Shift", "Control", "Alt", "Meta", "Escape", "Tab", "CapsLock"].includes(event.key)) return;
  const target = event.target as Element | null;
  if (target?.closest?.("input, textarea")) return;
  if (event.isComposing || event.key === "Process" || event.keyCode === 229) {
    passing.oops = scene.key === "P" ? "输入法接走了这个键，按 Shift 切到英文" : null;
  } else if (event.key.toLowerCase() !== scene.key.toLowerCase()) {
    const name = event.key === " " ? "空格" : event.key.startsWith("Arrow") ? "方向键" : event.key.length === 1 ? event.key.toUpperCase() : event.key;
    passing.oops = `你按的是 ${name}`;
  }
  wake();
}

// —— 每一步此刻该说什么 ——
const live = () => world.pictures.filter((one) => !one.deletedAt).length;
const AWAY_MS = 900;
/** 图库窗口不在眼前，可这一步要用它。 */
function callBack(say: string, tag?: string): Scene {
  const icon = document.querySelector(".d-trayicon");
  if (world.window === "closed")
    return icon
      ? { id: "call-icon", say: "点 Kinshoko 的图标", more: "图库就回来了", ring: ringOf(icon), tag: "点它" }
      : { id: "call-tray", say, more: "它收在任务栏右边的 ^ 里", ring: ringOf(document.querySelector(".d-traybtn")), tag: tag ?? "图库收在这里" };
  return { id: "call-task", say, more: "点任务栏上的 Kinshoko", ring: ringOf(document.querySelector("[aria-label='Kinshoko 窗口']")), tag: tag ?? "图库在这里" };
}
/** 在别的页面上：刚点开时不说话，停下来了再告诉怎么回去。 */
function elsewhere(): Scene | null {
  const found = (): Scene | null => {
    const back: Button = { text: "带我回去", run: backToWall };
    if (seen(".viewer-bar")) return { id: "away-viewer", say: "看完大图，点“返回”接着做", ring: ringOf(seen(".viewer-back")), buttons: [back] };
    if (seen(DIALOG)) return { id: "away-dialog", say: "看完了，点 × 回来接着做", ring: ringOf(seen(`${DIALOG} button[aria-label^='关闭']`)), buttons: [back] };
    const section = seen(".rail-btn[data-section=browse]");
    if (section && !section.classList.contains("is-active") && !seen(".wall")) return { id: "away-section", say: "点这里，回到你的图", ring: ringOf(section), buttons: [back] };
    return null;
  };
  const scene = found();
  if (!scene) {
    passing.awaySince = null;
    return null;
  }
  passing.awaySince ??= performance.now();
  return performance.now() - passing.awaySince > AWAY_MS ? scene : HOLD;
}
/** 界面正在换，先保持原来那句话。 */
export const HOLD: Scene = { id: "hold", say: "" };

/** 从按下“开始导入”算起：进度条要过一会儿才出来，中间别又叫人去导入一次。 */
let importing = false;
const busy = () => importing || seen(".k-task-cards [role=progressbar]") !== null;
function add(): Scene {
  if (!inView()) return callBack("先把图库打开");
  const confirm = seen("[role=dialog] button", says("开始导入"));
  if (confirm) return { id: "add-start", say: "点“开始导入”", more: "复制一份进图库，原来的不动", ring: ringOf(confirm) };
  const row = seen("[role=menuitem]", says("图片"));
  if (row) return { id: "add-menu", say: "点“图片”，挑几张", more: "要放整个文件夹，就点“文件夹”", ring: ringOf(row) };
  if (busy()) return { id: "add-busy", say: "正在放进来" };
  const centre = seen(".library-start-area button, .empty button, .wall-area button", says("导入图片"));
  if (seen("[role=menuitem]", says("新建图库"))) return { id: "add-plus", say: "这个 + 是用来新建图库的", more: "放图点“导入”", ring: ringOf(centre ?? seen(".k-import")) };
  return (
    elsewhere() ?? {
      id: "add",
      say: "先放几张你的图进来",
      more: centre ? "点“导入图片”，或把图拖进窗口" : "点“导入”，或把图拖进窗口",
      ring: ringOf(centre ?? seen(".k-import")),
      buttons: [{ text: "手边没图，用示例图", run: borrow }],
    }
  );
}

const paletteButton = () => seen(".color-btn") ?? seen(".search-find.is-color");
const resultCount = () => Number(page()?.querySelector(".result-count")?.textContent?.match(/\d+/)?.[0] ?? Number.NaN);
function find(): Scene {
  if (!inView()) return callBack("先把图库打开");
  const { facts } = world.guide;
  if (facts.colored || facts.typed) {
    const count = resultCount();
    const shown = Number.isNaN(count) ? (page()?.querySelectorAll(".card[data-id]").length ?? 0) : count;
    const clear = seen(".search-clear") ?? seen(".ruler-panel button", says("清空"));
    if (shown === 0) {
      const wipe = seen("button", says("清空颜色")) ?? clear;
      return facts.colored
        ? { id: "find-none", say: "你的图里没有这种颜色", more: "清空颜色，再挑一种上面有小色峰的", ring: ringOf(wipe) }
        : { id: "find-none", say: "没有对得上的图", more: "清掉，换个词试试", ring: ringOf(clear) };
    }
    finish("find", shown < live() ? `找到 ${shown} 张，别的先藏起来了` : facts.colored ? `${shown} 张都有这种颜色，再点一种会更少` : `找到 ${shown} 张`);
    return HOLD;
  }
  const few: Button[] | undefined = live() < 6 && !world.pictures.some((one) => one.sample) ? [{ text: "加 12 张示例图", run: borrow }] : undefined;
  const presets = [...(page()?.querySelectorAll<HTMLElement>(".preset") ?? [])]
    .filter((node) => node.getBoundingClientRect().height > 2)
    .map((node) => ({ node, name: node.getAttribute("aria-label")?.split("，")[0] ?? "", n: Number(node.getAttribute("aria-label")?.match(/\d+/)?.[0] ?? 0) }));
  if (presets.length && seen(".ruler-panel")) {
    // 圈一个真能筛出几张、又不会全都留下的颜色；圈上了就不换。
    const fits = presets.filter((one) => one.n >= 1 && one.n <= Math.max(1, live() * 0.5));
    const best = fits.sort((a, b) => vivid(b.name) - vivid(a.name) || Math.abs(a.n - 4) - Math.abs(b.n - 4))[0];
    return {
      id: "find-color",
      say: best ? `点一下“${best.name}”` : "点一种颜色",
      more: "只留下有这个颜色的图，点别的也行",
      swatch: best?.node.dataset.hex,
      ring: ringOf(best?.node ?? null),
    };
  }
  // 不用找就看中了一张：接着教他钉，按 P 就走到钉图那一件。
  if (!world.guide.solo && seen(".viewer-bar")) return fromViewer();
  const chosen = !world.guide.solo && page()?.querySelector<HTMLElement>(".card[aria-selected=true]");
  if (chosen && !seen(DIALOG)) {
    if (chosen.dataset.id !== facts.picked) fact({ picked: chosen.dataset.id });
    return { id: "find-pin", as: "pin", say: "看中这张，就按 P 钉在桌面上", more: "点右边的 P 也行。想按颜色找，点调色盘", key: "P", press: pressP, ring: keycap() };
  }
  const typing = seen(".search-field input") as HTMLInputElement | null;
  if (typing?.value.trim()) return { id: "find-enter", say: "按回车，就只留下对得上的图", more: "或者点下面列出来的词" };
  return (
    elsewhere() ?? {
      id: "find",
      say: "按颜色找一张图，点调色盘",
      more: typing ? "记得图名，就在搜索框里打字，再按回车" : "记得图名，就点放大镜打字",
      ring: ringOf(paletteButton()),
      buttons: few,
    }
  );
}
/** 先圈鲜艳的；红和橙排在后面，红铅笔圈在红色上看不清。 */
const vivid = (name: string) => (["纸白", "墨黑", "冷灰", "灰粉", "灰紫"].includes(name) ? 0 : ["朱红", "肤色", "樱粉"].includes(name) ? 1 : 2);

function tile() {
  const doc = page();
  const wall = doc?.querySelector(".wall")?.getBoundingClientRect();
  if (!doc || !wall) return null;
  const fits = [...doc.querySelectorAll<HTMLElement>(".card[data-id]")].filter((node) => {
    const { x, y, w, h } = local(node);
    const part = Math.min(h, 90);
    return y >= wall.top - 2 && y + part <= wall.bottom && seenAt(doc, x + w / 2, y + part / 2, node);
  });
  const kept = fits.find((node) => node.dataset.id === (world.guide.facts.picked ?? passing.tile)) ?? fits.find((node) => node.dataset.id === passing.tile);
  const best = kept ?? fits.sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top || a.offsetLeft - b.offsetLeft)[0] ?? null;
  passing.tile = best?.dataset.id ?? null;
  return best;
}
const seenAt = (doc: Document, x: number, y: number, node: Element) => {
  const top = doc.elementFromPoint(x, y);
  return top !== null && node.contains(top);
};
let reselected = false;
const rectIn = (selector: string) => {
  const node = document.querySelector(selector);
  return node ? rectOf(node) : null;
};
const keycap = () => rectIn(".g-bar .g-key");
const pressP = () => {
  const win = appWindow();
  if (!win) return;
  win.focus();
  const target = win.document.querySelector<HTMLElement>(".card[aria-selected=true]") ?? win.document.body;
  target.dispatchEvent(new (win as unknown as typeof globalThis).KeyboardEvent("keydown", { key: "p", code: "KeyP", bubbles: true, cancelable: true }));
};
/** 点开了大图：大图里按 P 一样能钉，不用先叫他退回去。 */
const fromViewer = (): Scene => ({
  id: "pin-viewer", as: "pin", say: "看中这张，就按 P 钉在桌面上", more: "点右边的 P 也行。想换一张，点左上角的返回", key: "P", press: pressP, ring: keycap(),
});
function pin(): Scene {
  const { facts } = world.guide;
  const mine = world.pins.find((one) => one.id === facts.pinned);
  if (mine && world.pinsHidden) return { id: "pin-hidden", say: "钉图收起来了，按 F4 放回来", key: "F4" };
  if (mine && inView()) {
    // 开着大图也能关窗，不用先退回去。
    const away = seen(".viewer-bar") ? null : elsewhere();
    if (away) return away;
    // 关掉了常驻的人点 × 会整个退出，钉图也没了：改叫他最小化。
    if (!world.stay) return { id: "pin-mini", say: "图浮起来了，把图库最小化看看", more: "现在点 × 会退出，钉图也一起收起", ring: ringOf(seen(".k-win-btn[aria-label='最小化']")) };
    return { id: "pin-close", say: "图浮起来了，关掉图库它也还在", more: "点 × 看看。图库会收到右下角", ring: ringOf(seen(".k-win-btn[aria-label='关闭']")), tag: "关掉图库，图还在" };
  }
  if (mine && facts.moved) {
    finish("pin", "钉好了，它会一直在最上面");
    return HOLD;
  }
  if (mine) {
    const node = document.querySelector(`[data-pin="${mine.id}"]`);
    return { id: "pin-move", say: "按住图，拖到画旁边", more: "滚轮放大缩小，不要了按 Esc", ring: passing.dragging ? null : ringOf(node) };
  }
  if (!inView()) return callBack("把图库打开，挑一张图钉住");
  if (seen(".viewer-bar")) return fromViewer();
  const away = elsewhere();
  if (away) return away;
  const row = seen("[role=menuitem]", says("钉住整图"));
  if (row) return { id: "pin-menu", say: "点“钉住整图”也可以", ring: ringOf(row) };
  const chosen = page()?.querySelector<HTMLElement>(".card[aria-selected=true]");
  if (chosen) {
    if (chosen.dataset.id !== facts.picked) fact({ picked: chosen.dataset.id });
    // 圈的是接下来要按的键；选中的图自己有边框和勾。
    return { id: "pin-key", say: "选好了，按键盘上的 P", more: "点右边的 P 也行，右键图片也能钉", key: "P", press: pressP, ring: keycap() };
  }
  const one = tile();
  // 中途走开再回来：上次选中的那张替画师选回来，接着按 P 就行。
  if (one && passing.note?.kind === "back" && !reselected && facts.picked === one.dataset.id) {
    reselected = true;
    one.click();
    // 键盘也要回到这张图上，不然接着按 P 没反应。
    appWindow()?.focus();
    one.focus({ preventScroll: true });
    return HOLD;
  }
  if (one) return { id: "pin", say: facts.picked === one.dataset.id ? "点一下上次选的这张" : "点一张画画时想看的图", more: "换一张也行，点一下就选中", ring: ringOf(one) };
  const palette = seen(".ruler-panel") && paletteButton();
  if (palette) return { id: "pin-fold", say: "再点调色盘，把它收起来", more: "图在它下面", ring: ringOf(palette) };
  return { id: "pin-scroll", say: "点一张画画时想看的图", more: "换一张也行，点一下就选中" };
}

function shot(): Scene {
  const frameIt = inView() ? seen("button", says("框选屏幕")) : null;
  if (frameIt) return { id: "shot-button", say: "点“框选屏幕”，和按 F1 一样", ring: ringOf(frameIt) };
  return { id: "shot", say: "按 F1，框住屏幕上喜欢的一块", more: "点右边的 F1 也行。没反应就按住 Fn 再按", key: "F1", press: startCapture, ring: keycap() };
}
/** 正在截图：教程条藏着，只在图钉按钮旁边写一句。 */
function capturing(): Scene | null {
  const button = captureWindow()?.document.querySelector(".capture-tools button[aria-label*='钉']");
  if (!button) return null;
  const { x, y, width, height } = button.getBoundingClientRect();
  return width ? { id: "capture-pin", say: "", ring: { x, y, w: width, h: height }, tag: "点图钉，就钉在桌面上", quiet: true } : null;
}

function stay(): Scene {
  const { facts } = world.guide;
  if (!inView()) return callBack("要用图库时，点 ^ 叫它回来", passing.note?.kind === "done" ? "截好了。图库收在这里" : undefined);
  // 开机启动和关窗留不留，都在最后一页问，只问一次。
  if (facts.reopened || !world.stay) {
    finish("stay", facts.reopened ? "图库回来了" : "");
    return HOLD;
  }
  return elsewhere() ?? { id: "stay", say: "点 × 把图库关掉试试", more: "它收到右下角，钉图和截图照常能用", ring: ringOf(seen(".k-win-btn[aria-label='关闭']")) };
}

/** 图库空着：找图、钉图都没东西可练。只说这一件事，不叫人去试颜色。 */
function needPictures(): Scene {
  return (
    elsewhere() ?? {
      id: "no-pictures",
      say: `${world.guide.step === "find" ? "找图" : "钉图"}要先有图，借 12 张来练`,
      more: "以后能一次移走。放自己的图也行",
      // 圈的就是这里说的那个按钮，不再指着图库中间的“导入图片”。
      ring: rectIn(".g-bar .g-btn.is-main"),
      buttons: [{ text: "用示例图", main: true, run: borrow }],
    }
  );
}

/** 单独练完一件后，教程条上第二行写什么。 */
const AFTER: Record<StepId, string> = {
  add: "以后也点上面的“导入”放图",
  find: "别的先藏起来了，清掉条件就都回来",
  pin: "滚轮放大缩小，不要了按 Esc",
  shot: "按住能拖走，不要了按 Esc",
  stay: "平时用不到它，点 × 收着就行",
};
/** 做完了：结果留在眼前，画师看够了自己点。 */
function ended(text: string): Scene {
  const { done, solo, step } = world.guide;
  const all = STEPS.every((one) => done.includes(one));
  if (!solo)
    return {
      id: "end",
      end: true,
      say: all ? "都会了，去画吧" : "先到这里，去画吧",
      more: step === "find" && done.includes("find") ? AFTER.find : world.window === "closed" ? "要用图库，点任务栏右边的 ^，再点它的图标" : "图库留在后面，要用就点任务栏上的它",
      buttons: [{ text: "去画画", main: true, run: toPainting }],
      ...(text !== "走完了" && { note: text, noteKind: "done" }),
    };
  const again: Button = all
    ? {
        text: "再练一件",
        run: () => {
          if (!inView()) openApp();
          bridge.reopenGuide();
        },
      }
    : { text: "接着做别的", run: resume };
  return { id: "end-solo", end: true, say: text.split("，")[0] || "做完了", more: AFTER[step], buttons: [again, { text: "好了", main: true, run: endGuide }] };
}

let oopsAt: { text: string; id: string } | null = null;
const flows: Record<StepId, () => Scene> = { add, find, pin, shot, stay };
/** 现在该说的话；不在教程里时没有。 */
export function look(): Scene | null {
  if (ui.capture) return guideOn() && world.guide.step === "shot" ? capturing() : null;
  if (!barShown() && !parting()) return null;
  const doc = page();
  // 启动画面还没退场、正在选文件时，先不说话。
  if (world.window === "open" && (!doc || !ui.appReady || doc.querySelector(".startup-splash"))) return null;
  if (world.guide.status === "off") {
    // 自己点进设置了，就是知道在哪里了。
    if (inView() && seen(".k-set-page-head")) {
      changeGuide({ farewell: false });
      return null;
    }
    partedAt ||= performance.now();
    return {
      id: "farewell",
      say: "",
      quiet: true,
      tag: "教程在这里，想学就点开",
      ring: inView() ? ringOf(seen(".rail-foot .rail-btn[aria-label='设置']")) : null,
    };
  }
  if (world.guide.status === "new") {
    // 找回了自己的图库，是用过的人：不拉着学，只说教程在哪里。
    if (world.libraries.length) {
      setUi({ welcome: false });
      changeGuide({ status: "off", farewell: true });
      return null;
    }
    if (ui.picker) return { id: "welcome-pick", say: "点原来的图库，再点“选择文件夹”" };
    const open = seen(".welcome-card button, .welcome-card [role=button]", (node) => node.textContent?.includes("打开") ?? false);
    return { id: "welcome", say: "点“打开 Kinshoko 图库”", more: "再选原来的图库文件夹", ring: ringOf(open), buttons: [{ text: "返回", run: () => setUi({ welcome: false }) }] };
  }
  partedAt = 0;
  if (world.guide.ending) return ended(world.guide.ending);
  // 已经做成的步骤不再停留。
  if (!world.guide.solo && world.guide.done.includes(world.guide.step)) {
    goOn();
    if (!guideOn()) return null;
  }
  if (ui.picker) {
    const own = document.querySelector(".d-mine button");
    if (own) return { id: "picking-own", say: "点“选这台电脑里的图”，挑几张", ring: ringOf(own) };
    return { id: "picking", say: ui.picker.mode === "files" ? "挑几张，再点“打开”" : "选好文件夹，再点下面的按钮" };
  }
  const { step } = world.guide;
  const scene: Scene = (step === "find" || step === "pin") && inView() && !live() && !busy() ? needPictures() : flows[step]();
  if (!guideOn()) return null;
  if (scene === HOLD) return HOLD;
  const out = { ...scene };
  if (passing.note) {
    // 做成的那句话跟着接下来的第一幕，画师再动一下就收走。
    passing.note.until ??= scene.id;
    if (passing.note.until === scene.id) Object.assign(out, { note: passing.note.text, noteKind: passing.note.kind });
    else passing.note = null;
  }
  // 走错的那句只跟着当时那一幕，换了画面就收走。
  if (passing.oops) {
    if (oopsAt?.text !== passing.oops) oopsAt = { text: passing.oops, id: scene.id };
    if (oopsAt.id === scene.id) out.oops = passing.oops;
    else passing.oops = null;
  }
  if (!passing.oops) oopsAt = null;
  return out;
}
onBar(barShown);
