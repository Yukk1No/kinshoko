// 这台“电脑”的全部状态：图库、图片、钉图、设置、教程进度。改动立刻写进浏览器的 localStorage，刷新或关掉页面再来都还在。
import { useSyncExternalStore } from "react";
import type { ShellSettingsView } from "../../../src/bindings/ShellSettingsView";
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
/** 与 crates/kinshoko-core/src/onboarding 存的一样：第一次打开的邀请、这次是不是自己叫出来的、先不看了、每步的状态。 */
export type GuideState = {
  offer: boolean;
  manual: boolean;
  dismissed: boolean;
  steps: Record<StepId, "Pending" | "Completed" | "Skipped">;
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
  safe: boolean;
  tagging: Tagging;
  /** 进程在不在：关掉“留在右下角”后关窗，整个程序就退出了。 */
  running: boolean;
  /** 主窗口：没开、开着、最小化。 */
  window: "closed" | "open" | "minimized";
  maximized: boolean;
  frame: Frame | null;
  guide: GuideState;
  theme: "light" | "dark";
  /** 在开始菜单里自己换过日夜间；没换过就跟着系统走，和正式软件一样。 */
  themePicked?: boolean;
  booted: boolean;
  lang: "zh-CN" | "en";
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
  offer: true, manual: false, dismissed: false,
  steps: { add: "Pending", find: "Pending", pin: "Pending", shot: "Pending", stay: "Pending" },
});
export const freshWorld = (): World => ({
  version: 11,
  libraries: [],
  folders: [],
  pictures: [],
  disk: [],
  shots: [],
  pins: [],
  pinsHidden: false,
  settings: {
    autostart: false, closeToTray: true,
    shortcuts: [
      { action: "capture", accelerator: "F1", problem: null },
      { action: "pinClipboard", accelerator: "F3", problem: null },
      { action: "hideAllPins", accelerator: "F4", problem: null },
    ],
    showApproxSource: false, forceSrgb: false, forceSrgbInEffect: false, runLog: false, keepSelectionOnSafeMode: false,
    pinEdgeContrast: false, safeModeScope: "questionable", tagDisplay: { style: "bands", high: 0.8, low: 0.4 },
    inspectorOpen: false, wallDensity: 240, updateChannel: "stable",
  },
  safe: true,
  tagging: { state: "needsDownload", downloaded: 0 },
  running: true,
  window: "open",
  maximized: false,
  frame: null,
  guide: freshGuide(),
  theme: "light",
  booted: false,
  lang: "zh-CN",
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
