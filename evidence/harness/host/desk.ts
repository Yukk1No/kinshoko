// 替身外壳：真实产品里由 Tauri 外壳、钉图进程和 Windows 做的事。窗口页面的命令从这里进来。
import type { PinMenu } from "../../../src/bindings/PinMenu";
import { createBackend, type Desk, guideView } from "../world/backend";
import type { Attached, HostBridge, WindowKind } from "../world/bridge";
import { putOnDisk, savePicture } from "../world/files";
import * as store from "../world/store";
import { change, type Picture, type Pin, type Shot, uid, USER, world } from "../world/store";
import { freeze } from "./snapshot";
import type { GuideActivity } from "../../../src/bindings/GuideActivity";
import type { GuideWorkspace } from "../../../src/bindings/GuideWorkspace";
import { NO_ACTIVITY } from "../../../src/guide/flow";
import { frameOf, pointer, setUi, TASKBAR, ui } from "./ui";

const pages = new Map<WindowKind, Attached>();
export const appWindow = () => pages.get("window")?.window ?? null;
export const captureWindow = () => pages.get("capture")?.window ?? null;
const broadcast = (event: string, payload: unknown) => {
  for (const page of pages.values()) page.emit(event, JSON.parse(JSON.stringify(payload ?? null)));
};
/** 五件事的信号：真实产品里由核心数（crates/kinshoko-core/src/onboarding/activity.rs），这里照同样的规则数。 */
let activity: GuideActivity = { ...NO_ACTIVITY };
function count(edit: Partial<GuideActivity>) {
  activity = { ...activity, ...edit };
  broadcast("state-changed", { topics: ["guide-activity"] });
}
const fresh = new Set<string>();
const captured = (capture: GuideActivity["capture"]) =>
  count({ capture, capturesFinished: activity.capturesFinished + 1, shot: activity.shot || capture === "pinned" });
const signals = {
  saw(what: "pinned" | "moved" | "closedPin" | "shot" | "copied" | "captureStarted" | "captureCancelled" | "pickedNothing", id = "") {
    if (what === "pinned") {
      // 截图钉住的不算“从图库新钉”。
      if (world.pins.find((pin) => pin.id === id)?.kind === "capture") return;
      fresh.add(id);
      count({ pinned: true, pins: activity.pins + 1 });
    } else if (what === "moved") fresh.has(id) && count({ moved: true, moves: activity.moves + 1 });
    else if (what === "closedPin") fresh.delete(id) && count({ pinned: fresh.size > 0 });
    else if (what === "captureCancelled") captured("cancelled");
    else if (what === "shot") captured("pinned");
    else if (what === "copied") captured("copied");
  },
};
export const sawMove = (id: string) => signals.saw("moved", id);
let openRequest: ReturnType<Desk["takeOpen"]> = null;

const screen = () => ({ w: innerWidth, h: innerHeight - TASKBAR });
/** 新钉图放在哪里：crates/kinshoko-core/src/desktop/placement.rs 的规则，向右下错开一步，整张留在屏幕里，不和旧钉图重叠。 */
function placeNew(x: number, y: number, w: number, h: number) {
  const step = 24;
  const area = screen();
  const fit = (px: number, py: number) => ({
    x: Math.max(0, Math.min(px, area.w - w)),
    y: Math.max(0, Math.min(py, area.h - h)),
  });
  for (let k = 1; k <= 32; k++) {
    const at = fit(x + k * step, y + k * step);
    if (!world.pins.some((pin) => Math.abs(pin.x - at.x) < step && Math.abs(pin.y - at.y) < step)) return at;
  }
  return fit(x + step, y + step);
}
/** 正式程序里这里弹出 Windows 的选图窗口；原型直接弹出浏览器的，和 Windows 的是同一个。 */
function chooseFiles(): Promise<string[]> {
  // 不是刚点过鼠标或按过键时浏览器不让弹，退回仿的那个窗口。
  if (!navigator.userActivation.isActive) return new Promise((resolve) => setUi({ picker: { mode: "files", done: (paths) => resolve(paths ?? []) } }));
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.multiple = true;
    input.accept = "image/*";
    const app = appWindow();
    const done = async (files: File[]) => {
      app?.removeEventListener("pointerdown", none, { capture: true });
      const rows = await Promise.all(files.map((file) => putOnDisk(file, `${USER}\\我的图`)));
      const paths = rows.flatMap((row) => (row ? [row.path] : []));
      if (!paths.length) signals.saw("pickedNothing");
      resolve(paths);
      setTimeout(focusApp, 0);
    };
    const none = () => void done([]);
    input.onchange = () => void done([...(input.files ?? [])].filter((file) => file.type.startsWith("image/")));
    input.oncancel = none;
    // 选图窗口没弹出来、画师又回来点界面时，别让“导入”一直灰着。
    setTimeout(() => app?.addEventListener("pointerdown", none, { capture: true, once: true }), 400);
    input.click();
  });
}
function addPin(pin: Omit<Pin, "x" | "y" | "scale" | "id" | "opacity" | "flipH" | "flipV" | "rotation" | "locked">, at: { x: number; y: number }, scale: number) {
  const id = `p${uid()}`;
  const spot = placeNew(at.x, at.y, pin.w * scale, pin.h * scale);
  change((draft) => {
    draft.pinsHidden = false;
    draft.pins = [...draft.pins, { ...pin, id, ...spot, scale, opacity: 1, flipH: false, flipV: false, rotation: 0, locked: false }];
  });
  setUi({ focusPin: id });
  signals.saw("pinned", id);
  return id;
}

export const backend = createBackend({
  send: broadcast,
  pickFiles: chooseFiles,
  pickFolder: () => new Promise((resolve) => setUi({ picker: { mode: "folder", done: (paths) => resolve(paths?.[0] ?? null) } })),
  pinPicture(picture: Picture, crop) {
    const w = crop?.width ?? picture.w;
    const h = crop?.height ?? picture.h;
    const area = screen();
    // crates/kinshoko-core/src/desktop/pin.rs：放得下时按原始像素，否则每边不超过屏幕的五分之三。
    const scale = Math.min(1, (area.w * 3) / 5 / w, (area.h * 3) / 5 / h);
    addPin({ kind: "reference", libraryId: picture.libraryId, imageId: picture.id, w, h, crop }, pointer, scale);
  },
  pinShot(shot: Shot) {
    // 已经钉着的提到最前，不再钉一张（src/ipc/desktop.ts 的 recallOrPin）。
    const kept = world.pins.find((pin) => pin.imageId === shot.id);
    if (kept) {
      change((draft) => void (draft.pins = [...draft.pins.filter((pin) => pin !== kept), kept]));
      setUi({ focusPin: kept.id, flash: kept.id });
      setTimeout(() => ui.flash === kept.id && setUi({ flash: null }), 700);
      return;
    }
    addPin({ kind: "capture", libraryId: null, imageId: shot.id, w: shot.w, h: shot.h, crop: null }, pointer, 1 / devicePixelRatio);
  },
  startCapture,
  async captureReply(command, args) {
    const session = ui.capture;
    if (command === "frozen_screen") {
      const dpr = devicePixelRatio;
      return (session && {
        width: Math.round(innerWidth * dpr), height: Math.round(innerHeight * dpr), image: `screen/${session.token}`,
      }) as never;
    }
    if (command === "cancel_capture") {
      endCapture();
      signals.saw("captureCancelled");
    }
    if (command === "finish_capture" && session) {
      const { region, action } = args as { region: { x: number; y: number; width: number; height: number }; action: "pin" | "copy" };
      const whole = await session.frozen;
      const cut = document.createElement("canvas");
      cut.width = Math.round(region.width);
      cut.height = Math.round(region.height);
      cut.getContext("2d")!.drawImage(whole, -Math.round(region.x), -Math.round(region.y));
      const blob = await new Promise<Blob>((resolve) => cut.toBlob((made) => resolve(made!), "image/png"));
      const shot: Shot = { id: `s${uid()}`, w: cut.width, h: cut.height, createdAt: Date.now(), collected: [] };
      await savePicture(shot.id, blob);
      change((draft) => void (draft.shots = [...draft.shots, shot]));
      endCapture();
      if (action === "pin") {
        addPin(
          { kind: "capture", libraryId: null, imageId: shot.id, w: shot.w, h: shot.h, crop: null },
          { x: region.x / devicePixelRatio, y: region.y / devicePixelRatio },
          1 / devicePixelRatio,
        );
        signals.saw("shot", shot.id);
      } else {
        void navigator.clipboard?.write([new ClipboardItem({ "image/png": blob })]).catch(() => {});
        signals.saw("copied");
      }
    }
    return null as never;
  },
  menuReply(command, args) {
    if (command === "desktop_menu") return ui.menu as never;
    if (command === "close_desktop_menu") {
      if ((args as { generation: number }).generation === ui.menu?.generation) setUi({ menu: null });
      return null as never;
    }
    const { pin: id } = args as { pin: string };
    if (command === "show_pin_notice") {
      tellPin(id, (args as { text: string }).text);
      return null as never;
    }
    return pinAction(id, (args as { action: string }).action) as never;
  },
  importing: (importing) => count({ importing }),
  imported: (imported) =>
    count({ importing: false, importsFinished: activity.importsFinished + 1, added: activity.added || imported > 0 }),
  guide: {
    activity: () => activity,
    workspace: (workspace: GuideWorkspace) =>
      count({ workspace, found: activity.found || workspace.search === "matched", picked: activity.picked || workspace.selected }),
    hide() {
      pages.delete("hint");
      setUi({ hint: false });
    },
  },
  async stageFile(bytes, name) {
    const row = await putOnDisk(new File([bytes as BlobPart], name), `${USER}\\拖进来的图`);
    if (!row) throw { code: "droppedImageUnsupported" };
    return row.path;
  },
  takeOpen() {
    const request = openRequest;
    openRequest = null;
    return request;
  },
});

export function tellPin(id: string, text: string) {
  setUi({ notes: { ...ui.notes, [id]: text } });
  setTimeout(() => {
    if (ui.notes[id] !== text) return;
    const { [id]: _gone, ...rest } = ui.notes;
    setUi({ notes: rest });
  }, 2200);
}
export const editPin = (id: string, edit: (pin: Pin) => Partial<Pin>) =>
  change((draft) => void (draft.pins = draft.pins.map((pin) => (pin.id === id ? { ...pin, ...edit(pin) } : pin))));
export function closePin(id: string) {
  change((draft) => void (draft.pins = draft.pins.filter((pin) => pin.id !== id)));
  setUi({ focusPin: null });
  backend.pinsChanged();
  signals.saw("closedPin", id);
}
function pinAction(id: string, action: string) {
  const pin = world.pins.find((one) => one.id === id);
  if (!pin) throw { code: "pinClosed" };
  if (action === "flipH") editPin(id, (one) => ({ flipH: !one.flipH }));
  else if (action === "flipV") editPin(id, (one) => ({ flipV: !one.flipV }));
  else if (action === "rotateCw") editPin(id, (one) => ({ rotation: (one.rotation + 90) % 360 }));
  else if (action === "rotateCcw") editPin(id, (one) => ({ rotation: (one.rotation + 270) % 360 }));
  else if (action.startsWith("opacity:")) editPin(id, () => ({ opacity: Math.min(1, Math.max(0.1, Number(action.slice(8)) / 100)) }));
  else {
    setUi({ menu: null });
    if (action === "close") closePin(id);
    else if (action === "lock") {
      editPin(id, (one) => ({ locked: !one.locked }));
      return { kind: pin.locked ? "unlocked" : "locked" };
    } else if (action === "actualSize") editPin(id, () => ({ scale: 1 / devicePixelRatio }));
    else if (action === "copy") return { kind: "copied" };
    else if (action === "edgeHide") change((draft) => void (draft.pinsHidden = true));
    else if (action === "openInKinshoko" || action === "collect") {
      openRequest =
        pin.kind === "capture"
          ? { kind: "capture", captureId: pin.imageId }
          : { kind: "reference", libraryId: pin.libraryId!, imageId: pin.imageId };
      const closed = world.window === "closed";
      openApp();
      if (!closed) broadcast("open-in-kinshoko", null);
    }
    return null;
  }
  // 翻转、旋转、透明度做完菜单留着，把新状态再发一次。
  const open = ui.menu;
  if (open) {
    const next = { ...open, menu: menuOf(world.pins.find((one) => one.id === id)!) };
    setUi({ menu: next });
    pages.get("desktop-menu")?.emit("desktop-menu", next);
  }
  return null;
}
const menuOf = (pin: Pin): PinMenu => ({
  pin: pin.id, capture: pin.kind === "capture", opacity: Math.round(pin.opacity * 100), locked: pin.locked,
  actualSize: Math.abs(pin.scale * devicePixelRatio - 1) < 0.01, veiled: false, copyBlocked: false,
  canCollect: world.libraries.length > 0, confirmReveal: false,
});
let generation = 0;
export function openPinMenu(pin: Pin, x: number, y: number) {
  const dpr = devicePixelRatio;
  const open = {
    generation: ++generation,
    surface: { window: { x: 0, y: 0, width: innerWidth * dpr, height: innerHeight * dpr }, x: x * dpr, y: y * dpr },
    menu: menuOf(pin),
  };
  setUi({ menu: open });
  pages.get("desktop-menu")?.emit("desktop-menu", open);
}

export function startCapture() {
  if (ui.capture || !world.running || ui.picker) return;
  setUi({ capture: { token: uid(), frozen: freeze() }, focusPin: null, tray: false, start: false, trayMenu: false, menu: null });
  signals.saw("captureStarted");
  pages.get("capture")?.emit("capture-session", null);
  setTimeout(() => pages.get("capture")?.window.focus(), 0);
}
function endCapture() {
  setUi({ capture: null });
  pages.get("capture")?.emit("capture-session", null);
  focusApp();
}

/** 打开主窗口；关掉过就是一个全新的页面（ADR 0004：关窗即销毁）。 */
export function openApp() {
  const closed = world.window === "closed";
  const starting = !world.running;
  pages.delete("hint");
  setUi({ hint: false, front: "app", tray: false, trayMenu: false, start: false, ...(closed && { session: ui.session + 1, appReady: false }) });
  change((draft) => {
    draft.running = true;
    draft.window = "open";
  });
  if (closed && !starting) count({ closed: false, reopened: true });
  else if (starting) activity = { ...NO_ACTIVITY };
  setTimeout(focusApp, 0);
}
export const focusApp = () => {
  if (world.window === "open") return appWindow()?.focus();
  // 图库收着时键盘回到桌面，不留在已经藏起的截图窗口里，不然 Esc 关不掉钉图。
  (document.activeElement as HTMLElement | null)?.blur();
  window.focus();
};
export function closeApp() {
  const stay = world.settings.closeToTray;
  pages.delete("window");
  change((draft) => {
    draft.window = "closed";
    if (!stay) draft.running = false;
  });
  // 教程还没做完时关掉图库：留一条小提示说怎么再打开。正式程序里这一步由后端做（#1697，还没接）。
  setUi({ appReady: false, hint: stay && guideView().shouldOpen });
  if (stay) count({ closed: true, workspace: NO_ACTIVITY.workspace });
  backend.pinsChanged();
}
export function quitApp() {
  pages.delete("window");
  change((draft) => {
    draft.window = "closed";
    draft.running = false;
  });
  setUi({ tray: false, trayMenu: false, appReady: false, hint: false });
}

const plugins: Record<string, () => unknown> = {
  is_maximized: () => world.maximized,
  is_minimized: () => world.window === "minimized",
  is_visible: () => world.window === "open",
  is_focused: () => true,
  scale_factor: () => devicePixelRatio,
  theme: () => world.theme,
};
const resized = () => setTimeout(() => pages.get("window")?.emit("tauri://resize", { width: frameOf().w, height: frameOf().h }), 0);
function windowAction(action: string) {
  if (action === "toggle_maximize" || action === "internal_toggle_maximize") change((draft) => void (draft.maximized = !draft.maximized));
  else if (action === "minimize") {
    change((draft) => void (draft.window = "minimized"));
    setUi({ front: "paint" });
  } else if (action === "close" || action === "destroy") setTimeout(closeApp, 0);
  resized();
}

export const missing = new Set<string>();
let dragFrom: { x: number; y: number; w: number; h: number } | null = null;
export function globalKey(event: KeyboardEvent) {
  const key = event.key;
  if (!["F1", "F3", "F4"].includes(key) || event.ctrlKey || event.altKey || event.metaKey) return;
  event.preventDefault();
  if (event.repeat) return;
  const bound = world.settings.shortcuts.find((one) => one.accelerator === key)?.action;
  if (!bound || !world.running) return;
  event.stopPropagation();
  if (bound === "capture") startCapture();
  if (bound === "hideAllPins") change((draft) => void (draft.pinsHidden = !draft.pinsHidden));
}

export const bridge: HostBridge = {
  theme: () => world.theme,
  async invoke(kind, command, args) {
    const name = command.replace(/^plugin:[^|]+\|/, "");
    if (command.startsWith("plugin:window|") || command.startsWith("plugin:webview|")) {
      if (name in plugins) return plugins[name]();
      if (kind === "window") windowAction(name);
      return null;
    }
    const reply = backend.replies[name];
    if (reply) {
      const answer = await reply(args ?? {});
      return answer === undefined ? null : JSON.parse(JSON.stringify(answer));
    }
    if (command.startsWith("plugin:") && !/^plugin:(library|desktop)\|/.test(command)) return null;
    if (!missing.has(name)) {
      missing.add(name);
      console.warn("[原型] 没有回答这条命令：", name, args);
    }
    throw { code: "message", message: "原型里没有做这一项" };
  },
  attach(kind, page) {
    pages.set(kind, page);
  },
  globalKey,
  windowAction,
  dragWindow(dx, dy, end) {
    dragFrom ??= frameOf();
    const from = dragFrom;
    if (world.maximized) {
      // 最大化时往下拖：先还原，再跟着指针。
      if (Math.abs(dx) + Math.abs(dy) < 8) return void (end && (dragFrom = null));
      change((draft) => void (draft.maximized = false));
      const size = frameOf();
      dragFrom = { ...size, x: Math.max(0, pointer.x - size.w / 2) - dx, y: -dy };
      return;
    }
    const spot = {
      w: from.w,
      h: from.h,
      x: Math.min(Math.max(from.x + dx, 80 - from.w), innerWidth - 80),
      y: Math.min(Math.max(from.y + dy, 0), innerHeight - TASKBAR - 40),
    };
    change((draft) => void (draft.frame = spot));
    if (end) dragFrom = null;
  },
  pointer(x, y) {
    const frame = frameOf();
    pointer.x = frame.x + x;
    pointer.y = frame.y + y;
  },
  raise: () => {
    if (ui.front !== "app" || ui.start || ui.tray || ui.trayMenu || ui.focusPin) setUi({ front: "app", start: false, tray: false, trayMenu: false, focusPin: null });
  },
  async dropFiles(files, request) {
    const rows = await Promise.all(files.map((file) => putOnDisk(file, `${USER}\\拖进来的图`)));
    const paths = rows.flatMap((row) => (row ? [row.path] : []));
    pages
      .get("window")
      ?.emit("kinshoko-file-drop", paths.length ? { request, paths } : { request, error: { code: "droppedImageUnsupported" } });
  },
  world: store,
  relay(event, payload) {
    for (const page of pages.values()) page.emit(event, payload);
  },
};
window.__guideHost = bridge;
declare global {
  interface Window {
    __guideHost?: HostBridge;
  }
}
