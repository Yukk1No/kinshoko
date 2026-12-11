import { commands } from "../bindings/commands";
import type { SaveDestination } from "../bindings/SaveDestination";
import type { UnlistenFn } from "@tauri-apps/api/event";
import { onBackendEvent } from "./stateEvents";
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";
import type { CaptureAction } from "../bindings/CaptureAction";
import type { CaptureCollectReceipt } from "../bindings/CaptureCollectReceipt";
import type { CaptureMoveReceipt } from "../bindings/CaptureMoveReceipt";
import type { CaptureEntry } from "../bindings/CaptureEntry";
import type { CollectedCapture } from "../bindings/CollectedCapture";
import type { DeleteReceipt } from "../bindings/DeleteReceipt";
import type { FrozenScreen } from "../bindings/FrozenScreen";
import type { OriginalPixels } from "../bindings/OriginalPixels";
import type { PinNotice } from "../bindings/PinNotice";
import type { PinMenuOpen } from "../bindings/PinMenuOpen";
import type { OpenInKinshoko } from "../bindings/OpenInKinshoko";
import type { Region } from "../bindings/Region";
import type { ScreenRect } from "../bindings/ScreenRect";
import type { UndoReceipt } from "../bindings/UndoReceipt";
import type { PinCaptureMode } from "../bindings/PinCaptureMode";

// ---------- 截图与钉图（#62） ----------

/** 框选窗口：要显示的冻结屏幕；没有进行中的截图时为 null。 */
export function frozenScreen(): Promise<FrozenScreen | null> {
  return commands.capture.frozenScreen();
}

/** 框选读数（#103）：选区（相对显示器的物理像素）得到参考视图时为结果的原始像素尺寸，普通截图为 null。 */
export function captureReadout(region: Region, token: string): Promise<OriginalPixels | null> {
  return commands.capture.captureReadout({ region, token });
}

/** 框选窗口：冻结屏幕已画好，可以显示窗口了。 */
export async function captureReady(token: string): Promise<void> {
  await commands.capture.captureReady({ token });
}

/** 框选完成；region 是相对显示器的物理像素。 */
export async function finishCapture(region: Region, action: CaptureAction, token: string): Promise<void> {
  await commands.capture.finishCapture({ region, action, token });
}

/** 开始框选截图（与全局截图快捷键相同）。 */
export async function startCapture(): Promise<void> {
  await commands.capture.startCapture();
}

export async function cancelCapture(token: string): Promise<void> {
  await commands.capture.cancelCapture({ token });
}

/**
 * Report whether the focused main window claims a colliding global shortcut (such as F1).
 * Returns `true` only when native accepted the claim before its fallback timeout; when `false`,
 * native has already fallen back to the global action and the caller must not run its in-page action.
 */
export function reportInPageShortcut(request: string, handled: boolean): Promise<boolean> {
  return commands.desktop.reportInPageShortcut({ request, handled });
}

/**
 * 从截图历史钉住一张截图：`recallOrPin` 在当前桌面已有这张时提到最前，没有才钉一张新的；
 * `duplicate` 总是再钉一张。
 */
export async function pinCapture(id: string, mode: PinCaptureMode): Promise<void> {
  await commands.pins.pinCapture({ id, mode });
}

/**
 * 从查看器把参考图钉到桌面（#65）：整图（crop 为 null）或局部（原图像素）。
 * shown 是这块此刻在查看器里的位置（物理像素，相对窗口客户区），新钉图以它为中心略微错开。
 */
export async function pinReference(
  libraryId: string,
  imageId: string,
  crop: Region | null,
  shown: ScreenRect,
): Promise<void> {
  await commands.pins.pinReference({ libraryId, imageId, crop, shown });
}

/** 复制图片（#105）：把参考图的原图像素放进剪贴板；没有这张图、被封印或原文件不在时 reject 中文原因。 */
export async function copyReferenceImage(libraryId: string, imageId: string): Promise<void> {
  await commands.desktop.copyReferenceImage({ libraryId, imageId });
}

/** 在资源管理器中显示（#105）：打开原文件所在的文件夹并选中它；文件不在时 reject 中文原因。 */
export async function revealReferenceImage(libraryId: string, imageId: string): Promise<void> {
  await commands.desktop.revealReferenceImage({ libraryId, imageId });
}

/** 在资源管理器中打开图库（#114）：打开图库在本设备上的文件夹；不在原处时 reject 中文原因。 */
export async function revealLibrary(libraryId: string): Promise<void> {
  await commands.desktop.revealLibrary({ libraryId });
}

/** 剪贴板里有没有图片（只看格式，不读出）。 */
export function clipboardHasImage(): Promise<boolean> {
  return commands.desktop.clipboardHasImage();
}

/** 从剪贴板导入（#105）：把剪贴板图片暂存成 PNG，返回路径交给普通导入；没有图片时 reject 中文原因。 */
export function stageClipboardImport(): Promise<string> {
  return commands.desktop.stageClipboardImport();
}

/** 贴边隐藏全部钉图，或让它们回到原位（与全局快捷键相同）。 */
export async function edgeHide(): Promise<void> {
  await commands.desktop.edgeHide();
}

// ---------- 钉图菜单窗口（#102 T5，#106） ----------

/**
 * 钉图菜单里的一项（与 Rust `desktop/pins/menu_actions.rs` 的 `ACTION_*` 对应），透明度写成 `opacity:<百分比>`。
 */
export type PinMenuAction =
  | "flipH"
  | "flipV"
  | "rotateCw"
  | "rotateCcw"
  | `opacity:${number}`
  | "lock"
  | "actualSize"
  | "collect"
  | "copy"
  | "reveal"
  | "openInKinshoko"
  | "edgeHide"
  | "groupMove"
  | "close";

/** 菜单窗口此刻要显示的钉图菜单（窗口第一次建好时取；之后经 `desktop-menu` 事件到达）。 */
export function desktopMenu(): Promise<PinMenuOpen | null> {
  return commands.desktop.desktopMenu();
}

/** 发给菜单窗口的新菜单：指针处又右键了一个钉图。 */
export function onDesktopMenu(handler: (open: PinMenuOpen) => void): Promise<UnlistenFn> {
  return getCurrentWebviewWindow().listen<PinMenuOpen>("desktop-menu", (e) => handler(e.payload));
}

/** 菜单已画好：显示菜单窗口并让它拿到键盘焦点（Esc、方向键）。 */
export async function desktopMenuShown(generation: number): Promise<void> {
  await commands.desktop.desktopMenuShown({ generation });
}

/** 菜单关掉了（Esc、点外部、窗口失去焦点）：隐藏菜单窗口。 */
export async function closeDesktopMenu(generation: number): Promise<void> {
  await commands.desktop.closeDesktopMenu({ generation });
}

/** 选了钉图菜单里的一项：先收起菜单窗口，再对钉图做这件事。返回要在钉图上提示什么。 */
export function pinMenuAction(pin: string, action: PinMenuAction, generation: number): Promise<PinNotice | null> {
  return commands.pins.pinMenuAction({ pin, action, generation });
}

/** 在钉图上显示一句提示（按界面语言写好的 {@link pinMenuAction} 的结果）。 */
export async function showPinNotice(pin: string, text: string): Promise<void> {
  await commands.pins.showPinNotice({ pin, text });
}

/** 钉图菜单“在 Kinshoko 中打开”留给主窗口的请求；没有时为 null。取走后清空。 */
export function takeOpenRequest(): Promise<OpenInKinshoko | null> {
  return commands.desktop.takeOpenRequest();
}

/** 钉图菜单请主窗口打开参考图或截图历史（随后用 takeOpenRequest 取）。 */
export function onOpenRequest(handler: () => void): Promise<UnlistenFn> {
  return onBackendEvent("open-in-kinshoko", () => handler());
}

/** 把截图历史中的一张截图复制到剪贴板（截图历史条目菜单“复制”）。 */
export async function copyCapture(id: string): Promise<void> {
  await commands.desktop.copyCapture({ id });
}

/** 截图历史，从新到旧；收藏状态按图库此刻的事实（`collectionState`）。 */
export function captureHistory(): Promise<CaptureEntry[]> {
  return commands.desktop.captureHistory();
}

/** 收藏到画师选定的位置：经资料库的普通导入入口；成功后后端记下截图收藏的位置（#149）。 */
export function collectCapture(id: string, destination: SaveDestination): Promise<CollectedCapture> {
  return commands.desktop.collectCapture({ id, destination });
}

/**
 * 成批收藏截图（#149）。`destination` 为空时直存：后端按截图收藏的记忆与登记顺序解析；`requestId`
 * 每次用户动作一个，重试同一动作时沿用，拿回同一份回执。
 */
export function collectCaptures(
  ids: string[],
  destination: SaveDestination | null,
  requestId: string,
): Promise<CaptureCollectReceipt> {
  return commands.desktop.collectCaptures({ ids, destination, requestId });
}

/**
 * 换位置（#149）：把收藏回执里 `placementId` 那一项移到 `destination`。`requestId` 每次用户动作一个，
 * 重试同一动作时沿用：拿回同一份回执；`pending` 表示已决定还没做完，用同一个 `requestId` 再取。
 * 同一 `requestId` 换了目标、凭据失效或这张图已不能整张移走时 reject `captureMoveConflict`。
 */
export function moveCollectedCapture(
  placementId: string,
  destination: SaveDestination,
  requestId: string,
): Promise<CaptureMoveReceipt> {
  return commands.desktop.moveCollectedCapture({ placementId, destination, requestId });
}

/** 删除这些截图，成为最近一批可撤销的删除；回执带撤销凭据与到期时刻。 */
export function deleteCaptures(ids: string[]): Promise<DeleteReceipt> {
  return commands.desktop.deleteCaptures({ ids });
}

/** 清理未收藏：删除此刻确定未收藏的截图（核对不了的跳过）。 */
export function clearUncollectedCaptures(): Promise<DeleteReceipt> {
  return commands.desktop.clearUncollectedCaptures();
}

/** 撤销凭据为 token 的那批删除；过期或被顶替时 reject `captureUndoExpired`。 */
export function undoDeleteCaptures(token: string): Promise<UndoReceipt> {
  return commands.desktop.undoDeleteCaptures({ token });
}

/** 撤销提示关掉了：放掉那批删除。重复或过期时什么都不做。 */
export async function forgetCaptureUndo(token: string): Promise<void> {
  await commands.desktop.forgetCaptureUndo({ token });
}

// ---------- 参考组（#66） ----------
