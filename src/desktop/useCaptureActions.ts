import { useRef } from "react";
import { useTranslation } from "react-i18next";
import type { CaptureEntry } from "../bindings/CaptureEntry";
import type { PinCaptureMode } from "../bindings/PinCaptureMode";
import {
  clearUncollectedCaptures,
  copyCapture,
  deleteCaptures,
  forgetCaptureUndo,
  pinCapture,
  undoDeleteCaptures,
} from "../ipc";
import { errorText, isErrorCode } from "../ipc/commandError";
import { useToast } from "../ui/Toast";
import { neighbourAfter } from "./captureGallery";
import type { FocusPick } from "./deskFocus";

/** 卡片主体（键盘焦点落在这里）。 */
export const tileOpen =
  (id: string): FocusPick =>
  (root) =>
    [...root.querySelectorAll<HTMLElement>(".capture-tile")]
      .find((tile) => tile.dataset.id === id)
      ?.querySelector<HTMLElement>(".capture-tile-open") ?? null;
/** 一张都不剩时焦点落到空态的“框选屏幕”。 */
const emptyStart: FocusPick = (root) => root.querySelector<HTMLElement>(".capture-empty .k-btn");

/**
 * 截图卡片上的动作：钉住（已在桌面上就提到最前）、再钉一张、复制、删除与清理未收藏。
 * 删除与清理不先确认，提示上带“撤销”（8 秒，悬停暂停）；新的删除顶掉旧的撤销。删掉的卡片卸载后，
 * 焦点落到下一张（没有就上一张，一张都不剩落到“框选屏幕”），不掉回 body。
 */
export function useCaptureActions(entries: readonly CaptureEntry[] | null, focusAfter: (pick: FocusPick) => void) {
  const { t } = useTranslation("desktop", { keyPrefix: "history" });
  const toast = useToast();
  const failed = (error: unknown) => {
    toast.error(errorText(error));
  };

  const pin = (id: string, mode: PinCaptureMode) => {
    pinCapture(id, mode).catch(failed);
  };

  const pinMany = async (ids: readonly string[]) => {
    for (const id of ids) {
      try {
        await pinCapture(id, "recallOrPin");
      } catch (error) {
        failed(error);
        return;
      }
    }
  };

  const copy = (id: string) => {
    copyCapture(id).then(() => toast.show({ title: t("copied"), tone: "success" }), failed);
  };

  /** 撤销槽只有一个：新的删除顶掉旧提示，旧提示上的“撤销”不会撤到新的那批上。 */
  const undoToast = useRef<string | null>(null);
  const offerUndo = (token: string, expiresAtMs: number | null, title: string, description: string | undefined) => {
    if (undoToast.current) toast.close(undoToast.current);
    let undoing = false;
    // 后端按回执的时限放掉这批，不管提示是否因悬停暂停了计时：到点就关掉提示，不再给一个已经无效的“撤销”。
    let expiry: ReturnType<typeof setTimeout> | null = null;
    const undo = () => {
      undoing = true;
      undoDeleteCaptures(token).then(
        (receipt) => {
          const first = receipt.restoredIds[0];
          if (first) focusAfter(tileOpen(first));
        },
        (error) => {
          undoing = false;
          // 已过时限或被新的删除顶掉：只说原因。别的失败（写不进）记录还在，提示上带“撤销”再试一次。
          if (isErrorCode(error, "captureUndoExpired")) failed(error);
          else
            undoToast.current = toast.error(errorText(error), { action: { label: t("undo"), onClick: undo }, onClose });
        },
      );
    };
    /** 提示关掉（没有撤销）时放掉后端留着的那批。 */
    const onClose = () => {
      if (expiry) clearTimeout(expiry);
      // 忽略失败：放不掉只是多占一会儿，下一次删除会顶掉它。
      if (!undoing) void forgetCaptureUndo(token).catch(() => {});
    };
    undoToast.current = toast.show({
      title,
      description,
      tone: "success",
      action: { label: t("undo"), onClick: undo },
      onClose,
    });
    if (expiresAtMs !== null) {
      expiry = setTimeout(
        () => {
          if (!undoing && undoToast.current) toast.close(undoToast.current);
        },
        Math.max(0, expiresAtMs - Date.now()),
      );
    }
  };

  /** 删除这些截图。返回是否删成（失败时多选保持原样）。 */
  const remove = async (ids: readonly string[]): Promise<boolean> => {
    const order = entries?.map((entry) => entry.id) ?? [];
    const gone = new Set(ids);
    const next = neighbourAfter(order, gone);
    const pinned = entries?.some((entry) => gone.has(entry.id) && entry.pinned) ?? false;
    try {
      const receipt = await deleteCaptures([...ids]);
      focusAfter(next ? tileOpen(next) : emptyStart);
      if (receipt.token)
        offerUndo(
          receipt.token,
          receipt.expiresAtMs,
          receipt.count === 1 ? t("deleted") : t("deletedCount", { count: receipt.count }),
          pinned ? t("deletedPinnedNote") : undefined,
        );
      return true;
    } catch (error) {
      failed(error);
      return false;
    }
  };

  /** 清理未收藏：后端删掉此刻核对为未收藏的截图，钉着的也删（钉图本身留在桌面上）。 */
  const clearUncollected = async () => {
    try {
      const receipt = await clearUncollectedCaptures();
      const gone = new Set(receipt.removedIds);
      const pinned = entries?.some((entry) => gone.has(entry.id) && entry.pinned) ?? false;
      if (receipt.token)
        offerUndo(
          receipt.token,
          receipt.expiresAtMs,
          t("cleaned", { count: receipt.count }),
          pinned ? t("deletedPinnedNote") : undefined,
        );
    } catch (error) {
      failed(error);
    }
  };

  return { pin, pinMany, copy, remove, clearUncollected };
}
