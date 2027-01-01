// 教程的流程：看真实界面此刻的样子，决定卡片说什么、红笔圈哪里。不拦任何操作；画师换个做法、换个顺序做成了，也算做成。
import { appWindow, backend, focusApp, signals, startCapture } from "../host/desk";
import { setUi, ui } from "../host/ui";
import { changeGuide, fact, STEPS, type StepId, world } from "../world/store";
import type { Rect } from "./Pencil";

export type Button = { text: string; run: () => void; main?: boolean };
export type Scene = {
  /** 换了一句话才换，用来重画红笔。 */
  id: string;
  say: string;
  more?: string;
  ring?: Rect | null;
  /** 画在卡片里的按键或三步图。 */
  key?: string;
  strip?: boolean;
  swatch?: string;
  /** 庆祝的是哪一件（换个顺序做成时，和进行到的那件不同）。 */
  step?: StepId;
  buttons?: Button[];
  /** 走错了：先说刚才发生了什么。 */
  oops?: string;
  /** 离开后回来，告诉一声从哪里接着。 */
  back?: boolean;
  good?: boolean;
  /** 卡片别挡住这里。 */
  clear?: Rect[];
};

// —— 看真实界面 ——
const page = () => appWindow()?.document ?? null;
const rectOf = (node: Element): Rect => {
  const box = node.getBoundingClientRect();
  return { x: box.left, y: box.top, w: box.width, h: box.height };
};
/** 看得见、没被别的东西盖住的那个元素。 */
function seen(selector: string, pick: (node: HTMLElement) => boolean = () => true): HTMLElement | null {
  const doc = page();
  if (!doc) return null;
  for (const node of doc.querySelectorAll<HTMLElement>(selector)) {
    if (!pick(node)) continue;
    const { x, y, w, h } = rectOf(node);
    if (w < 2 || h < 2) continue;
    const top = doc.elementFromPoint(x + w / 2, y + h / 2);
    if (top && (node.contains(top) || top.contains(node))) return node;
  }
  return null;
}
/** 右下角的“导入完成”也是 role=dialog，只认盖住界面的那种。 */
const DIALOG = "[role=dialog]:not(.k-toast)";
const says = (word: string) => (node: HTMLElement) => node.textContent?.trim().startsWith(word) ?? false;
const areas = (selector: string) => [...(page()?.querySelectorAll(selector) ?? [])].map(rectOf);
const ringOf = (node: Element | null) => (node ? rectOf(node) : null);

// —— 此刻的一点记忆（刷新就忘） ——
type Passing = {
  cheer: { step: StepId; text: string; more?: string; until: number } | null;
  oops: string | null;
  tile: string | null;
  back: boolean;
  backUntil: number | null;
};
export const passing: Passing = { cheer: null, oops: null, tile: null, back: world.guide.status === "on" && world.guide.done.length > 0, backUntil: null };
export const guideOn = () => world.guide.status === "on" && !world.guide.finale;
function cheer(step: StepId, text: string, more?: string, ms = 1900) {
  passing.cheer = { step, text, more, until: performance.now() + ms };
  passing.oops = null;
  passing.back = false;
}
/** 某一步做成了：记下来，停一小会儿再往下走。 */
function finish(step: StepId, text: string, more?: string, ms?: number) {
  if (!guideOn()) return;
  if (world.guide.done.includes(step) && world.guide.step !== step) return;
  cheer(step, text, more, ms);
  changeGuide((guide) => ({ done: [...new Set([...guide.done, step])], passed: guide.passed.filter((one) => one !== step) }));
}
export function goOn() {
  const { done, passed, step } = world.guide;
  // 找图做完，把颜色面板收回去，图片墙恢复原样。
  if (step === "find" && seen(".ruler-panel")) paletteButton()?.click();
  passing.cheer = null;
  passing.oops = null;
  passing.back = false;
  const rest = [...STEPS.slice(STEPS.indexOf(step)), ...STEPS].find((one) => !done.includes(one) && !passed.includes(one));
  if (rest) {
    if (rest !== step) changeGuide({ step: rest });
  } else changeGuide({ finale: true });
}
export function skipStep() {
  const { step } = world.guide;
  changeGuide((guide) => ({ passed: [...new Set([...guide.passed, step])] }));
  goOn();
  focusApp();
}
export function leave() {
  passing.cheer = null;
  ensureLibrary();
  changeGuide({ status: "off", finale: false, farewell: true, left: true });
  focusApp();
}
/** 点错了“退出教程”：回到刚才那一步，什么都没丢。 */
const comeBack = () => changeGuide({ status: "on", farewell: false, left: false });
export function ensureLibrary(parent?: string) {
  if (!world.libraries.length) backend.createLibrary(parent ?? "C:\\Users\\画师\\Pictures", "Kinshoko");
}
export function begin(step?: StepId) {
  ensureLibrary();
  passing.cheer = null;
  passing.oops = null;
  passing.back = false;
  const reset = step
    ? { done: world.guide.done.filter((one) => one !== step), passed: world.guide.passed.filter((one) => one !== step) }
    : { done: [], passed: [] };
  changeGuide({ status: "on", finale: false, farewell: false, left: false, facts: {}, step: step ?? "add", ...reset });
  closeDialogs();
  focusApp();
}
/** 从哪一步接着做。 */
export function resume() {
  const { done } = world.guide;
  const next = STEPS.find((one) => !done.includes(one));
  passing.back = true;
  changeGuide({ status: "on", finale: false, farewell: false, left: false, passed: [], facts: {}, step: next ?? "add" });
  closeDialogs();
  focusApp();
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

const pinDone = () => finish("pin", "它会一直浮在最上面", "看完了，点一下它再按 Esc，就关掉了", 3200);

// —— 画师做了什么 ——
signals.saw = (what, id) => {
  if (!guideOn()) return;
  const { step, facts } = world.guide;
  passing.oops = null;
  if (what !== "cleared") passing.back = false;
  if (what === "imported") {
    if (!world.guide.done.includes("add")) {
      const n = world.pictures.filter((one) => !one.deletedAt).length;
      finish("add", `${n} 张图进来了`, "原来的文件没有动，图库里存的是复制的一份");
    }
  } else if (what === "colored") fact({ colored: true, typed: false });
  else if (what === "typed") fact({ typed: true });
  else if (what === "cleared") {
    if (step === "find" && (facts.colored || facts.typed)) finish("find", "所有图都回来了", "找图只是筛一下，不会删图");
    if (facts.colored || facts.typed) fact({ colored: false, typed: false });
  } else if (what === "pinned" && id) fact({ pinned: id });
  else if (what === "moved") {
    if (facts.pinned) fact({ moved: true });
    // 拖过了还占着小半个屏幕，就顺手教一下缩放。
    const mine = world.pins.find((one) => one.id === (facts.pinned ?? id));
    const big = mine && mine.w * mine.scale * mine.h * mine.scale > innerWidth * innerHeight * 0.1;
    if (!world.guide.done.includes("pin") && !(big && step === "pin")) pinDone();
  } else if (what === "captureStarted") {
    // 没理会“缩小一点”就去截图了：钉图这件已经会了。
    if (step === "pin" && facts.moved) pinDone();
  } else if (what === "closedPin") {
    if (step === "pin" && facts.pinned === id && !facts.moved) {
      fact({ pinned: undefined });
      passing.oops = "刚才把钉图关掉了";
    }
  } else if (what === "shot") {
    fact({ shot: id });
    finish("shot", "截好了，也钉住了", "和钉图一样：能拖、能缩放，按 Esc 关掉", 2800);
  } else if (what === "copied") passing.oops = "刚才点的是复制";
  else if (what === "captureCancelled" && step === "shot") passing.oops = "刚才取消了";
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
    passing.oops = scene.key === "P" ? "中文输入法接走了这个键，按一下 Shift 切到英文" : null;
  } else if (event.key.toLowerCase() !== scene.key.toLowerCase()) {
    const name = event.key === " " ? "空格" : event.key.startsWith("Arrow") ? "方向键" : event.key.length === 1 ? event.key.toUpperCase() : event.key;
    passing.oops = `你按的是 ${name}`;
  }
  wake();
}

// —— 每一步此刻该说什么 ——
const busy = () => seen(".k-task-cards [role=progressbar]") !== null;
function elsewhere(): Scene | null {
  const back: Button = { text: "带我回去", run: backToWall, main: true };
  if (seen(".viewer-bar")) return { id: "away-viewer", say: "这里是看大图的地方", more: "教程在图片墙上接着做", ring: ringOf(seen(".viewer-back")), buttons: [back] };
  if (seen(DIALOG)) return { id: "away-dialog", say: "先把这个窗口关掉", more: "教程在后面接着做", buttons: [back] };
  const section = seen(".rail-btn[data-section=browse]");
  if (section && !section.classList.contains("is-active") && !seen(".wall"))
    return { id: "away-section", say: "图都在这里", more: "点它，回到图片墙", ring: ringOf(section), buttons: [back] };
  return null;
}

function add(): Scene {
  const start = seen("[role=dialog] button", says("开始导入"));
  if (start) return { id: "add-start", say: "点“开始导入”", more: "图会复制一份进图库，原来的不动", ring: ringOf(start), clear: areas(DIALOG) };
  const row = seen("[role=menuitem]", says("图片"));
  if (row) return { id: "add-menu", say: "点“图片”，挑几张", more: "想把一整个文件夹放进来，就点“文件夹”", ring: ringOf(row), clear: areas("[role=menu]") };
  if (busy()) return { id: "add-busy", say: "正在放进来…" };
  return (
    elsewhere() ?? {
      id: "add",
      say: "先放几张你的图进来",
      more: "点红圈里的“导入”。把图直接拖进窗口也行",
      ring: ringOf(seen(".k-import")),
      buttons: [{ text: "手边没图，用示例图", run: () => backend.addSamples() }],
    }
  );
}

// 窗口很窄时，查找框收成两个按钮，清除变成颜色面板里的“清空”。
const paletteButton = () => seen(".color-btn") ?? seen(".search-find.is-color");
const live = () => world.pictures.filter((one) => !one.deletedAt).length;
function find(): Scene {
  const { facts } = world.guide;
  if (live() < 6 && !facts.few)
    return {
      id: "find-few",
      say: "图还少，借 12 张示例图练习？",
      more: "放在单独的“示例图”文件夹里，学完能一起移走",
      buttons: [
        { text: "借来用", main: true, run: () => (fact({ few: true }), backend.addSamples()) },
        { text: "不用", run: () => fact({ few: true }) },
      ],
    };
  const cross = seen(".search-clear");
  const clear = cross ?? seen(".ruler-panel button", says("清空"));
  const undo = cross || !clear ? "点 ×" : "点“清空”";
  const count = Number(page()?.querySelector(".result-count")?.textContent?.match(/\d+/)?.[0] ?? Number.NaN);
  if (facts.colored || facts.typed) {
    if (count === 0) return { id: "find-none", say: "没有对得上的图", more: facts.colored ? `换一个颜色，或者${undo}重来` : `${undo}清掉，换个词试试`, ring: ringOf(clear) };
    return {
      id: "find-clear",
      say: Number.isNaN(count) ? "只剩对得上的图了" : `找到 ${count} 张，别的先藏起来了`,
      more: `看完${undo}，所有图就都回来`,
      ring: ringOf(clear ?? seen(".search-find")),
    };
  }
  const doc = page();
  const presets = [...(doc?.querySelectorAll<HTMLElement>(".preset") ?? [])]
    .filter((node) => node.getBoundingClientRect().height > 2)
    .map((node) => ({ node, name: node.getAttribute("aria-label")?.split("，")[0] ?? "", n: Number(node.getAttribute("aria-label")?.match(/\d+/)?.[0] ?? 0) }));
  if (presets.length && seen(".ruler-panel")) {
    // 圈一个真能筛出几张、又不会全都留下的颜色。
    const best = presets.filter((one) => one.n >= 1 && one.n <= Math.max(1, live() * 0.5)).sort((a, b) => Number(vivid(b.name)) - Number(vivid(a.name)) || Math.abs(a.n - 4) - Math.abs(b.n - 4))[0];
    return {
      id: "find-color",
      say: best ? `点一下“${best.name}”` : "点一种颜色",
      more: "只留下画里有这个颜色的图。点别的颜色也行",
      swatch: best?.node.dataset.hex,
      ring: ringOf(best?.node ?? null),
    };
  }
  return (
    elsewhere() ?? {
      id: "find",
      say: "想找某张图，可以按颜色找",
      more: "点调色盘。记得图名，就在左边打字再按回车",
      ring: ringOf(paletteButton()),
    }
  );
}
const vivid = (name: string) => !["纸白", "墨黑", "冷灰", "灰粉", "灰紫"].includes(name);

function tile() {
  const doc = page();
  const view = doc?.defaultView;
  if (!doc || !view) return null;
  const wall = doc.querySelector(".wall")?.getBoundingClientRect();
  if (!wall) return null;
  const fits = [...doc.querySelectorAll<HTMLElement>(".card[data-id]")].filter((node) => {
    const { x, y, w, h } = rectOf(node);
    return y >= wall.top && y + Math.min(h, 120) <= wall.bottom && seenAt(doc, x + w / 2, y + Math.min(h, 120) / 2, node);
  });
  const kept = fits.find((node) => node.dataset.id === passing.tile);
  // 挑靠左上、不太高的一张，给右边的卡片留位置。
  const best = kept ?? fits.sort((a, b) => a.offsetHeight - b.offsetHeight || a.offsetLeft - b.offsetLeft)[0] ?? null;
  passing.tile = best?.dataset.id ?? null;
  return best;
}
const seenAt = (doc: Document, x: number, y: number, node: Element) => {
  const top = doc.elementFromPoint(x, y);
  return top !== null && node.contains(top);
};
function pin(): Scene {
  const { facts } = world.guide;
  const mine = world.pins.find((one) => one.id === facts.pinned);
  if (mine && world.pinsHidden) return { id: "pin-hidden", say: "钉图收起来了，按 F4 放回来", key: "F4" };
  if (mine && !facts.moved) return { id: "pin-move", say: "它浮起来了，拖到画旁边", more: "按住图就能拖" };
  if (mine)
    return {
      id: "pin-size",
      say: "有点大？指着它，滚轮往下滚",
      more: "往上滚是放大",
      buttons: [{ text: "这么大正好", main: true, run: pinDone }],
    };
  const away = elsewhere();
  if (away) return away;
  const row = seen("[role=menuitem]", says("钉住整图"));
  if (row) return { id: "pin-menu", say: "点“钉住整图”也可以", ring: ringOf(row) };
  const chosen = page()?.querySelector<HTMLElement>(".card[aria-selected=true]");
  if (chosen) {
    const visible = seen(".card[aria-selected=true]");
    return {
      id: "pin-key",
      say: "选好了，按键盘上的 P",
      more: "或者右键图片，点“钉住整图”",
      key: "P",
      ring: ringOf(visible),
    };
  }
  const one = tile();
  if (!one) return { id: "pin-empty", say: "图库里还没有图", buttons: [{ text: "用示例图", main: true, run: () => backend.addSamples() }] };
  return { id: "pin", say: "点一张画画时想看的图", more: "随便哪张都行，点一下选中", ring: ringOf(one) };
}

function shot(): Scene {
  const button = seen(".rail-btn[data-section=captures]");
  const frameIt = seen("button", says("框选屏幕"));
  if (frameIt) return { id: "shot-button", say: "点“框选屏幕”，和按 F1 一样", strip: true, ring: ringOf(frameIt) };
  return {
    id: "shot",
    say: "看到什么都能截：按 F1",
    more: "笔记本没反应的话，按住 Fn 再按 F1",
    strip: true,
    key: "F1",
    buttons: [{ text: "按了没反应，用鼠标截", run: () => (button ? button.click() : startCapture()) }],
  };
}

function stay(): Scene {
  const { facts } = world.guide;
  const row = (word: string) => seen(".k-set-row", (node) => node.textContent?.includes(word) ?? false);
  const startup = row("开机启动");
  if (startup || (facts.stayShown && row("新手教程"))) {
    if (!facts.answered && !world.settings.autostart)
      return {
        id: "stay-ask",
        say: "开电脑时，自动启动吗？",
        more: "启动后待在右下角，按 F1 随时能截图",
        ring: ringOf(startup),
        clear: areas(".k-set-row"),
        buttons: [
          { text: "开机启动", main: true, run: () => (setStartup(true), fact({ answered: true })) },
          { text: "不用", run: () => fact({ answered: true }) },
        ],
      };
    if (!facts.stayShown)
      return {
        id: "stay-row",
        say: world.stay ? "关窗后留在右下角，也归这里管" : "好，以后关窗就是退出",
        more: world.stay ? "现在是开着的。不想留，就点一下关掉" : "退出后，钉图和 F1 都不能用",
        ring: ringOf(row("关闭后留在右下角")),
        clear: areas(".k-set-row"),
        buttons: [{ text: "知道了", main: true, run: () => fact({ stayShown: true }) }],
      };
    // 窗口矮的时候这一行在下面，替画师滚到眼前。
    if (!row("新手教程"))
      [...(page()?.querySelectorAll(".k-set-row") ?? [])].find((node) => node.textContent?.includes("新手教程"))?.scrollIntoView({ block: "center" });
    return {
      id: "stay-where",
      say: "想再看教程，也在这一页",
      more: "齿轮，通用，新手教程",
      ring: ringOf(row("新手教程")),
      clear: areas(".k-set-row"),
      buttons: [{ text: "记住了", main: true, run: () => (finish("stay", "五件事都会了", undefined, 10), closeDialogs()) }],
    };
  }
  if (seen(".k-set-page-head")) {
    const general = seen("[role=dialog] button, [role=dialog] [role=tab]", says("通用"));
    return { id: "stay-general", say: "点“通用”", ring: ringOf(general) };
  }
  if ((facts.closed && facts.reopened) || !world.stay)
    return elsewhere() ?? { id: "stay-gear", say: facts.reopened ? "回来了。最后看一眼设置" : "最后看一眼设置", more: "点左下角的齿轮", ring: ringOf(seen(".rail-foot .rail-btn[aria-label='设置']")) };
  return (
    elsewhere() ?? {
      id: "stay",
      say: "点 × 把窗口关掉试试",
      more: "只是收到右下角，钉图和截图照常能用",
      ring: ringOf(seen(".k-win-btn[aria-label='关闭']")),
    }
  );
}
/** 替画师拨真实的开关：看得见是哪一个被拨动了。 */
function setStartup(on: boolean) {
  if (world.settings.autostart !== on) seen(".k-set-row", (node) => node.textContent?.includes("开机启动") ?? false)?.querySelector<HTMLElement>(".k-switch, [role=switch]")?.click();
}

const flows: Record<StepId, () => Scene> = { add, find, pin, shot, stay };
/** 现在该显示的卡片；不在教程里时没有。 */
export function look(): Scene | null {
  const doc = page();
  // 启动画面还没退场、正在选文件时，先不说话。
  if (!doc || !ui.appReady || ui.picker || doc.querySelector(".startup-splash")) return null;
  if (world.guide.status === "off") {
    if (!world.guide.farewell) return null;
    const started = world.guide.done.length + world.guide.passed.length > 0 || world.guide.step !== "add";
    return {
      id: "farewell",
      say: started ? "教程收起来了，以后从齿轮进去" : "新手教程在这里，随时能看",
      more: "设置，通用，新手教程",
      ring: ringOf(seen(".rail-foot .rail-btn[aria-label='设置']")),
      buttons: [
        { text: "知道了", main: true, run: () => changeGuide({ farewell: false }) },
        { text: started ? "接着做" : "现在就学", run: comeBack },
      ],
    };
  }
  if (world.guide.status === "new" && ui.welcome) {
    // 找回了自己的图库，是用过的人：不拉着学，只说教程在哪里。
    if (world.libraries.length) {
      setUi({ welcome: false });
      changeGuide({ status: "off", farewell: true });
      return null;
    }
    return { id: "welcome", clear: areas(".k-toast, .welcome-card"), say: "选一种方式，把图库找回来", buttons: [{ text: "返回", run: () => setUi({ welcome: false }) }] };
  }
  if (!guideOn() || ui.capture) return null;
  if (passing.cheer) {
    if (performance.now() < passing.cheer.until) return { id: `cheer-${passing.cheer.step}`, say: passing.cheer.text, more: passing.cheer.more, good: true, step: passing.cheer.step };
    goOn();
    if (!guideOn()) return null;
  }
  // 已经做成的步骤不再停留（刷新时正好在庆祝）。
  if (world.guide.done.includes(world.guide.step)) {
    goOn();
    if (!guideOn()) return null;
  }
  const scene = flows[world.guide.step]();
  scene.clear = [...(scene.clear ?? []), ...areas(".k-toast")];
  if (passing.oops) return { ...scene, oops: passing.oops };
  // “接着上次的做”说一会儿就够了。
  if (passing.back) {
    passing.backUntil ??= performance.now() + 7000;
    if (performance.now() < passing.backUntil) return { ...scene, back: true };
    passing.back = false;
    passing.backUntil = null;
  }
  return scene;
}
