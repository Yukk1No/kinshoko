// 新手教程的流程：画师做了什么、主窗口此刻什么样，决定教程卡说哪一句、红铅笔圈哪里。纯函数，不碰界面也不碰后端。
// 换个做法、换个顺序做成都算数；没有倒计时，画师不动，话就不换。
import type { GuideActivity } from "../bindings/GuideActivity";
import type { GuideStep } from "../bindings/GuideStep";
import type { GuideView } from "../bindings/GuideView";

export const GUIDE_STEPS = ["add", "find", "pin", "shot", "stay"] as const satisfies readonly GuideStep[];

/** 一次事也没做过的信号（GuideActivity 由核心记着，主窗口关掉也还在）。 */
export const NO_ACTIVITY: GuideActivity = {
  importing: false,
  added: false,
  importsFinished: 0,
  workspace: { search: "clear", selected: false },
  picked: false,
  found: false,
  pinned: false,
  pins: 0,
  moved: false,
  moves: 0,
  capturesFinished: 0,
  capture: null,
  shot: false,
  closed: false,
  reopened: false,
};

/** 主窗口此刻的样子，由主窗口自己看（./sight.ts）。 */
export type GuideSight = {
  page: "loading" | "wall" | "viewer" | "dialog" | "away";
  /** 一张图都没有，墙中间摆着导入按钮。 */
  empty: boolean;
  /** 墙上真的摆着图；图库还在读的时候两个都是 false。 */
  pictures: boolean;
  menu: "import" | "picture" | null;
  /** “开始导入”的确认对话框开着。 */
  confirming: boolean;
  /** 查找框里打了字还没按回车。 */
  typing: boolean;
  /** 最近一次生效的查找：第几次、找到几张；没有条件时为 null。 */
  found: { stamp: number; count: number } | null;
  selected: boolean;
  closeToTray: boolean;
  autostart: boolean;
  /** 截图快捷键；没设或被别的程序占了时为 null。 */
  captureKey: string | null;
};

export const NO_SIGHT: GuideSight = {
  page: "loading",
  empty: false,
  pictures: false,
  menu: null,
  confirming: false,
  typing: false,
  found: null,
  selected: false,
  closeToTray: true,
  autostart: false,
  captureKey: "F1",
};

/** 红铅笔能圈的地方，都在主窗口里；右下角的图标拿不到位置，只用文字说。 */
export type GuideTarget =
  | "import"
  | "importEmpty"
  | "importFiles"
  | "importStart"
  | "search"
  | "clear"
  | "picture"
  | "pinWhole"
  | "close"
  | "back"
  | "browse"
  | "settings";

/** 教程卡上的按钮。 */
export type GuideAction = "samples" | "back" | "placed" | "asked" | "understood" | "finish";

export type SceneId =
  | "add"
  | "addMore"
  | "addMenu"
  | "addStart"
  | "addBusy"
  | "find"
  | "findEnter"
  | "findNone"
  | "pinPick"
  | "pinKey"
  | "pinMenu"
  | "pinMove"
  | "shot"
  | "shotNoKey"
  | "stayAsk"
  | "stayClose"
  | "stayQuit"
  | "noPictures"
  | "awayPage"
  | "practiced"
  | "ended"
  | "endedPart"
  | "endedSamples"
  /** 别的对话框开着：教程让开，等它关了再接着说。 */
  | "aside"
  /** 界面还没摆好，或图库正在关。 */
  | "waiting";

export type Scene = {
  id: SceneId;
  /** 卡片上标的是哪一件。 */
  step: GuideStep;
  ring?: GuideTarget;
  /** 画在卡片里的按键，点它和按下一样。 */
  key?: "pin" | "capture";
  actions?: readonly GuideAction[];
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
  | "wrongKey"
  | "ime";
export type Note = { id: NoteId; kind: "done" | "back" | "oops"; count?: number; key?: string };

/** 一次教程：从卡片出来到收起。进度存在后端，这里只放这一程的记忆；图库关掉再打开时靠它接上（./memory.ts）。 */
export type Course = {
  /** 单独练的那一步；走整套时为 null。 */
  practice: GuideStep | null;
  /** 开始时已经做过的：单独练时不算数，走整套时从零算起。 */
  base: GuideActivity;
  /** 开始时已经有的查找不算。 */
  baseFound: number;
  /** 上一次看到的信号，用来认出刚取消、刚复制、刚关掉钉图。 */
  last: GuideActivity;
  /** 最近一次钉上时的样子：之后去截图或关窗，就当图已经放好了。 */
  pinnedAt: GuideActivity;
  /** 这一程里见过图库窗口关着。 */
  closed: boolean;
  /** 点过“用示例图”：图进来以后，放图这一步记成跳过，没有自己放过。 */
  samples: boolean;
  /** 点了“用示例图”，那次导入还没完（或还没开始）。 */
  placing: boolean;
  /** 找图已经算做成，张数还没从主窗口传来。 */
  countOwed: boolean;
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

export type GuideInput = { view: GuideView; activity: GuideActivity; sight: GuideSight };
/** 要写进后端的进度。 */
export type Credit = { kind: "complete" | "skip"; step: GuideStep };

export function startCourse({ view, activity, sight }: GuideInput, practice: GuideStep | null): Course {
  const begun = practice === null && view.steps.some((one) => one.status !== "Pending");
  return {
    practice,
    // 走整套时，卡片出来之前做成的也算；单独练只认从现在起做的。
    base: practice === null ? NO_ACTIVITY : activity,
    baseFound: practice === null ? 0 : (sight.found?.stamp ?? 0),
    last: activity,
    pinnedAt: NO_ACTIVITY,
    closed: activity.closed,
    samples: false,
    placing: false,
    countOwed: false,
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

/** 现在教哪一步；都走完了给 null。画师先钉了图，就先陪他把图摆好；自己先关过图库又打开，就当场问那两项设置。 */
export function currentStep(course: Course, { view, activity }: GuideInput): GuideStep | null {
  if (course.practice) return course.practiced ? null : course.practice;
  const pending = pendingSteps(view);
  if (pending.includes("stay") && course.closed && activity.reopened && !course.asked) return "stay";
  if (pending.includes("pin") && !pending.includes("add") && activity.pins > course.base.pins && activity.pinned)
    return "pin";
  return pending[0] ?? null;
}

function achieved(course: Course, { activity, sight }: GuideInput, step: GuideStep): boolean {
  const { base, practice, pinnedAt } = course;
  switch (step) {
    case "add":
      return activity.added && activity.importsFinished > base.importsFinished && !activity.importing;
    case "find":
      // 卡片出来之前、或图库关掉之前找到过，也算。
      return !!foundNow(course, sight) || (practice === null && activity.found);
    case "pin":
      // 没挪就接着截图或关窗，也是放好了。
      return (
        activity.pins > base.pins &&
        (activity.moves > base.moves ||
          course.placed ||
          (activity.capture === "pinned" && activity.capturesFinished > pinnedAt.capturesFinished) ||
          (activity.closed && !pinnedAt.closed))
      );
    case "shot":
      return practice === null
        ? activity.shot
        : activity.capture === "pinned" && activity.capturesFinished > base.capturesFinished;
    case "stay":
      // 两项设置问过、图库也关掉再打开过，才算；先后不论。
      return (
        course.understood ||
        (course.asked && !activity.closed && (practice === null ? activity.reopened : course.closed))
      );
  }
}

const hasPictures = ({ activity, sight }: GuideInput) =>
  sight.page === "wall" && sight.pictures && !activity.importing && !activity.added;

/** 这一程里找到的张数；没找过、没找到都是 0。 */
const foundNow = (course: Course, sight: GuideSight) =>
  sight.found && sight.found.stamp > course.baseFound ? sight.found.count : 0;

const doneNote = (course: Course, { sight }: GuideInput, step: GuideStep): Note | null => {
  switch (step) {
    case "add":
      return { id: course.samples ? "samplesAdded" : "added", kind: "done" };
    case "find":
      // 墙上已经换了条件、数不出来时，不说张数。
      return foundNow(course, sight) ? { id: "found", kind: "done", count: foundNow(course, sight) } : null;
    case "pin":
      return { id: "pinned", kind: "done" };
    case "shot":
      return { id: "shot", kind: "done" };
    case "stay":
      // 早就打开过、刚才只是选了设置的，不说“图库回来了”。
      return course.understood || course.last.reopened ? null : { id: "reopened", kind: "done" };
  }
};

/** 有新消息时往前走一格：认出做成的事、刚出的岔子。返回新的一程和要写进后端的进度。 */
export function advance(course: Course, input: GuideInput): { course: Course; credits: Credit[] } {
  const { view, activity } = input;
  const pinned = activity.pins > course.last.pins;
  const settled =
    !activity.importing && (course.last.importing || activity.importsFinished > course.last.importsFinished);
  const next: Course = {
    ...course,
    last: activity,
    closed: course.closed || activity.closed,
    ...(pinned && { pinnedAt: activity, placed: false }),
    ...(settled && { placing: false }),
  };
  const credits: Credit[] = [];
  const waiting = course.practice ? (course.practiced ? [] : [course.practice]) : pendingSteps(view);
  const at = currentStep(course, input);
  for (const step of waiting) {
    if (!achieved(next, input, step)) continue;
    credits.push({ kind: step === "add" && course.samples ? "skip" : "complete", step });
    if (course.practice) next.practiced = true;
    // 没话可说时不碰原来那句，换幕时它自己会收走。
    const done = doneNote(course, input, step);
    if (done) {
      next.note = done;
      next.noteScene = null;
    }
    if (step === "find") next.countOwed = !foundNow(course, input.sight);
  }
  // 示例图那次导入没放进来：以后自己放的，不算示例。
  if (settled && course.placing && !activity.added) next.samples = false;
  // 找到的消息比张数先到：还在挑图时补上那句，去做别的了就算了。
  if (next.countOwed && credits.length === 0) {
    if (at !== "pin" || input.sight.selected || pinned) next.countOwed = false;
    else if (foundNow(course, input.sight)) {
      next.countOwed = false;
      next.note = doneNote(course, input, "find");
      next.noteScene = null;
    }
  }
  // 还没找图就先钉了一张：跟着画师走，不再回头催他找。
  if (!course.practice && pinned && waiting.includes("find") && !waiting.includes("add")) {
    if (!credits.some((one) => one.step === "find")) credits.push({ kind: "skip", step: "find" });
    if (!credits.some((one) => one.step === "pin")) {
      next.note = { id: "pinnedEarly", kind: "done" };
      next.noteScene = null;
    }
  }
  // 打开的是已经有图的图库：不再叫人导入，直接从找图教起。
  if (!course.practice && waiting[0] === "add" && hasPictures(input) && credits.length === 0)
    credits.push({ kind: "skip", step: "add" });
  if (credits.length === 0) {
    const oops: NoteId | null =
      at === "pin" && course.last.pinned && !activity.pinned
        ? "pinClosed"
        : at === "shot" && activity.capturesFinished > course.last.capturesFinished && activity.capture !== "pinned"
          ? activity.capture
          : null;
    if (oops) {
      next.note = { id: oops, kind: "oops" };
      next.noteScene = null;
    }
  }
  return { course: next, credits };
}

/** 在大图里或别的页面上。 */
const away = (sight: GuideSight, step: GuideStep): Scene | null =>
  sight.page === "viewer" || sight.page === "away"
    ? { id: "awayPage", step, ring: sight.page === "viewer" ? "back" : "browse", actions: ["back"] }
    : null;

/** 选中了一张（或点开了大图）：不管走到哪，都能接着钉。 */
const pinKey = (sight: GuideSight): Scene | null =>
  sight.menu === "picture"
    ? { id: "pinMenu", step: "pin", ring: "pinWhole" }
    : sight.page === "viewer" || (sight.page === "wall" && sight.selected)
      ? { id: "pinKey", step: "pin", key: "pin" }
      : null;

const SCENES: Record<GuideStep, (course: Course, input: GuideInput) => Scene> = {
  add(_, { sight }) {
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
  find(course, { sight }) {
    const early = course.practice === null ? pinKey(sight) : null;
    if (early) return early;
    if (sight.page === "wall" && sight.empty) return { id: "noPictures", step: "find", actions: ["samples"] };
    const elsewhere = away(sight, "find");
    if (elsewhere) return elsewhere;
    if (sight.found?.count === 0) return { id: "findNone", step: "find", ring: "clear" };
    return { id: sight.typing ? "findEnter" : "find", step: "find", ring: "search" };
  },
  pin(course, { activity, sight }) {
    if (activity.pins > course.base.pins && activity.pinned) return { id: "pinMove", step: "pin", actions: ["placed"] };
    const chosen = pinKey(sight);
    if (chosen) return chosen;
    if (sight.page === "wall" && sight.empty) return { id: "noPictures", step: "pin", actions: ["samples"] };
    return away(sight, "pin") ?? { id: "pinPick", step: "pin", ring: "picture" };
  },
  shot: (_, { sight }) => ({ id: sight.captureKey ? "shot" : "shotNoKey", step: "shot", key: "capture" }),
  stay(course, { sight }) {
    if (!course.asked) return { id: "stayAsk", step: "stay", actions: ["asked"] };
    // 关窗就退出的人，不叫他点 ×：钉图和教程会一起没了。
    if (!sight.closeToTray) return { id: "stayQuit", step: "stay", actions: ["understood"] };
    return { id: "stayClose", step: "stay", ring: "close" };
  },
};

/** 现在该说哪一句。 */
export function sceneOf(course: Course, input: GuideInput): Scene {
  const { activity, sight, view } = input;
  const step = currentStep(course, input);
  if (activity.closed || sight.page === "loading") return { id: "waiting", step: step ?? "stay" };
  if (!step) {
    if (course.practice) return { id: "practiced", step: course.practice, actions: ["finish"], end: true };
    const left = view.steps.filter((one) => one.status !== "Completed");
    // 图是用示例图放的：他没跳过什么，只差知道以后怎么放自己的。
    const samplesOnly = course.samples && left.every((one) => one.step === "add");
    return {
      id: left.length === 0 ? "ended" : samplesOnly ? "endedSamples" : "endedPart",
      step: "stay",
      actions: ["finish"],
      end: true,
    };
  }
  // 图正在放进来，或示例图刚点、还没开始放：都不再叫人放一次。后面几步缺图时也一样。
  const filling = activity.importing || course.placing;
  const lacking = step === "add" || ((step === "find" || step === "pin") && sight.page === "wall" && sight.empty);
  if (filling && lacking) return { id: "addBusy", step };
  if (step === "add" && sight.confirming) return { id: "addStart", step, ring: "importStart" };
  if (sight.page === "dialog") return { id: "aside", step };
  return SCENES[step](course, input);
}

/** 这一幕不说新的话：界面正在换，或者教程先让开。 */
export const isQuiet = (scene: Scene) => scene.id === "waiting" || scene.id === "aside";

/** 那句话跟着出来的第一幕；换到下一幕就收走。界面正在换时先不动。 */
export function settleNote(course: Course, scene: Scene): Course {
  if (!course.note || isQuiet(scene) || course.noteScene === scene.id) return course;
  if (course.noteScene === null) return { ...course, noteScene: scene.id };
  return { ...course, note: null, noteScene: null };
}
