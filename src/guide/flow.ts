// 新手教程的流程：画师做了什么、主窗口此刻什么样，决定教程条说哪一句、红铅笔圈哪里。纯函数，不碰界面也不碰后端。
// 换个做法、换个顺序做成都算数；没有倒计时，画师不动，话就不换。
import type { GuideStep } from "../bindings/GuideStep";
import type { GuideView } from "../bindings/GuideView";

export const GUIDE_STEPS = ["add", "find", "pin", "shot", "stay"] as const satisfies readonly GuideStep[];

/**
 * 进程里记着的“真的发生过什么”，主窗口关掉也还在（docs/research/v14-guide-window.md 的 Real actions）。
 * 次数只增不减，教程开始时记下起点，之后比大小，晚到的读取不会漏掉先做的事。
 */
export type GuideSignals = {
  /** 有导入还没结束，从点“开始导入”算起，含扫描。 */
  importing: boolean;
  /** 放进了图的导入次数，和最近一次新增的张数。 */
  imports: number;
  imported: number;
  /** 从图库新钉的次数、画师拖动过它的次数、最近钉的那张还在不在桌面上。 */
  pins: number;
  moves: number;
  pinOpen: boolean;
  /** 正在框选；截图钉住、只复制、取消的次数。 */
  capturing: boolean;
  shots: number;
  copies: number;
  cancels: number;
  window: "open" | "minimized" | "closed";
  /** 主窗口真的关掉、又真的打开的次数。 */
  closes: number;
  reopens: number;
};

export const NO_SIGNALS: GuideSignals = {
  importing: false,
  imports: 0,
  imported: 0,
  pins: 0,
  moves: 0,
  pinOpen: false,
  capturing: false,
  shots: 0,
  copies: 0,
  cancels: 0,
  window: "open",
  closes: 0,
  reopens: 0,
};

/** 主窗口此刻的样子，由主窗口自己看（./sight.ts）。 */
export type GuideSight = {
  page: "loading" | "wall" | "viewer" | "dialog" | "away";
  /** 一张图都没有，墙中间摆着导入按钮。 */
  empty: boolean;
  menu: "import" | "picture" | null;
  /** “开始导入”的确认对话框开着。 */
  confirming: boolean;
  palette: boolean;
  /** 调色盘里值得先试的一种颜色。 */
  swatch: { name: string; hex: string } | null;
  /** 查找框里打了字还没按回车。 */
  typing: boolean;
  /** 最近一次生效的查找：第几次、找到几张；没有条件时为 null。 */
  found: { stamp: number; count: number } | null;
  selected: boolean;
  closeToTray: boolean;
  /** 截图快捷键；没设或被别的程序占了时为 null。 */
  captureKey: string | null;
};

export const NO_SIGHT: GuideSight = {
  page: "loading",
  empty: false,
  menu: null,
  confirming: false,
  palette: false,
  swatch: null,
  typing: false,
  found: null,
  selected: false,
  closeToTray: true,
  captureKey: "F1",
};

/** 红铅笔能圈的地方，都在主窗口里；右下角的图标拿不到位置，只用文字说。 */
export type GuideTarget =
  | "import"
  | "importEmpty"
  | "importFiles"
  | "importStart"
  | "palette"
  | "swatch"
  | "clear"
  | "picture"
  | "pinWhole"
  | "close"
  | "back"
  | "browse"
  | "settings";

/** 教程条上的按钮。 */
export type GuideAction = "samples" | "back" | "placed" | "understood" | "finish";

export type SceneId =
  | "add"
  | "addMore"
  | "addMenu"
  | "addStart"
  | "addBusy"
  | "find"
  | "findColor"
  | "findEnter"
  | "findNone"
  | "pinPick"
  | "pinKey"
  | "pinMenu"
  | "pinMove"
  | "shot"
  | "shotNoKey"
  | "shotSelecting"
  | "stayAsk"
  | "stayClose"
  | "stayOpen"
  | "stayQuit"
  | "endAsk"
  | "noPictures"
  | "windowClosed"
  | "windowMinimized"
  | "awayViewer"
  | "awayDialog"
  | "awayPage"
  | "practiced"
  | "ended"
  | "endedPart"
  | "waiting";

export type Scene = {
  id: SceneId;
  /** 教程条上标的是哪一件。 */
  step: GuideStep;
  ring?: GuideTarget;
  /** 写在红圈旁边的短句。 */
  tag?: "closeKeepsPins";
  /** 画在教程条右边的按键，点它和按下一样。 */
  key?: "pin" | "capture";
  actions?: readonly GuideAction[];
  swatch?: { name: string; hex: string };
  /** 走完了：不再出“跳过这步”。 */
  end?: boolean;
};

export type NoteId =
  | "added"
  | "samplesAdded"
  | "found"
  | "pinned"
  | "pinnedEarly"
  | "shot"
  | "reopened"
  | "resumed"
  | "pinClosed"
  | "copied"
  | "cancelled"
  | "wrongKey";
export type Note = { id: NoteId; kind: "done" | "back" | "oops"; count?: number; key?: string };

/** 一次教程：从打开教程条到收起。进度存在后端，这里只放这一程的记忆。 */
export type Course = {
  /** 单独练的那一步；走整套时为 null。 */
  practice: GuideStep | null;
  base: GuideSignals;
  /** 开始时已经有的查找不算。 */
  baseFound: number;
  /** 上一次看到的信号，用来认出刚取消、刚复制、刚关掉钉图。 */
  last: GuideSignals;
  /** 点过“用示例图”：图进来以后，放图这一步记成跳过，没有自己放过。 */
  samples: boolean;
  /** 画师说钉图放在这里就行。 */
  placed: boolean;
  /** 两项设置已经问过。 */
  asked: boolean;
  /** 说明了关窗就退出，画师点了知道了。 */
  understood: boolean;
  note: Note | null;
  /** 那句话跟着哪一幕出来的；换到下一幕就收走。 */
  noteScene: SceneId | null;
  practiced: boolean;
};

export type GuideInput = { view: GuideView; signals: GuideSignals; sight: GuideSight };
/** 要写进后端的进度。 */
export type Credit = { kind: "complete" | "skip"; step: GuideStep };

export function startCourse({ view, signals, sight }: GuideInput, practice: GuideStep | null): Course {
  const begun = practice === null && view.steps.some((one) => one.status !== "Pending");
  return {
    practice,
    // 走整套时，教程条出来之前做成的也算；单独练只认从现在起做的。
    base: practice === null ? NO_SIGNALS : signals,
    baseFound: practice === null ? 0 : (sight.found?.stamp ?? 0),
    last: signals,
    samples: false,
    placed: false,
    asked: false,
    understood: false,
    note: begun ? { id: "resumed", kind: "back" } : null,
    noteScene: null,
    practiced: false,
  };
}

const pendingSteps = (view: GuideView) =>
  GUIDE_STEPS.filter((step) => view.steps.find((one) => one.step === step)?.status === "Pending");

/** 现在教哪一步；都走完了给 null。画师先钉了图，就先陪他把图摆好。 */
export function currentStep(course: Course, { view, signals }: GuideInput): GuideStep | null {
  if (course.practice) return course.practiced ? null : course.practice;
  const pending = pendingSteps(view);
  if (pending.includes("pin") && !pending.includes("add") && signals.pins > course.base.pins && signals.pinOpen)
    return "pin";
  return pending[0] ?? null;
}

function achieved(course: Course, { signals, sight }: GuideInput, step: GuideStep): boolean {
  const { base } = course;
  switch (step) {
    case "add":
      return signals.imports > base.imports && !signals.importing;
    case "find":
      return !!sight.found && sight.found.stamp > course.baseFound && sight.found.count > 0;
    case "pin":
      // 没挪就接着截图或关窗，也是钉好了。
      return (
        signals.pins > base.pins &&
        (signals.moves > base.moves || course.placed || signals.shots > base.shots || signals.closes > base.closes)
      );
    case "shot":
      return signals.shots > base.shots;
    case "stay":
      return course.understood || (signals.closes > base.closes && signals.reopens > base.reopens);
  }
}

const doneNote = (course: Course, { signals, sight }: GuideInput, step: GuideStep): Note | null => {
  switch (step) {
    case "add":
      return { id: course.samples ? "samplesAdded" : "added", kind: "done", count: signals.imported };
    case "find":
      return { id: "found", kind: "done", count: sight.found?.count ?? 0 };
    case "pin":
      return { id: "pinned", kind: "done" };
    case "shot":
      return { id: "shot", kind: "done" };
    case "stay":
      return course.understood ? null : { id: "reopened", kind: "done" };
  }
};

/** 有新消息时往前走一格：认出做成的事、刚出的岔子。返回新的一程和要写进后端的进度。 */
export function advance(course: Course, input: GuideInput): { course: Course; credits: Credit[] } {
  const { view, signals } = input;
  const next: Course = { ...course, last: signals };
  const credits: Credit[] = [];
  const waiting = course.practice ? (course.practiced ? [] : [course.practice]) : pendingSteps(view);
  const at = currentStep(course, input);
  for (const step of waiting) {
    if (!achieved(course, input, step)) continue;
    credits.push({ kind: step === "add" && course.samples ? "skip" : "complete", step });
    if (course.practice) next.practiced = true;
    next.note = doneNote(course, input, step) ?? next.note;
    next.noteScene = null;
  }
  // 还没找图就先钉了一张：跟着画师走，不再回头催他找。
  if (!course.practice && signals.pins > course.last.pins && waiting.includes("find") && !waiting.includes("add")) {
    if (!credits.some((one) => one.step === "find")) credits.push({ kind: "skip", step: "find" });
    if (!credits.some((one) => one.step === "pin")) {
      next.note = { id: "pinnedEarly", kind: "done" };
      next.noteScene = null;
    }
  }
  if (credits.length === 0) {
    const oops: NoteId | null =
      at === "pin" && course.last.pinOpen && !signals.pinOpen && !course.placed
        ? "pinClosed"
        : at === "shot" && signals.copies > course.last.copies
          ? "copied"
          : at === "shot" && signals.cancels > course.last.cancels
            ? "cancelled"
            : null;
    if (oops) {
      next.note = { id: oops, kind: "oops" };
      next.noteScene = null;
    }
  }
  return { course: next, credits };
}

/** 图库窗口不在眼前，而这一步要用它。 */
function summon(signals: GuideSignals, step: GuideStep): Scene | null {
  if (signals.window === "closed") return { id: "windowClosed", step };
  if (signals.window === "minimized") return { id: "windowMinimized", step };
  return null;
}

/** 在别的页面上。 */
function away(sight: GuideSight, step: GuideStep): Scene | null {
  if (sight.page === "loading") return { id: "waiting", step };
  if (sight.page === "viewer") return { id: "awayViewer", step, ring: "back", actions: ["back"] };
  if (sight.page === "dialog") return { id: "awayDialog", step, actions: ["back"] };
  if (sight.page === "away") return { id: "awayPage", step, ring: "browse", actions: ["back"] };
  return null;
}

/** 选中了一张（或点开了大图）：不管走到哪，都能接着钉。 */
const pinKey = (sight: GuideSight): Scene | null =>
  sight.menu === "picture"
    ? { id: "pinMenu", step: "pin", ring: "pinWhole" }
    : sight.page === "viewer" || (sight.page === "wall" && sight.selected)
      ? { id: "pinKey", step: "pin", key: "pin" }
      : null;

const SCENES: Record<GuideStep, (course: Course, input: GuideInput) => Scene> = {
  add(_, { signals, sight }) {
    // 从确认到图出现之间，不再叫人导入一次。
    if (signals.importing) return { id: "addBusy", step: "add" };
    const gone = summon(signals, "add");
    if (gone) return gone;
    if (sight.confirming) return { id: "addStart", step: "add", ring: "importStart" };
    if (sight.menu === "import") return { id: "addMenu", step: "add", ring: "importFiles" };
    return (
      away(sight, "add") ?? {
        id: sight.empty ? "add" : "addMore",
        step: "add",
        ring: sight.empty ? "importEmpty" : "import",
        actions: ["samples"],
      }
    );
  },
  find(course, { signals, sight }) {
    const gone = summon(signals, "find");
    if (gone) return gone;
    const early = course.practice === null ? pinKey(sight) : null;
    if (early) return early;
    if (sight.page === "wall" && sight.empty) return { id: "noPictures", step: "find", actions: ["samples"] };
    const elsewhere = away(sight, "find");
    if (elsewhere) return elsewhere;
    if (sight.found?.count === 0) return { id: "findNone", step: "find", ring: "clear" };
    if (sight.typing) return { id: "findEnter", step: "find" };
    if (sight.palette)
      return { id: "findColor", step: "find", ...(sight.swatch && { ring: "swatch", swatch: sight.swatch }) };
    return { id: "find", step: "find", ring: "palette" };
  },
  pin(course, { signals, sight }) {
    if (signals.pins > course.base.pins && signals.pinOpen) return { id: "pinMove", step: "pin", actions: ["placed"] };
    const gone = summon(signals, "pin");
    if (gone) return gone;
    const chosen = pinKey(sight);
    if (chosen) return chosen;
    if (sight.page === "wall" && sight.empty) return { id: "noPictures", step: "pin", actions: ["samples"] };
    return away(sight, "pin") ?? { id: "pinPick", step: "pin", ring: "picture" };
  },
  shot(_, { signals, sight }) {
    if (signals.capturing) return { id: "shotSelecting", step: "shot" };
    return { id: sight.captureKey ? "shot" : "shotNoKey", step: "shot", key: "capture" };
  },
  stay(course, { signals, sight }) {
    if (signals.window === "closed") return { id: "stayOpen", step: "stay" };
    const gone = summon(signals, "stay");
    if (gone) return gone;
    if (!course.asked) return away(sight, "stay") ?? { id: "stayAsk", step: "stay" };
    // 关窗就退出的人，不叫他点 ×：钉图和教程会一起没了。
    if (!sight.closeToTray) return { id: "stayQuit", step: "stay", actions: ["understood"] };
    return (
      away(sight, "stay") ?? { id: "stayClose", step: "stay", ring: "close", tag: "closeKeepsPins" }
    );
  },
};

/** 现在该说哪一句。 */
export function sceneOf(course: Course, input: GuideInput): Scene {
  const step = currentStep(course, input);
  if (step) return SCENES[step](course, input);
  if (course.practice) return { id: "practiced", step: course.practice, actions: ["finish"], end: true };
  // 自己先关过窗再打开的人，也要问到那两项。
  if (!course.asked) {
    const gone = summon(input.signals, "stay");
    return gone ?? away(input.sight, "stay") ?? { id: "endAsk", step: "stay" };
  }
  const all = input.view.steps.every((one) => one.status === "Completed");
  return { id: all ? "ended" : "endedPart", step: "stay", actions: ["finish"], end: true };
}

/** 那句话跟着出来的第一幕；换到下一幕就收走。界面正在换时先不动。 */
export function settleNote(course: Course, scene: Scene): Course {
  if (!course.note || scene.id === "waiting" || course.noteScene === scene.id) return course;
  if (course.noteScene === null) return { ...course, noteScene: scene.id };
  return { ...course, note: null, noteScene: null };
}
