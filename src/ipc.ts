import { Channel } from "@tauri-apps/api/core";
import { commands } from "./bindings/commands";
import type { PackageProgress } from "./bindings/PackageProgress";
import type { DeletedFolders } from "./bindings/DeletedFolders";
import type { SaveDestination } from "./bindings/SaveDestination";
import type { SaveMemory } from "./bindings/SaveMemory";
import type { ImportOptions } from "./bindings/ImportOptions";
import type { LibraryTarget } from "./bindings/LibraryTarget";
import type { LibraryDeletePreview } from "./bindings/LibraryDeletePreview";
import type { LibraryDeleteToken } from "./bindings/LibraryDeleteToken";
import type { LibraryBatchFailure } from "./bindings/LibraryBatchFailure";
// 前端调用 Tauri 命令的唯一入口。参数与返回值的类型来自 ts-rs 生成的 ./bindings，
// 不在这里手写；Rust 侧改了类型，重新生成后这里会在类型检查时报错。
import type { AppInfo } from "./bindings/AppInfo";
import type { EagleLibraryCandidate } from "./bindings/EagleLibraryCandidate";
import type { EagleTagMapping } from "./bindings/EagleTagMapping";
import type { MappedExternal } from "./bindings/MappedExternal";
import type { EagleLocationChoice } from "./bindings/EagleLocationChoice";
import type { ImageDetail } from "./bindings/ImageDetail";
import type { ImageEdit } from "./bindings/ImageEdit";
import type { PermanentDeletePreview } from "./bindings/PermanentDeletePreview";
import type { LibraryInfo } from "./bindings/LibraryInfo";
import type { LibraryRegistration } from "./bindings/LibraryRegistration";
import type { RegisteredLibrary } from "./bindings/RegisteredLibrary";
import type { RecoveryReport } from "./bindings/RecoveryReport";
import { isErrorCode } from "./ipc/commandError";
export * from "./ipc/tagsAndSearch";
export * from "./ipc/shell";
export * from "./ipc/desktop";
export * from "./ipc/groups";
export * from "./ipc/smartFolders";
export * from "./ipc/workspace";
export * from "./ipc/commandError";
export { fileDropRow, onFileDrop, type DropPrefill, type FileDrop } from "./ipc/fileDrop";

export function appInfo(): Promise<AppInfo> {
  return commands.app.appInfo();
}

/** 启动时打开本设备上次打开的资料库并装配后端。打开了哪个是后端细节（ADR-0008），界面不留。 */
export async function openLastLibrary(): Promise<void> {
  await commands.library.currentLibrary();
}

/** 保存入口各自记住的位置（ADR-0016）。 */
export function saveMemory(): Promise<SaveMemory> {
  return commands.library.saveMemory();
}

/** 导入对话框里亲手选定了保存目标。 */
export async function rememberImportDestination(destination: SaveDestination): Promise<void> {
  await commands.library.rememberImportDestination({ destination });
}

/** 应用内浏览（#461）收进资料库时亲手选定了保存目标。 */
export async function rememberPixivDestination(destination: SaveDestination): Promise<void> {
  await commands.library.rememberPixivDestination({ destination });
}

/** 订阅设置里亲手选定了“新订阅收进”（#461）。 */
export async function rememberSubscriptionDestination(destination: SaveDestination): Promise<void> {
  await commands.library.rememberSubscriptionDestination({ destination });
}

/** 亲手选定了新建资料库的位置。 */
export async function rememberNewLibraryParent(parent: string): Promise<void> {
  await commands.library.rememberNewLibraryParent({ parent });
}

/** 系统的「图片」文件夹；取不到时为空。 */
export function picturesFolder(): Promise<string | null> {
  return commands.library.picturesFolder();
}

/** 在 parent 下新建名为 name 的资料库，登记到本设备并打开。 */
export function createLibrary(parent: string, name: string): Promise<LibraryInfo> {
  return commands.library.createLibrary({ parent, name });
}

/** 新建资料库并登记到本设备，但不切换过去（#370 订阅榜单时新建「pixiv 榜单」）。 */
export function createLibraryUnopened(parent: string, name: string): Promise<RegisteredLibrary> {
  return commands.library.createLibraryUnopened({ parent, name });
}

export function registeredLibraries(): Promise<LibraryRegistration[]> {
  return commands.library.registeredLibraries();
}

export function inspectLibrary(root: string) {
  return commands.maintenance.inspectLibrary({ root });
}

export function upgradeLibrary(library: RegisteredLibrary, selected: boolean) {
  return commands.maintenance.upgradeLibrary({ library, selected });
}

export function moveLibrary(
  library: RegisteredLibrary,
  parent: string,
  folder: string,
  token: string,
  progress: (value: PackageProgress) => void,
) {
  return commands.maintenance.moveLibrary({
    library,
    parent,
    folder,
    token,
    onProgress: new Channel<PackageProgress>(progress),
  });
}

export function cancelLibraryMove(token: string) {
  return commands.maintenance.cancelLibraryMove({ token });
}

export function registerLibrary(root: string): Promise<LibraryInfo> {
  return commands.library.registerLibrary({ root });
}

/** 给图库改名：只改显示的名字，图库文件夹不动。 */
export async function renameLibrary(libraryId: string, name: string): Promise<void> {
  await commands.library.renameLibrary({ libraryId, name });
}

export async function unregisterLibrary(libraryId: string): Promise<void> {
  await commands.library.unregisterLibrary({ libraryId });
}

/**
 * 浏览失败是不是因为分页游标过期（`cursorExpired`）：游标所依据的结果集已经变了，接着翻会遗漏或重复（#77）。
 * 不是错误，从第一页重新浏览即可。
 */
export function isCursorExpired(error: unknown): boolean {
  return isErrorCode(error, "cursorExpired");
}

/**
 * 命令失败是不是因为这张图已查不到（`unknownImage`：图不存在、在别的资料库，或安全模式下被封印，#60）。
 * 应关闭查看它的界面、回到图片墙。
 */
export function isUnknownImage(error: unknown): boolean {
  return isErrorCode(error, "unknownImage");
}

/** 单张参考图的详情。 */
/** 一次批量整理若干张图，返回重新计算后的详情。 */
export function editImages(libraryId: string, ids: string[], edits: ImageEdit[]): Promise<ImageDetail[]> {
  return commands.organize.edit({ libraryId, ids, edits });
}

/**
 * 永久删除的预览（#67）：回收站里这些图会影响哪些参考组，以及执行时要交回的令牌。
 * 参考组读不懂时被拒绝，不当作没用到。
 */
export function previewPermanentDelete(libraryId: string, ids: string[]): Promise<PermanentDeletePreview> {
  return commands.organize.previewPermanentDelete({ libraryId, ids });
}

/**
 * 跨图库的永久删除预览（#112）：后端按图库分组，逐组切换可写句柄预览；核对不了的图库只带原因。
 */
export function previewPermanentDeleteBatch(targets: LibraryTarget[]): Promise<LibraryDeletePreview[]> {
  return commands.organize.previewPermanentDeleteBatch({ targets });
}

/** 按各图库的预览令牌逐组永久删除；返回没删完的图库与原因，全部完成时为空。 */
export function permanentDeleteBatch(groups: LibraryDeleteToken[]): Promise<LibraryBatchFailure[]> {
  return commands.organize.permanentDeleteBatch({ groups });
}

/** 按预览的令牌永久删除回收站里的图；预览之后有变化时被拒绝（{@link isDeletePreviewStale}）。 */
export async function permanentDelete(libraryId: string, ids: string[], token: string): Promise<void> {
  await commands.organize.permanentDelete({ libraryId, ids, token });
}

/** 永久删除被拒绝（`deletePreviewStale`）：预览之后回收站、参考组或安全模式变了，要重新预览。 */
export function isDeletePreviewStale(error: unknown): boolean {
  return isErrorCode(error, "deletePreviewStale");
}

/** 侧栏：全部、回收站与文件夹树，计数只算可见的图。 */
/** 新建文件夹，放在 parent 下（null 为顶层）的最后，返回文件夹 id。 */
export function createFolder(libraryId: string, name: string, parent: string | null): Promise<string> {
  return commands.organize.createFolder({ libraryId, name, parent });
}

export async function renameFolder(libraryId: string, folderId: string, name: string): Promise<void> {
  await commands.organize.renameFolder({ libraryId, folderId, name });
}

/** 删除文件夹及其子文件夹（#114）：图片不删，没有其他文件夹的回到未归类。 */
export function deleteFolder(libraryId: string, folderId: string): Promise<DeletedFolders> {
  return commands.organize.deleteFolder({ libraryId, folderId });
}

/** 撤销 {@link deleteFolder}：把它返回的内容原样放回（名称、位置、子文件夹、成员、顺序）。 */
export async function restoreFolder(libraryId: string, deleted: DeletedFolders): Promise<void> {
  await commands.organize.restoreFolder({ libraryId, deleted });
}

/** 清空回收站的预览（#114）：这个图库回收站里看得见的全部图与受影响的参考组；确认后交给 {@link permanentDelete}。 */
export function previewEmptyTrashBatch(libraryIds: string[]): Promise<LibraryDeletePreview[]> {
  return commands.organize.previewEmptyTrashBatch({ libraryIds });
}

export function previewEmptyTrash(libraryId: string): Promise<PermanentDeletePreview> {
  return commands.organize.previewEmptyTrash({ libraryId });
}

/** 把文件夹移到 parent 下（null 为顶层）的第 position 位，超出时放在最后。 */
export async function moveFolder(
  libraryId: string,
  folderId: string,
  parent: string | null,
  position: number,
): Promise<void> {
  await commands.organize.moveFolder({ libraryId, folderId, parent, position });
}

/** 开始导入，立即返回任务 id；进度与结果经 onLibraryEvent 推送。 */
export function startImport(
  libraryId: string,
  paths: string[],
  options?: ImportOptions,
  destination?: SaveDestination,
): Promise<string> {
  return commands.imports.startImport({
    libraryId,
    source: { paths },
    ...(options ? { options } : {}),
    ...(destination ? { destination } : {}),
  });
}

/** 与实际导入相同的只读 Eagle 来源识别；用于手选、父文件夹、拖入及重试的统一选择。 */
export function importContainsEagle(paths: string[]): Promise<boolean> {
  return commands.imports.importContainsEagle({ source: { paths } });
}

/** 选中的路径里哪些是 Kinshoko 备份（原样返回）；它们经恢复还原，不当散图导入。 */
export function importBackups(paths: string[]): Promise<string[]> {
  return commands.imports.importBackups({ source: { paths } });
}

/** 本机 Eagle 资料库候选；按 images/ 条目数从多到少排列。 */
export function discoverEagleLibraries(): Promise<EagleLibraryCandidate[]> {
  return commands.imports.discoverEagleLibraries();
}

/** 迁入向导“标签的外部对应”：自动匹配还没有外部对应的 Eagle 标签，返回对上与没对上的。 */
export function eagleTagMapping(libraryId: string, lang: string): Promise<EagleTagMapping> {
  return commands.library.eagleTagMapping({ libraryId, lang });
}

/** 画师给一个标签补上外部对应，之后它参与内置近似对应表。 */
export function mapTagExternal(libraryId: string, tagId: string, external: string): Promise<MappedExternal> {
  return commands.library.mapTagExternal({ libraryId, tagId, external });
}

/** 标签管理：改某个来源名称的语言（纠正按文字判断的误判，#217）；`und` 表示未注明语言。 */
export async function setSourceNameLang(libraryId: string, tagId: string, name: string, lang: string): Promise<void> {
  await commands.library.setSourceNameLang({ libraryId, tagId, name, lang });
}

/** 补外部对应时的联想（外部词表属于本设备）。 */
export function externalSuggestions(text: string, limit: number): Promise<string[]> {
  return commands.library.externalSuggestions({ text, limit });
}

/** 确认导入报告里疑似搬家的 Eagle 位置；确认后再导入这个位置。 */
export async function confirmEagleLocation(
  libraryId: string,
  path: string,
  choice: EagleLocationChoice,
): Promise<void> {
  await commands.imports.confirmEagleLocation({ libraryId, path, choice });
}

export async function cancelImport(libraryId: string, taskId: string): Promise<void> {
  await commands.imports.cancelImport({ libraryId, taskId });
}

/** 这个资料库这次打开时的对账结果：撤回的中断导入项与不认识的孤立文件。 */
export function libraryRecovery(libraryId: string): Promise<RecoveryReport> {
  return commands.imports.recovery({ libraryId });
}

export function acknowledgeRecovery(libraryId: string, receiptId: string) {
  return commands.imports.acknowledgeRecovery({ libraryId, receiptId });
}
