import { DeleteConfirmation } from "./PermanentDeleteBatch";
import type { RemoveFromWall } from "../wall/removal";
import { DeletePreviewBoundary } from "./DeletePreviewBoundary";

/**
 * 永久删除的确认（#67）：列出会受影响的参考组；没有时直接确认。执行时预览已过期（回收站、
 * 参考组或安全模式变了）就重新预览，让画师看过新的影响再确认。
 * emptyTrash：清空这个图库的回收站（#114），预览回收站里的全部图，之后走同一永久删除。
 */
export type SingleDelete = {
  libraryId: string;
  ids: string[];
  emptyTrash?: { libraryName: string; view: string; revision: string };
  safeMode?: boolean;
  selectionIsCurrent?: () => boolean;
  /** 确认后先把要删的图从图片墙上移走，删除失败时放回（#181）。 */
  removeFromWall?: RemoveFromWall;
  onDone: () => void;
  onCancel: () => void;
  onError: (message: string) => void;
};

export function PermanentDeleteConfirm(props: SingleDelete) {
  const view = JSON.stringify([props.libraryId, props.safeMode, props.emptyTrash?.view]);
  return (
    <DeletePreviewBoundary targetView={view} onDismiss={props.onCancel}>
      <DeleteConfirmation key={JSON.stringify(props.ids)} {...props} />
    </DeletePreviewBoundary>
  );
}
