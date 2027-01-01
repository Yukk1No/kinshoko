// 这台“电脑”的全部状态：图库、图片、钉图、设置、教程进度。改动立刻写进浏览器的 localStorage，刷新或关掉页面再来都还在。
import { useSyncExternalStore } from "react";
import type { ShellSettingsView } from "../../../../src/bindings/ShellSettingsView";
import catalog from "../art/catalog.json";

export type Found = [number, number, number, number];
/** “磁盘”上的一个图片文件。 */
export type DiskFile = {
  path: string;
  name: string;
  /** 图片地址里的编号：示例图是 aNN，传上来的图是随机编号。 */
  blob: string;
  w: number;
  h: number;
  found: Found[];
  tags: string[];
  uploaded?: boolean;
};
export type Library = { id: string; name: string; root: string };
export type Folder = { id: string; libraryId: string; parent: string | null; name: string };
export type Picture = {
  id: string;
  libraryId: string;
  name: string;
  w: number;
  h: number;
  found: Found[];
  tags: string[];
  /** 自动标签已经给这张图加过。 */
  tagged: boolean;
  folders: string[];
  addedAt: number;
  deletedAt: number | null;
  note: string | null;
  sample?: boolean;
  /** 同一个文件再导入一次时认得出来。 */
  from: string;
};
export type Shot = { id: string; w: number; h: number; createdAt: number; collected: { libraryId: string; imageId: string }[] };
export type Pin = {
  id: string;
  kind: "reference" | "capture";
  libraryId: string | null;
  imageId: string;
  w: number;
  h: number;
  crop: { x: number; y: number; width: number; height: number } | null;
  x: number;
  y: number;
  scale: number;
  opacity: number;
  flipH: boolean;
  flipV: boolean;
  rotation: number;
  locked: boolean;
};
export const STEPS = ["add", "find", "pin", "shot", "stay"] as const;
export type StepId = (typeof STEPS)[number];
export type GuideState = {
  /** new：还没看过开场；on：正在学；off：没在学（跳过、学完或老用户）。 */
  status: "new" | "on" | "off";
  step: StepId;
  /** 每一步里做到哪里，见 guide/flow.ts。 */
  facts: {
    /** 按颜色或按文字找过，还没把条件清掉。 */
    colored?: boolean;
    typed?: boolean;
    /** 上次选中的那张，刷新回来还圈着它。 */
    picked?: string;
    pinned?: string;
    moved?: boolean;
    shot?: string;
    closed?: boolean;
    reopened?: boolean;
  };
  done: StepId[];
  /** 没做、自己跳过去的步骤。 */
  passed: StepId[];
  /** 点过“去画画”，正显示最后那张小卡。 */
  finale: boolean;
  /** 离开后告诉一次在哪里重新打开。 */
  farewell: boolean;
  /** 离开教程时没有做完。 */
  left: boolean;
  /** 从清单里点了一件来单独练：做成就停，不接下一件。 */
  solo?: boolean;
  /** 没有要接着做的了：教程条停在这里，等画师自己点。写的是刚做成的那句。 */
  ending?: string | null;
};
export type Tagging = { state: "needsDownload" | "downloading" | "running" | "idle"; downloaded: number };
export type Frame = { x: number; y: number; w: number; h: number };
export type World = {
  version: number;
  libraries: Library[];
  folders: Folder[];
  pictures: Picture[];
  disk: DiskFile[];
  shots: Shot[];
  pins: Pin[];
  pinsHidden: boolean;
  settings: ShellSettingsView;
  /** 关闭窗口后留在右下角。 */
  stay: boolean;
  safe: boolean;
  tagging: Tagging;
  /** 进程在不在：关掉“留在右下角”后关窗，整个程序就退出了。 */
  running: boolean;
  /** 主窗口：没开、开着、最小化。 */
  window: "closed" | "open" | "minimized";
  maximized: boolean;
  frame: Frame | null;
  /** 第一次关窗时右下角的说明给过了。 */
  toldStay: boolean;
  guide: GuideState;
  theme: "light" | "dark";
  /** 在开始菜单里自己换过日夜间；没换过就跟着系统走，和正式软件一样。 */
  themePicked?: boolean;
  booted: boolean;
};

export const USER = "C:\\Users\\画师";
/** 以前用过的人留下的图库，给“已经有图库”那条路试。 */
export const OLD_LIBRARY = `${USER}\\Pictures\\旧电脑的图库`;
export const PLACES = {
  ref: `${USER}\\Pictures\\参考图`,
  down: `${USER}\\Downloads`,
  desk: `${USER}\\Desktop`,
  sample: "示例图",
} as const;
export const sampleDisk: DiskFile[] = catalog.map((row) => ({
  path: `${PLACES[row.place as keyof typeof PLACES]}\\${row.name}`,
  name: row.name,
  blob: row.id,
  w: row.w,
  h: row.h,
  found: row.found as Found[],
  tags: row.tags,
}));
export const sampleSet = sampleDisk.filter((file) => file.path.startsWith("示例图\\"));

const freshGuide = (): GuideState => ({
  status: "new", step: "add", facts: {}, done: [], passed: [], finale: false, farewell: false, left: false,
});
export const freshWorld = (): World => ({
  version: 4,
  libraries: [],
  folders: [],
  pictures: [],
  disk: [],
  shots: [],
  pins: [],
  pinsHidden: false,
  settings: {
    autostart: false,
    shortcuts: [
      { action: "capture", accelerator: "F1", problem: null },
      { action: "pinClipboard", accelerator: "F3", problem: null },
      { action: "hideAllPins", accelerator: "F4", problem: null },
    ],
    showApproxSource: false, forceSrgb: false, forceSrgbInEffect: false, runLog: false, keepSelectionOnSafeMode: false,
    pinEdgeContrast: false, safeModeScope: "questionable", tagDisplay: { style: "bands", high: 0.8, low: 0.4 },
    inspectorOpen: false, wallDensity: 240, updateChannel: "stable",
  },
  stay: true,
  safe: true,
  tagging: { state: "needsDownload", downloaded: 0 },
  running: true,
  window: "open",
  maximized: false,
  frame: null,
  toldStay: false,
  guide: freshGuide(),
  theme: "light",
  booted: false,
});

const KEY = "kinshoko-v14-guide";
function load(): World {
  try {
    const kept = JSON.parse(localStorage.getItem(KEY) ?? "null") as World | null;
    if (kept?.version === freshWorld().version) return { ...kept, booted: false };
  } catch {
    // 存的东西坏了就从头开始。
  }
  return freshWorld();
}

export let world = load();
const listeners = new Set<() => void>();
let snapshot = 0;
let saving = false;
function save() {
  if (saving) return;
  saving = true;
  queueMicrotask(() => {
    saving = false;
    localStorage.setItem(KEY, JSON.stringify(world));
  });
}
/** 改状态只走这里：改完通知界面、写进 localStorage。 */
export function change(edit: (draft: World) => void) {
  const next = { ...world };
  edit(next);
  world = next;
  snapshot += 1;
  save();
  for (const listener of [...listeners]) listener();
}
export const changeGuide = (edit: Partial<GuideState> | ((guide: GuideState) => Partial<GuideState>)) =>
  change((draft) => {
    draft.guide = { ...draft.guide, ...(typeof edit === "function" ? edit(draft.guide) : edit) };
  });
export const fact = (facts: GuideState["facts"]) =>
  changeGuide((guide) => ({ facts: { ...guide.facts, ...facts } }));
export function reset(seed?: (draft: World) => void) {
  const { theme, themePicked } = world;
  world = { ...freshWorld(), theme, themePicked };
  seed?.(world);
  save();
}
export const now = () => world;
export const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};
export function useWorld(): World {
  useSyncExternalStore(subscribe, () => snapshot);
  return world;
}
export const uid = () => crypto.randomUUID().slice(0, 8);
