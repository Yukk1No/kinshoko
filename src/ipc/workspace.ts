import { decodeWorkspaceBrowsePack } from "./workspaceBrowsePack";
import { commands } from "../bindings/commands";
import type { ScreenRect } from "../bindings/ScreenRect";
import type { ImportTaskSnapshot } from "../bindings/ImportTaskSnapshot";
import type { CatalogGroupView } from "../bindings/CatalogGroupView";
import type { CatalogGroupEdit } from "../bindings/CatalogGroupEdit";
import type { DeletedCatalogGroup } from "../bindings/DeletedCatalogGroup";
import type { WorkspaceDirectories } from "../bindings/WorkspaceDirectories";
import type { LegacyNameMigrationPreview } from "../bindings/LegacyNameMigrationPreview";
import type { LegacyNameMigrationWorkspace } from "../bindings/LegacyNameMigrationWorkspace";
import type { LegacyNameDecision } from "../bindings/LegacyNameDecision";
import type { WorkspaceQuery } from "../bindings/WorkspaceQuery";
import type { ActionChunk } from "../bindings/ActionChunk";
import type { SelectionCursor } from "../bindings/SelectionCursor";
import type { SelectionHandle } from "../bindings/SelectionHandle";
import type { SelectionMutation } from "../bindings/SelectionMutation";
import type { SelectionPage } from "../bindings/SelectionPage";
import type { SelectionSeed } from "../bindings/SelectionSeed";
import type { SelectionSummary } from "../bindings/SelectionSummary";
import type { WorkspacePage } from "../bindings/WorkspacePage";
import type { WorkspaceCard } from "../bindings/WorkspaceCard";
import type { WorkspaceStatus } from "../bindings/WorkspaceStatus";
import type { CatalogNameEdit } from "../bindings/CatalogNameEdit";
import type { CatalogTag } from "../bindings/CatalogTag";
import { Channel } from "@tauri-apps/api/core";
import { onBackendEvent, stateTopics, type Unlisten as UnlistenFn } from "./stateEvents";
import type { CatalogCorrection } from "../bindings/CatalogCorrection";
import type { CatalogImageTags } from "../bindings/CatalogImageTags";
import type { TagCatalogWorkspace } from "../bindings/TagCatalogWorkspace";
import type { Candidate } from "../bindings/Candidate";
import type { ConditionTree } from "../bindings/ConditionTree";
import type { SearchInput } from "../bindings/SearchInput";
import type { ImageDetail } from "../bindings/ImageDetail";
import type { ImageEdit } from "../bindings/ImageEdit";
import type { ReferenceGroup } from "../bindings/ReferenceGroup";
import type { Sidebar } from "../bindings/Sidebar";
import type { TagNamespace } from "../bindings/TagNamespace";
import type { TagGroupView } from "../bindings/TagGroupView";

/** Inspect registered content providers and durable application-level tag mappings. */
export function inspectTagCatalog(): Promise<TagCatalogWorkspace> {
  return commands.tags.inspectTagCatalog();
}

export function tagNameConflictTags(libraryId: string, tagId: string): Promise<CatalogTag[]> {
  return commands.tags.tagNameConflictTags({ libraryId, tagId });
}

export function correctTagMapping(
  libraryId: string,
  localTagId: string,
  correction: CatalogCorrection,
): Promise<TagCatalogWorkspace> {
  return commands.tags.correctTagMapping({ libraryId, localTagId, correction });
}

export function publishTagDefinitions(libraryId: string): Promise<TagCatalogWorkspace> {
  return commands.tags.publishTagDefinitions({ libraryId });
}

export function imageSetTags(libraryId: string, setKey: string, lang: string) {
  return commands.workspace.imageSetTags({ libraryId, setKey, lang });
}

/** 同一图库里选中几张图时，标签、文件夹和分级各有几张。 */
export function selectionOverview(libraryId: string, imageIds: string[], lang: string) {
  return commands.workspace.selectionOverview({ libraryId, imageIds, lang });
}

/** 用得最多的一般标签，张数按当前视角算。 */
export function workspaceTopTags(lang: string, limit: number, safeMode: boolean) {
  return commands.workspace.workspaceTopTags({ lang, limit, safeMode });
}

export function catalogImageTags(libraryId: string, imageId: string, lang: string): Promise<CatalogImageTags> {
  return commands.workspace.catalogImageTags({ libraryId, imageId, lang });
}

/** Application workspace queries. These never switch an active library or write destination. */
export async function workspaceBrowse(query: WorkspaceQuery, safeMode: boolean): Promise<WorkspacePage> {
  const reply = await commands.workspace.workspaceBrowse({ query, safeMode, packed: true });
  if (Array.isArray(reply)) return decodeWorkspaceBrowsePack(Uint8Array.from(reply).buffer);
  if (reply instanceof ArrayBuffer) return decodeWorkspaceBrowsePack(reply);
  return reply;
}
export function workspaceStatus(safeMode: boolean): Promise<WorkspaceStatus> {
  return commands.workspace.workspaceStatus({ safeMode });
}

export function workspaceSelectionFreeze(
  query: WorkspaceQuery,
  safeMode: boolean,
  seed: SelectionSeed = { kind: "all" },
): Promise<SelectionSummary> {
  return commands.workspace.workspaceSelectionFreeze({ query, safeMode, seed });
}

/** Reprojection consumes the old handle. Use the returned handle for subsequent requests. */
export function workspaceSelectionMutate(
  handle: SelectionHandle,
  mutation: SelectionMutation,
  safeMode: boolean,
): Promise<SelectionSummary> {
  return commands.workspace.workspaceSelectionMutate({ handle, mutation, safeMode });
}

/** Membership flags follow the supplied content IDs and frozen row indices, at the summary's revision. */
export function workspaceSelectionSummary(
  handle: SelectionHandle,
  safeMode: boolean,
  ids?: string[],
  rows?: number[],
): Promise<SelectionPage> {
  return commands.workspace.workspaceSelectionSummary({ handle, safeMode, ids, rows });
}

/** The backend sends one page while it holds the visibility permit. Pass next to resume. */
export async function workspaceSelectionActionChunk(
  handle: SelectionHandle,
  safeMode: boolean,
  cursor: SelectionCursor | null,
  limit: number,
  libraryId?: string,
): Promise<ActionChunk> {
  const chunk = Promise.withResolvers<ActionChunk>();
  const onChunk = new Channel<ActionChunk>(chunk.resolve);
  const [page] = await Promise.all([
    chunk.promise,
    commands.workspace.workspaceSelectionActionChunk({ handle, safeMode, cursor, limit, onChunk, libraryId }),
  ]);
  return page;
}

export async function workspaceSelectionRelease(handle: SelectionHandle, safeMode: boolean): Promise<void> {
  await commands.workspace.workspaceSelectionRelease({ handle, safeMode });
}
export function workspaceResolve(input: SearchInput, lang: string, safeMode: boolean): Promise<ConditionTree> {
  return commands.workspace.workspaceResolve({ input, lang, safeMode });
}
export function workspaceCandidates(
  text: string,
  lang: string,
  limit: number,
  safeMode: boolean,
): Promise<Candidate[]> {
  return commands.workspace.workspaceCandidates({ text, lang, limit, safeMode });
}
/** 单图详情的读取：详情、标签（上面的 catalogImageTags）与文件夹都按资料库与图寻址，封印由后端复核（#424）。 */
export function workspaceImage(libraryId: string, imageId: string): Promise<ImageDetail> {
  return commands.workspace.image({ libraryId, imageId });
}
/** 一张图的卡片，与图片墙同样构成（id 是字节身份、带全部来源）；不经图片墙打开的入口用。 */
export function workspaceCard(libraryId: string, imageId: string, safeMode: boolean): Promise<WorkspaceCard> {
  return commands.workspace.workspaceCard({ libraryId, imageId, safeMode });
}
export function workspaceSidebar(libraryId: string, safeMode: boolean): Promise<Sidebar> {
  return commands.workspace.workspaceSidebar({ libraryId, safeMode });
}
export function workspaceTagGroups(libraryId: string, lang: string, safeMode: boolean): Promise<TagGroupView[]> {
  return commands.workspace.workspaceTagGroups({ libraryId, lang, safeMode });
}
export function onWorkspaceChanged(handler: (status: WorkspaceStatus) => void): Promise<UnlistenFn> {
  return onBackendEvent<WorkspaceStatus>("workspace-changed", handler);
}

export function editTagName(catalogId: string, edit: CatalogNameEdit): Promise<TagCatalogWorkspace> {
  return commands.tags.editTagName({ catalogId, edit });
}

// Explicit aggregate-source actions keep browsing and the current library independent.
/** 跨图库的多份来源一次整理（#290）：后端按图库分组，每个图库只切一次可写句柄；返回没完成的图库与原因。 */
export function workspaceEditSources(
  targets: import("../bindings/WorkspaceSourceTarget").WorkspaceSourceTarget[],
  safeMode: boolean,
  edits: ImageEdit[],
): Promise<import("../bindings/LibraryBatchFailure").LibraryBatchFailure[]> {
  return commands.workspace.workspaceEditSources({ targets, safeMode, edits });
}

/** 把一个图库里的图放进文件夹，并离开 `from` 那一支（null 时只加入）；返回归属变了的图。 */
export function workspaceMoveToFolder(
  libraryId: string,
  targets: import("../bindings/WorkspaceSourceTarget").WorkspaceSourceTarget[],
  safeMode: boolean,
  folderId: string,
  from: string | null,
) {
  return commands.workspace.workspaceMoveToFolder({ libraryId, targets, safeMode, folderId, from });
}

/** 撤销 `workspaceMoveToFolder`：`moves` 是它返回的那些，图的归属回到移动之前。 */
export function workspaceUndoMoveToFolder(
  libraryId: string,
  targets: import("../bindings/WorkspaceSourceTarget").WorkspaceSourceTarget[],
  safeMode: boolean,
  moves: import("../bindings/FolderMove").FolderMove[],
) {
  return commands.workspace.workspaceUndoMoveToFolder({ libraryId, targets, safeMode, moves });
}

/** 给 `libraryId` 里的图挑标签的候选：标签 id 是这个资料库的，封印按全部来源算（#425）。 */
export function workspaceLibraryCandidates(
  libraryId: string,
  text: string,
  lang: string,
  limit: number,
  safeMode: boolean,
): Promise<Candidate[]> {
  return commands.workspace.workspaceLibraryCandidates({ libraryId, text, lang, limit, safeMode });
}
/**
 * 图库墙“加入参考组”：把这张图加进参考组 `groupId`；那个参考组正摆在桌面上时钉到桌面上，以 `shown`
 * （右键处，物理像素，相对窗口客户区，与“钉住”相同）为中心，没有时在主显示器中间。
 */
export function workspaceSourceGroup(
  target: import("../bindings/WorkspaceSourceTarget").WorkspaceSourceTarget,
  safeMode: boolean,
  groupId: string,
  shown: ScreenRect | null = null,
): Promise<ReferenceGroup> {
  return commands.workspace.workspaceSourceGroup({ target, safeMode, groupId, shown });
}

export function workspaceDirectories(safeMode: boolean): Promise<WorkspaceDirectories> {
  return commands.workspace.workspaceDirectories({ safeMode });
}

/** Unknown legacy names: read a safe-mode-filtered plan; confirm all choices atomically. */
export function planLegacyNames(): Promise<LegacyNameMigrationWorkspace> {
  return commands.tags.planLegacyNames();
}
export function confirmLegacyNames(
  revision: number,
  decisions: LegacyNameDecision[],
): Promise<LegacyNameMigrationWorkspace> {
  return commands.tags.confirmLegacyNames({ revision, decisions });
}

export function previewLegacyNames(
  revision: number,
  decisions: LegacyNameDecision[],
): Promise<LegacyNameMigrationPreview> {
  return commands.tags.previewLegacyNames({ revision, decisions });
}

export function importTasks(): Promise<ImportTaskSnapshot[]> {
  return commands.imports.importTasks();
}
export function undoImportBatch(libraryId: string, taskId: string) {
  return commands.imports.undoImportBatch({ libraryId, taskId });
}

export async function dismissImport(libraryId: string, taskId: string): Promise<void> {
  await commands.imports.dismissImport({ libraryId, taskId });
}

export function takeCollectionRequest(): Promise<string | null> {
  return commands.desktop.takeCollectionRequest();
}
export function onCollectionRequest(handler: () => void): Promise<UnlistenFn> {
  return onBackendEvent("capture-collection-request", () => handler());
}
/** Application groups are independent of the active provider; counts use all-source safety. */
export function sharedTagGroups(lang: string, safeMode: boolean): Promise<CatalogGroupView[]> {
  return commands.tags.sharedTagGroups({ lang, safeMode });
}
export function createSharedTagGroup(name: string, namespace: TagNamespace | null): Promise<string> {
  return commands.tags.createSharedTagGroup({ name, namespace });
}
export async function editSharedTagGroup(edit: CatalogGroupEdit, safeMode: boolean): Promise<void> {
  await commands.tags.editSharedTagGroup({ edit, safeMode });
}

/** 删除分组（#479）：返回删掉的内容，交给 {@link restoreSharedTagGroup} 就原样放回。 */
export function deleteSharedTagGroup(groupId: string, safeMode: boolean): Promise<DeletedCatalogGroup> {
  return commands.tags.deleteSharedTagGroup({ groupId, safeMode });
}
/** 撤销 {@link deleteSharedTagGroup}：名称、位置、成员及顺序都放回。 */
export async function restoreSharedTagGroup(deleted: DeletedCatalogGroup): Promise<void> {
  await commands.tags.restoreSharedTagGroup({ deleted });
}

/** Application-wide personal judgments; labels obey every known provider's safe-mode veto. */
export function sharedPersonalApprox(lang: string, safeMode: boolean) {
  return commands.tags.sharedPersonalApprox({
    lang,
    safeMode,
  });
}
export async function editSharedApprox(
  edit: import("../bindings/CatalogApproxEdit").CatalogApproxEdit,
  safeMode: boolean,
) {
  await commands.tags.editSharedApprox({ edit, safeMode });
  // The workspace notice for this commit only wakes the backend status reconciler.
  stateTopics.publishLocal(["vocabulary"]);
}

/** Reply only to this native capture request; delayed replies cannot replace a newer frame. */
export async function reportCaptureReferences(
  request: string,
  frame: import("../bindings/CaptureReferenceFrame").CaptureReferenceFrame,
): Promise<void> {
  await commands.capture.reportCaptureReferences({ request, frame });
}

/** Consent only to the backend-owned receipt; arbitrary image IDs are never accepted. */
export function openImportPreview(
  libraryId: string,
  taskId: string,
): Promise<import("../bindings/ImportPreviewSession").ImportPreviewSession> {
  return commands.imports.openImportPreview({ libraryId, taskId });
}
export async function closeImportPreview(sessionId: string | null): Promise<void> {
  await commands.imports.closeImportPreview({ sessionId });
}
export async function readImportPreview(
  sessionId: string,
  itemId: string,
  targetPx = 640,
): Promise<Uint8Array<ArrayBuffer>> {
  return new Promise((resolve, reject) => {
    let chunks: Uint8Array<ArrayBuffer>[] = [],
      done = false,
      acknowledged = false,
      settled = false;
    const finish = () => {
      if (!done || !acknowledged || settled) return;
      settled = true;
      const bytes = new Uint8Array(chunks.reduce((size, chunk) => size + chunk.byteLength, 0));
      let offset = 0;
      for (const chunk of chunks) {
        bytes.set(chunk, offset);
        offset += chunk.byteLength;
      }
      chunks = [];
      resolve(bytes);
    };
    const onChunk = new Channel<ArrayBuffer | number[]>((raw) => {
      if (settled) return;
      const chunk = raw instanceof ArrayBuffer ? new Uint8Array(raw) : Uint8Array.from(raw);
      if (chunk.byteLength === 0) done = true;
      else chunks.push(chunk);
      finish();
    });
    void commands.imports.readImportPreview({ sessionId, itemId, targetPx, onChunk }).then(
      () => {
        acknowledged = true;
        finish();
      },
      (error) => {
        settled = true;
        chunks = [];
        reject(error);
      },
    );
  });
}
// ---------- 程序设置备份（#78 T13）；与资料库内容备份分开 ----------
export function pickApplicationSettings(save: boolean): Promise<string | null> {
  return commands.settingsBackup.pickApplicationSettings({ save });
}
export async function exportApplicationSettings(path: string): Promise<void> {
  await commands.settingsBackup.exportApplicationSettings({ path });
}
/** 读取偏好设置包（单独的文件，或备份文件里的那一段），给替换前的确认看。 */
export function previewApplicationSettings(
  source: import("../bindings/SettingsSource").SettingsSource,
): Promise<import("../bindings/ApplicationSettingsPreview").ApplicationSettingsPreview> {
  return commands.settingsBackup.previewApplicationSettings({ source });
}
/** 用偏好设置包替换可带走的偏好；`fingerprint` 是读取时那一份，包变了就不替换。 */
export function restoreApplicationSettings(
  source: import("../bindings/SettingsSource").SettingsSource,
  fingerprint: string,
): Promise<import("../bindings/ApplicationSettingsRestored").ApplicationSettingsRestored> {
  return commands.settingsBackup.restoreApplicationSettings({ source, fingerprint });
}
