// 移到文件夹与加入文件夹：同一条写入，轻提示里都能撤销。
import type { FolderMove } from "../bindings/FolderMove";
import type { ImageEdit } from "../bindings/ImageEdit";
import type { WorkspaceSourceTarget } from "../bindings/WorkspaceSourceTarget";
import { i18n } from "../i18n";
import { workspaceEditSources, workspaceMoveToFolder } from "../ipc/workspace";
import { errorText } from "../ipc/commandError";
import type { ToastApi } from "../ui/Toast";
import type { BrowserCard } from "./wallShared";

/** 把图放进哪个图库的哪个文件夹。`from` 是画师正看着的文件夹，图会离开它和它的子文件夹；不在文件夹里时为 null，只加入。 */
export type FolderPut = { libraryId: string; folderId: string; name: string; from: string | null };

/** 归属变了的一份来源。 */
export type FolderChange = { target: WorkspaceSourceTarget; move: FolderMove };

/** 卡片在这个图库里的那一份；没有时不在内。 */
export function targetsIn(cards: readonly BrowserCard[], libraryId: string): WorkspaceSourceTarget[] {
  return cards.flatMap((card) => {
    const source =
      card.libraryId === libraryId ? card : card.sources?.find((s) => s.libraryId === libraryId && !s.unavailable);
    return source ? [{ libraryId, imageId: source.imageId, contentId: card.id }] : [];
  });
}

/** 写入一批，返回归属变了的那些。 */
export async function putTargets(
  targets: WorkspaceSourceTarget[],
  safe: boolean,
  put: FolderPut,
): Promise<FolderChange[]> {
  const moves = await workspaceMoveToFolder(put.libraryId, targets, safe, put.folderId, put.from);
  const byImage = new Map(targets.map((target) => [target.imageId, target]));
  return moves.flatMap((move) => {
    const target = byImage.get(move.imageId);
    return target ? [{ target, move }] : [];
  });
}

/** 原样放回：放回离开的文件夹，这次才加入的再移出。变化相同的图合成一次写入。 */
async function putBack(changes: readonly FolderChange[], safe: boolean, folderId: string) {
  const groups = new Map<string, { targets: WorkspaceSourceTarget[]; edits: ImageEdit[] }>();
  for (const { target, move } of changes) {
    const key = JSON.stringify([move.added, move.left]);
    const group = groups.get(key);
    if (group) {
      group.targets.push(target);
      continue;
    }
    const edits: ImageEdit[] = move.left.map((id) => ({ kind: "addToFolder", folderId: id }));
    if (move.added) edits.push({ kind: "removeFromFolder", folderId });
    groups.set(key, { targets: [target], edits });
  }
  for (const { targets, edits } of groups.values()) {
    const [failure] = await workspaceEditSources(targets, safe, edits);
    if (failure) throw failure.error;
  }
}

/** 写完后的轻提示：去了哪、几张，带“撤销”。原来就都在那里时只说明。 */
export function showPut(
  toast: ToastApi,
  put: FolderPut,
  changes: readonly FolderChange[],
  /** 按下“撤销”时才读：那时的安全模式与回调。 */
  options: { current: { safe: boolean; onError: (message: string) => void; onChanged: () => void } },
) {
  if (!changes.length) {
    toast.show({ title: i18n.t("wall:notice.alreadyInFolder", { folder: put.name }), tone: "info" });
    return;
  }
  toast.show({
    title: i18n.t(put.from === null ? "wall:notice.addedToFolder" : "wall:notice.movedToFolder", { folder: put.name }),
    description: changes.length > 1 ? i18n.t("wall:notice.folderCount", { count: changes.length }) : undefined,
    tone: "success",
    action: {
      kind: "undo",
      onClick: () => {
        const { safe, onError, onChanged } = options.current;
        void putBack(changes, safe, put.folderId)
          .catch((e) => onError(i18n.t("wall:notice.organizeFailed", { error: errorText(e) })))
          .finally(onChanged);
      },
    },
  });
}
