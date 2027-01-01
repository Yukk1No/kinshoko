// 教程的步骤、配置与“直接打开某一幕”的地址参数。全部是内存里的假数据，刷新就复原。
import catalog from "./art/catalog.json";
import type { Stage } from "./Painting";

export type Sample = { url?: string; id: string; w: number; h: number; name: string; file: string; tags: string[]; found: number[][] };
export const SAMPLES = catalog as Sample[];
export const artUrl = (name: string) => new URL(`./art/${name}.webp`, import.meta.url).href;

/** 主线顺序。`index` 是重看时的目录，`app` 是正式程序。 */
export const LINE = ["open", "place", "gather", "find", "save", "pin", "snap", "stay", "done"] as const;
export type Step = (typeof LINE)[number] | "index" | "app" | "close";
/** 一步里的进度：还没做、做到一半（例如钉住了还没动、框好了还没确认）、做完。 */
export type Phase = "todo" | "mid" | "done";

/** 顶部五段与步骤的对应。 */
export const PART: Partial<Record<Step, number>> = { place: 0, gather: 1, find: 2, save: 2, pin: 3, snap: 3, stay: 4 };

/** 这一步做完以后，那张画到哪一层。 */
const PAINTED: Partial<Record<Step, [before: Stage, after: Stage]>> = {
  open: [0, 0],
  place: [0, 0],
  gather: [0, 1],
  find: [1, 2],
  save: [2, 2],
  pin: [2, 3],
  snap: [3, 4],
};
export const stageOf = (step: Step, phase: Phase): Stage => {
  const range = PAINTED[step];
  return range ? range[phase === "done" || (step === "pin" && phase === "mid") ? 1 : 0] : 4;
};

export type Place = "data" | "pictures" | "usb";
export type Settings = { boot: boolean; stay: boolean; key: string; tags: boolean };
export type Guide = {
  step: Step;
  phase: Phase;
  place: Place;
  name: string;
  settings: Settings;
  /** 从目录里单看一段：做完回目录，不往下接。 */
  single: boolean;
  /** 新建好的图库；跳过时可能还没有。 */
  library: boolean;
  /** 画师已经把自己的图放进来了；只用示例图时图库还是空的。 */
  imported: boolean;
  /** 真正生效的配置：点了“就这样用”，或在设置里改，才写到这里。 */
  applied: Settings;
  /** 正在看的这一遍是从设置里重新打开的。 */
  again: boolean;
  /** 进正式程序后右下角那条提示。 */
  notice: "skipped" | "upgraded" | null;
};

const params = new URLSearchParams(location.search);
const scene = params.get("at") ?? "open";
const [name, state = ""] = scene.split("-");
export const SCENE = scene;

/** 新用户开机启动默认关（与 PR #1693 一致）；老用户升级上来保留原来的设置，这里当作原来开着。 */
const KEPT: Settings = { boot: params.get("boot") === "on" || state === "upgraded", stay: true, key: "F1", tags: true };

export function firstGuide(): Guide {
  const step = ([...LINE, "index", "app", "close"] as string[]).includes(name) ? (name as Step) : "open";
  return {
    step,
    phase: state === "done" ? "done" : state === "mid" ? "mid" : "todo",
    place: state === "usb" ? "usb" : "data",
    name: "我的参考",
    settings: { ...KEPT, boot: KEPT.boot || state === "boot", stay: state !== "off" },
    single: params.has("single"),
    imported: !["empty", "new"].includes(state),
    applied: KEPT,
    again: step === "index" || params.has("single"),
    library: step === "app" || step === "close" ? state !== "empty" : LINE.indexOf(step as "open") > 1 || step === "index",
    notice: step !== "app" ? null : state === "upgraded" ? "upgraded" : state === "settings" ? null : "skipped",
  };
}
