import type { GuideItem } from "../bindings/GuideItem";
import type { GuideStep } from "../bindings/GuideStep";

// 教程的全部判断都在这里，是纯函数：已经发生的事（GuideSignals）加上主窗口此刻的样子（Sight），算出教程条
// 该说哪一句、红铅笔圈哪里。不碰窗口、命令和计时器；两扇窗口怎样传话见 ./link.ts。

export const STEPS: readonly GuideStep[] = ["add", "find", "pin", "shot", "stay"];

/**
 * 教程要知道的几件事，由原生端记。次数只增不减：教程拿现在的次数和开始时的比，所以抢先做的、教程条重建期间
 * 做的都不会丢；恢复旧钉图、缩放、最小化这些不算在内。
 */
export type GuideSignals = {
  mainOpen: boolean;
  /** 有导入在进行，从导入命令被接受算起，到图片都进了图库为止。 */
  importing: boolean;
  /** 完成过几次导入，最近一次进来几张（隐去了成功数时是 null）。 */
  imports: number;
  imported: number | null;
  /** 从图库新钉了几次、拖动了几次；钉图现在还在不在。 */
  pins: number;
  moves: number;
  pinOpen: boolean;
  /** 截图钉住、复制、取消各几次，最近一次是哪种。 */
  shots: number;
  copies: number;
  cancels: number;
  lastShot: "pinned" | "copied" | "cancelled" | null;
  /** 主窗口真的关掉过几次、关掉后又打开过几次。 */
  closes: number;
  reopens: number;
};

export const NO_SIGNALS: GuideSignals = {
  mainOpen: false,
  importing: false,
  imports: 0,
  imported: null,
  pins: 0,
  moves: 0,
  pinOpen: false,
  shots: 0,
  copies: 0,
  cancels: 0,
  lastShot: null,
  closes: 0,
  reopens: 0,
};

/** 主窗口此刻的样子，由主窗口自己看（./sight.ts）。 */
export type Sight = {
  /** 图库里有没有图；还没看到图片墙时是 null。 */
  pictures: boolean | null;
  /** 主窗口自己知道正在放图：示例图还在准备，或者右下角有导入进度。 */
  starting: boolean;
  /** 导入的确认框、导入菜单开着；空图库中间有“导入图片”。 */
  confirm: boolean;
  menu: boolean;
  empty: boolean;
  /** `held`：颜色还没整理完，按颜色找先打不开。 */
  palette: "shut" | "held" | "open";
  /** 选色区里建议点的那一种。 */
  color: { name: string; hex: string } | null;
  /** 带着条件或颜色在找；`found` 是找到几张，还没算完是 null。 */
  finding: boolean;
  found: number | null;
  typing: boolean;
  picked: boolean;
  /** 离开了图片墙，而且已经停了一会儿。 */
  away: "viewer" | "dialog" | "section" | null;
};

export const NO_SIGHT: Sight = {
  pictures: null,
  starting: false,
  confirm: false,
  menu: false,
  empty: false,
  palette: "shut",
  color: null,
  finding: false,
  found: null,
  typing: false,
  picked: false,
  away: null,
};

export type GuideSettings = { autostart: boolean; closeToTray: boolean };

/** 教程从哪里开始：接着没做完的做、从头做一遍、单练一步。 */
export type Plan = { mode: "resume" } | { mode: "all" } | { mode: "one"; step: GuideStep };

type NoteId =
  | "back"
  | "imported"
  | "importedSome"
  | "stillImporting"
  | "already"
  | "found"
  | "pinned"
  | "pinnedEarly"
  | "shot"
  | "copied";
export type Note = { id: NoteId; count?: number };

export type Session = {
  plan: Plan;
  /** 还没做的，第一件就是正在做的。 */
  todo: readonly GuideStep[];
  done: readonly GuideStep[];
  passed: readonly GuideStep[];
  base: GuideSignals;
  note: Note | null;
  /** 开始时就带着查找条件：先等它清掉，免得没动手就算做过。 */
  stale: boolean | null;
  /** 画师点了“下一步”：导入还没完先往下看，钉图不拖也行。 */
  onward: boolean;
  /** 关窗前问的两项设置答了没有；`stays` 是答的“关闭后留在右下角”。 */
  asked: boolean;
  stays: boolean;
};

export function beginSession(plan: Plan, steps: readonly GuideItem[], signals: GuideSignals): Session {
  const pending = steps.filter((item) => item.status === "Pending").map((item) => item.step);
  const todo = plan.mode === "one" ? [plan.step] : plan.mode === "all" || pending.length === 0 ? STEPS : pending;
  const before = plan.mode === "resume" && todo.length < STEPS.length;
  return {
    plan,
    todo: STEPS.filter((step) => todo.includes(step)),
    done: before ? steps.filter((item) => item.status === "Completed").map((item) => item.step) : [],
    passed: [],
    base: signals,
    note: before ? { id: "back" } : null,
    stale: null,
    onward: false,
    asked: false,
    stays: true,
  };
}

const more = (
  now: GuideSignals,
  then: GuideSignals,
  key: "imports" | "pins" | "moves" | "shots" | "copies" | "cancels",
) => now[key] > then[key];

/** 做成了返回要写在下一步上面的话；`false` 是还没做成。`now` 是不是正做到这一步。 */
function outcome(s: Session, step: GuideStep, signals: GuideSignals, sight: Sight, now: boolean): Note | null | false {
  const since = (key: Parameters<typeof more>[2]) => more(signals, s.base, key);
  const importing = signals.importing || sight.starting;
  switch (step) {
    case "add":
      if (since("imports") && !importing)
        return signals.imported === null ? { id: "importedSome" } : { id: "imported", count: signals.imported };
      if (!sight.pictures || s.plan.mode === "one") return false;
      if (importing) return s.onward && now ? { id: "stillImporting" } : false;
      return { id: "already" };
    case "find":
      return s.stale === false && sight.finding && sight.found ? { id: "found", count: sight.found } : false;
    case "pin":
      if (!since("pins")) return false;
      if (!now) return { id: "pinnedEarly" };
      // 拖动、关掉这张钉图、截了图或者点“下一步”，都说明画师已经往下走了。
      return since("moves") || !signals.pinOpen || s.onward || since("shots") ? { id: "pinned" } : false;
    case "shot":
      if (since("shots")) return { id: "shot" };
      return since("copies") ? { id: "copied" } : false;
    case "stay": {
      if (!s.asked) return false;
      const returned = signals.closes > s.base.closes && signals.reopens > s.base.reopens && signals.mainOpen;
      return !s.stays || returned ? null : false;
    }
  }
}

/** 看一眼现在，把做成的记下来。没有变化时原样返回同一个对象。 */
export function advance(session: Session, signals: GuideSignals, sight: Sight): Session {
  let s = session;
  if (sight.pictures !== null && s.stale !== sight.finding && s.stale !== false) s = { ...s, stale: sight.finding };
  for (let moved = true; moved; ) {
    moved = false;
    for (const step of s.todo) {
      const now = step === s.todo[0];
      const note = outcome(s, step, signals, sight, now);
      if (note === false) continue;
      s = {
        ...s,
        todo: s.todo.filter((one) => one !== step),
        done: [...s.done, step],
        note: note ?? s.note,
        onward: now ? false : s.onward,
      };
      moved = true;
      break;
    }
  }
  return s;
}

/** 图库空着时找不了也钉不了，跳过“导入”就把后两步一起跳过，不让画师连点三下。 */
export function skip(s: Session, sight: Sight): Session {
  const [step] = s.todo;
  if (!step) return s;
  const gone = step === "add" && !sight.pictures ? (["add", "find", "pin"] as const) : [step];
  const passed = s.todo.filter((one) => (gone as readonly GuideStep[]).includes(one));
  return {
    ...s,
    todo: s.todo.filter((one) => !passed.includes(one)),
    passed: [...s.passed, ...passed],
    note: null,
    onward: false,
  };
}
export const goOn = (s: Session): Session => ({ ...s, onward: true });
export const answer = (s: Session, settings: GuideSettings): Session => ({
  ...s,
  asked: true,
  stays: settings.closeToTray,
  note: null,
});

/** 红铅笔圈得到的地方，都在主窗口里。托盘图标和 ^ 的位置拿不到，只用文字说。 */
export type Mark =
  | "import"
  | "importFiles"
  | "importStart"
  | "palette"
  | "color"
  | "clear"
  | "card"
  | "close"
  | "back"
  | "dialogClose"
  | "browse";

export type SceneId =
  | "call"
  | "add"
  | "addMore"
  | "addMenu"
  | "addConfirm"
  | "addBusy"
  | "addLater"
  | "find"
  | "findHeld"
  | "findColor"
  | "findAnyColor"
  | "findEnter"
  | "findNone"
  | "findWait"
  | "pick"
  | "pin"
  | "move"
  | "shot"
  | "shotAgain"
  | "ask"
  | "close"
  | "reopen"
  | "awayViewer"
  | "awayDialog"
  | "awaySection"
  | "end"
  | "endPassed"
  | "endQuits"
  | "endOne";

export type SceneButton = "samples" | "next" | "capture" | "finish";

export type Scene = {
  id: SceneId;
  /** 正在做哪一步；做完了是 null。 */
  step: GuideStep | null;
  mark: Mark | null;
  buttons: readonly SceneButton[];
  /** 句子里要填的颜色名与它的色块。 */
  color?: { name: string; hex: string };
};

const scene = (
  id: SceneId,
  step: GuideStep | null,
  mark: Mark | null = null,
  buttons: readonly SceneButton[] = [],
) => ({
  id,
  step,
  mark,
  buttons,
});

const AWAY = {
  viewer: ["awayViewer", "back"],
  dialog: ["awayDialog", "dialogClose"],
  section: ["awaySection", "browse"],
} as const satisfies Record<NonNullable<Sight["away"]>, readonly [SceneId, Mark]>;

function addScene(signals: GuideSignals, sight: Sight): Scene {
  // 先看是不是已经在导入：这时确认框和按钮都不该再圈一次。
  if (signals.importing || sight.starting)
    return sight.pictures ? scene("addLater", "add", null, ["next"]) : scene("addBusy", "add");
  if (sight.confirm) return scene("addConfirm", "add", "importStart");
  if (sight.menu) return scene("addMenu", "add", "importFiles");
  return sight.empty ? scene("add", "add", "import", ["samples"]) : scene("addMore", "add", "import");
}

function findScene(s: Session, sight: Sight): Scene {
  if (sight.finding && s.stale === false)
    return sight.found === 0 ? scene("findNone", "find", "clear") : scene("findWait", "find");
  if (sight.palette === "open")
    return sight.color
      ? { ...scene("findColor", "find", "color"), color: sight.color }
      : scene("findAnyColor", "find", null);
  if (sight.typing) return scene("findEnter", "find");
  if (sight.palette === "held") return scene("findHeld", "find");
  return scene("find", "find", "palette");
}

/** 现在该说哪一句。每个字都要和画师眼前的界面对得上。 */
export function sceneOf(s: Session, signals: GuideSignals, sight: Sight): Scene {
  const step = s.todo[0];
  if (!step) {
    const buttons = ["finish"] as const;
    if (s.plan.mode === "one") return scene("endOne", null, null, buttons);
    if (s.asked && !s.stays) return scene("endQuits", null, null, buttons);
    return scene(s.passed.length ? "endPassed" : "end", null, null, buttons);
  }
  const closed = !signals.mainOpen;
  const away = sight.away && (step !== "pin" || sight.away !== "viewer") ? AWAY[sight.away] : null;
  if (step === "add" || step === "find") {
    if (closed) return scene("call", step);
    if (away && !signals.importing && !sight.starting) return scene(away[0], step, away[1]);
    return step === "add" ? addScene(signals, sight) : findScene(s, sight);
  }
  if (step === "pin") {
    if (more(signals, s.base, "pins")) return scene("move", "pin", null, ["next"]);
    if (closed) return scene("call", step);
    if (away) return scene(away[0], step, away[1]);
    return sight.picked || sight.away === "viewer" ? scene("pin", "pin") : scene("pick", "pin", "card");
  }
  if (step === "shot") {
    const cancelled = more(signals, s.base, "cancels") && signals.lastShot === "cancelled";
    return scene(cancelled ? "shotAgain" : "shot", "shot", null, ["capture"]);
  }
  if (!s.asked) return scene("ask", "stay");
  return closed ? scene("reopen", "stay") : scene("close", "stay", "close");
}
