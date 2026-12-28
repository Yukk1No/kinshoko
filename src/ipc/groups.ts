import { commands } from "../bindings/commands";
import type { PruneReceipt, RepinAll, SplitOff } from "../bindings/commands/shellTypes";
import type { JsonValue } from "../bindings/commands/client";
import type { SaveDestination } from "../bindings/SaveDestination";
import { convertFileSrc } from "@tauri-apps/api/core";
import { onBackendEvent, type Unlisten as UnlistenFn } from "./stateEvents";
import type { GatePlan } from "../bindings/GatePlan";
import type { PinGate } from "../bindings/PinGate";
import type { DeletedGroup } from "../bindings/DeletedGroup";
import type { DeskLayoutPreview } from "../bindings/DeskLayoutPreview";
import type { DeskLayoutResult } from "../bindings/DeskLayoutResult";
import type { LayoutAction } from "../bindings/LayoutAction";
import type { DeskLists } from "../bindings/DeskLists";
import type { GroupSummary } from "../bindings/GroupSummary";
import type { ReferenceGroup } from "../bindings/ReferenceGroup";
import type { ReferenceGroupView } from "../bindings/ReferenceGroupView";
import { testPick } from "./plugins";
import { THUMBNAIL_MAX_WIDTH, THUMBNAIL_PIPELINE, thumbnailTier } from "../wall/thumbnailTier";

/** 只读取当前组在一块屏幕内的相对位置。提交时只传本次预览的凭据与选择。 */
export function previewDeskLayout(groupId: string): Promise<DeskLayoutPreview | null> {
  return commands.pins.previewDeskLayout({ groupId });
}

export function placeDeskLayout(groupId: string, token: string, action: LayoutAction): Promise<DeskLayoutResult> {
  return commands.pins.placeDeskLayout({ groupId, token, action });
}

/** 本设备的参考组，最近保存的在前；读不懂的文件也列出（`problem`）。 */
export function referenceGroups(): Promise<GroupSummary[]> {
  return commands.groups.referenceGroups();
}

/** 一个参考组及每个成员此刻能否显示（跨资料库核对）。 */
export function referenceGroup(groupId: string): Promise<ReferenceGroupView> {
  return commands.groups.referenceGroup({ groupId });
}

/**
 * 参考组改成桌面（#588、#591）：侧栏三段，常用（按画师设的先后）、最近（新建的在前）、
 * 更早（没设常用又一个月没用过的）。`onDesk` 为空时桌面空着。
 */
export function deskReferenceGroups(): Promise<DeskLists> {
  return commands.groups.deskReferenceGroups();
}

/**
 * 空桌上钉下第一张、开了新参考组，而且有上一组时推送，载荷是新参考组与上一组的 id（`{ groupId, previousId }`）：
 * 提示里可以“加进「上一组」”（{@link foldIntoPrevious}）。
 */
const DESK_GROUP_STARTED_EVENT = "desk-group-started";

/** {@link DESK_GROUP_STARTED_EVENT} 的载荷：开出的新参考组与它的上一组。 */
interface DeskGroupStarted {
  groupId: string;
  previousId: string;
}

/** 见 {@link DESK_GROUP_STARTED_EVENT}。 */
export function onDeskGroupStarted(handler: (started: DeskGroupStarted) => void): Promise<UnlistenFn> {
  return onBackendEvent<DeskGroupStarted>(DESK_GROUP_STARTED_EVENT, handler);
}

/** 整桌换成参考组 `groupId`，原来那一桌原样留着。 */
export async function switchReferenceGroup(groupId: string): Promise<void> {
  await commands.groups.switchReferenceGroup({ groupId });
}

/** 清空桌面（“新建”）：原来那一组原样留着，之后钉下的第一张开一个新参考组。 */
export async function newReferenceDesk(): Promise<void> {
  await commands.groups.newReferenceDesk();
}

/**
 * 全部钉上：桌面上参考组 `groupId` 里已关闭的成员都在原位置钉出，钉着的不动；钉图收起着时先全部显示。
 * `groupId` 已不在桌面上时什么都不做（两个数都是 0）。
 */
export function repinAllGroupMembers(groupId: string): Promise<RepinAll> {
  return commands.groups.repinAllGroupMembers({ groupId });
}

/** 侧栏里点了参考组的一张图：不在桌面上的组先整桌换过去，已关闭的钉回，钉着的提到最前。 */
export async function showGroupMember(groupId: string, memberId: string): Promise<void> {
  await commands.groups.showGroupMember({ groupId, memberId });
}

/** 移出的撤销凭据：交给 {@link undoPruneUnpinned} 撤销，提示关掉时交给 {@link forgetPruneUndo}。 */
export type PruneUndoToken = string;

/**
 * 移出不在桌面上的：桌面上参考组 `groupId` 里没钉着的成员全部移出。`groupId` 已不在桌面上时什么都不做。
 * 撤销用 {@link undoPruneUnpinned}，只撤销最近一次。
 */
export function pruneUnpinnedMembers(groupId: string): Promise<PruneReceipt> {
  return commands.groups.pruneUnpinnedMembers({ groupId });
}

/** 撤销凭据为 `token` 的那次移出；已有更新的一次时什么都不做。无名组随之离开了桌面、桌面还空着时摆回桌面。 */
export async function undoPruneUnpinned(token: PruneUndoToken): Promise<void> {
  await commands.groups.undoPruneUnpinned({ token });
}

/** 撤销提示关掉了（没有撤销）：放掉这次移出的撤销记录。 */
export async function forgetPruneUndo(token: PruneUndoToken): Promise<void> {
  await commands.groups.forgetPruneUndo({ token });
}

/** 设为常用（排在常用的最后）或取消常用。 */
export async function setReferenceGroupFavorite(groupId: string, favorite: boolean): Promise<void> {
  await commands.groups.setReferenceGroupFavorite({ groupId, favorite });
}

/** 复制参考组，新参考组叫 `name`，不摆上桌面。返回新参考组的 id。 */
export function duplicateReferenceGroup(groupId: string, name: string): Promise<string> {
  return commands.groups.duplicateReferenceGroup({ groupId, name });
}

/**
 * 加进上一组：桌面上的参考组 `sourceId`（提示所说的新参考组）的成员移进 `targetId`，删掉 `sourceId`，
 * 把 `targetId` 摆上桌面。桌面上已不是 `sourceId` 时什么都不做。
 */
export async function foldIntoPrevious(sourceId: string, targetId: string): Promise<void> {
  await commands.groups.foldIntoPrevious({ sourceId, targetId });
}

/**
 * 移到新参考组：桌面上参考组里在本地日期 `day`（`YYYY-MM-DD`）添加的成员移到一个新参考组，
 * 新参考组摆上桌面，原来那组原样留着。
 * 这一段为空或就是全部成员时为 `null`。撤销用 {@link undoSplitOff}。
 */
export function splitOffReferenceGroup(day: string): Promise<SplitOff | null> {
  return commands.groups.splitOffReferenceGroup({ day });
}

/** 撤销最近一次“移到新参考组”。 */
export async function undoSplitOff(): Promise<void> {
  await commands.groups.undoSplitOff();
}

export function renameReferenceGroup(groupId: string, name: string): Promise<ReferenceGroup> {
  return commands.groups.renameReferenceGroup({ groupId, name });
}

/** 删除参考组（#480）：先暂放在回收位置，返回的内容交给 {@link restoreReferenceGroup} 撤销；提示过期后交给 {@link purgeDeletedReferenceGroup} 真正删除。 */
export function deleteReferenceGroup(groupId: string): Promise<DeletedGroup> {
  return commands.groups.deleteReferenceGroup({ groupId });
}

/** 撤销 {@link deleteReferenceGroup}：参考组原样放回；删除时摆在桌面上的，放回桌面。 */
export async function restoreReferenceGroup(deleted: DeletedGroup): Promise<void> {
  await commands.groups.restoreReferenceGroup({ deleted });
}

/** 撤销提示过期：真正删除暂放的参考组。 */
export async function purgeDeletedReferenceGroup(groupId: string): Promise<void> {
  await commands.groups.purgeDeletedReferenceGroup({ groupId });
}

/**
 * 参考组面板移出一个成员。桌面上那组的成员可撤销，返回撤销凭据（交给 {@link undoPruneUnpinned}）；
 * 那组已经不在桌面上时从它的文件里移出，返回 `null`，没有撤销。
 */
export function removeDeskGroupMember(groupId: string, memberId: string): Promise<PruneUndoToken | null> {
  return commands.groups.removeDeskGroupMember({ groupId, memberId });
}

/**
 * 把参考组导出成参考组包（#68）：带上所用原图与标签、备注、来源、分级的快照。
 * 弹出保存对话框；取消时为 null，成功时为包的位置。
 */
export function exportReferenceGroupPackage(groupId: string): Promise<string | null> {
  const t = testPick<string | null>();
  if (t && t.value === null) return Promise.resolve(null);
  return commands.groups.exportReferenceGroupPackage({ groupId, path: t?.value ?? null });
}

/**
 * 导入参考组包（#68）到资料库 `libraryId`，另存为新的参考组。弹出选择对话框；取消时为 null。
 */
export function importReferenceGroupPackage(
  libraryId: string,
  destination?: SaveDestination,
): Promise<ReferenceGroup | null> {
  const t = testPick<string | null>();
  if (t && t.value === null) return Promise.resolve(null);
  return commands.groups.importReferenceGroupPackage({
    libraryId,
    ...(destination ? { destination } : {}),
    path: t?.value ?? null,
  });
}

/** 截图历史中的截图或冻结屏幕（自定义协议 capture）转成 <img> 可用的 URL。 */
export function captureUrl(address: string): string {
  return convertFileSrc("", "capture") + address;
}

/**
 * 截图历史卡片的缩略图地址。`px` 是稳定布局的实际设备像素宽：路径里同时带取整后的档位
 * 与这个精确宽，后端只按本机 `capture` 协议派生，id 不进入 URI host。
 */
export function captureThumbUrl(id: string, px: number): string {
  const width = Math.min(THUMBNAIL_MAX_WIDTH, Math.max(1, Math.ceil(px)));
  const tier = thumbnailTier(width);
  return captureUrl(`${id}/thumb/${tier}?v=${THUMBNAIL_PIPELINE}&w=${width}`);
}

// ---------- 还原度门槛实验（#45） ----------

/** 等样本资料库准备好后取得门槛实验计划。 */
export function gatePlan(): Promise<GatePlan> {
  return commands.fidelityGate.gatePlan();
}

/** 钉图离屏渲染 vs 正式派生图（#282）：第一次调用时 Rust 在 GPU 上画全部样本。 */
export function gatePins(): Promise<PinGate> {
  return commands.fidelityGate.gatePins();
}

/** 样本的原文件、应用 1:1 显示的文件（display）或某档缩略图的原始字节。 */
export async function gateImage(
  imageId: string,
  what: "original" | "display" | { thumbnail: number },
): Promise<Uint8Array<ArrayBuffer>> {
  // 原始字节在自定义协议 IPC 下是 ArrayBuffer，退回 postMessage 时是数字数组。
  const raw = await commands.fidelityGate.gateImage({
    imageId,
    what: typeof what === "string" ? what : "thumbnail",
    px: typeof what === "string" ? null : what.thumbnail,
  });
  return raw instanceof ArrayBuffer ? new Uint8Array(raw) : Uint8Array.from(raw);
}

/** 保存报告，返回 JSON 报告的路径。无人值守运行时保存后退出。 */
export function gateSave(report: unknown, markdown: string, passed: boolean): Promise<string> {
  return commands.fidelityGate.gateSave({ report: report as JsonValue, markdown, passed });
}
