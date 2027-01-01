import { useRef, type RefObject } from "react";
import { useTranslation } from "react-i18next";
import type { GroupSummary } from "../bindings/GroupSummary";
import {
  deleteReferenceGroup,
  forgetPruneUndo,
  pruneUnpinnedMembers,
  purgeDeletedReferenceGroup,
  removeDeskGroupMember,
  repinAllGroupMembers,
  restoreReferenceGroup,
  showGroupMember,
  splitOffReferenceGroup,
  undoPruneUnpinned,
  undoSplitOff,
} from "../ipc";
import type { PruneUndoToken } from "../ipc/groups";
import { errorText } from "../ipc/commandError";
import { useToast } from "../ui/Toast";
import { GROUP_ROW } from "./DeskGroupList";
import { firstOf, type FocusPick } from "./deskFocus";
import { isClosed, type Entry, type TileRegion } from "./groupMembers";
import { groupLabel } from "./groupLabel";

// 焦点回退的落点（deskFocus.ts）。
const TILES = (region: TileRegion) => `[data-region="${region}"] .desk-plate-body`;
/** 页标题（换组的入口）。桌面空着时没有它，落到名单第一行；名单也空着时落到底边的“导入参考组包”。 */
export const TITLE = ".desk-title";
export const HOME: readonly string[] = [`.desk-group-list.is-home button${GROUP_ROW}`, ".side-foot button"];
const lastOf =
  (selector: string): FocusPick =>
  (root) => {
    const all = root.querySelectorAll<HTMLElement>(selector);
    return all[all.length - 1] ?? null;
  };
const tilesOf = (region: TileRegion) => (root: HTMLElement) => [...root.querySelectorAll<HTMLElement>(TILES(region))];
const memberOf = (el: HTMLElement) => el.closest<HTMLElement>(".desk-plate")?.dataset.member;

/** 撤销记录各只有最近一次那份：移出（一张或不在桌面上的）共用一份，移到新参考组一份。 */
type UndoSlot = "prune" | "split";

/**
 * 参考组侧栏里会改参考组、做完给提示的操作（全部钉上、移出不在桌面上的、移出一张、移到新参考组、删除）：
 * 调命令、给带“撤销”的轻提示、按钮随操作卸载时把焦点放回这一页里（`focusAfter`，见 deskFocus.ts）。
 */
export function useDeskGroupActions(paneRef: RefObject<HTMLElement | null>, focusAfter: (pick: FocusPick) => void) {
  const { t } = useTranslation("desktop");
  const toast = useToast();

  const run = async <T>(action: () => Promise<T>, done?: (value: T) => string | null) => {
    try {
      const value = await action();
      const text = done?.(value);
      if (text) toast.show({ title: text, tone: "success" });
    } catch (e) {
      toast.error(errorText(e));
    }
  };

  /** 批量动作做完之前不再接同一个（连点两下）；按钮不变灰，免得焦点先掉出去。 */
  const busy = useRef(false);
  const once = async (action: () => Promise<void>) => {
    if (busy.current) return;
    busy.current = true;
    try {
      await run(action);
    } finally {
      busy.current = false;
    }
  };

  /**
   * 新的“撤销”提示出来时关掉同一份记录的旧提示，旧提示上的“撤销”不会撤到新的那次上。撤销写不进时记录还在，
   * 错误提示上带“撤销”再试一次。移出的提示关掉（没有撤销）时放掉后端留着的截图字节。
   */
  const undoToasts = useRef(new Map<UndoSlot, string>());
  const offerUndo = (
    slot: UndoSlot,
    shown: { title: string; description?: string } | { error: unknown; description?: string },
    undo: () => Promise<void>,
    forget?: () => void,
  ) => {
    const previous = undoToasts.current.get(slot);
    if (previous) toast.close(previous);
    let undoing = false;
    const action = {
      kind: "undo" as const,
      onClick: () => {
        undoing = true;
        void undo().catch((error) => {
          // 等回执时又移出了别的：那次的“撤销”留着，这次只报告失败。
          if (undoToasts.current.get(slot) === id) offerUndo(slot, { error }, undo, forget);
          else toast.error(errorText(error), { description: shown.description });
        });
      },
    };
    const onClose = forget && (() => !undoing && forget());
    const id =
      "title" in shown
        ? toast.show({ title: shown.title, description: shown.description, tone: "success", action, onClose })
        : toast.error(errorText(shown.error), { action, description: shown.description, onClose });
    undoToasts.current.set(slot, id);
  };

  const forgetting = (token: PruneUndoToken) => () => {
    // 忽略失败：放不掉只是多占一会儿内存，下一次移出会盖掉它。
    void forgetPruneUndo(token).catch(() => {});
  };
  const offerPruneUndo = (token: PruneUndoToken, title: string, description?: string) =>
    offerUndo("prune", { title, description }, () => undoPruneUnpinned(token), forgetting(token));

  const repinAll = (groupId: string) =>
    once(async () => {
      focusAfter(firstOf(TILES("pinned"), TITLE));
      const { failed } = await repinAllGroupMembers(groupId);
      if (failed > 0) toast.error(t("deskPanel.repinFailed", { count: failed }));
    });

  const prune = (groupId: string, captures: number) =>
    once(async () => {
      focusAfter(firstOf(lastOf(TILES("pinned")), TITLE, ...HOME));
      const { count, token } = await pruneUnpinnedMembers(groupId);
      if (count > 0 && token) {
        offerPruneUndo(
          token,
          t("deskPanel.pruned", { count }),
          captures > 0 ? t("deskPanel.prunedCaptures", { count: captures }) : undefined,
        );
      }
    });

  const neighbour = (region: TileRegion, id: string, missing: FocusPick): FocusPick => {
    const tiles = tilesOf(region);
    const at = tiles(paneRef.current ?? document.body).findIndex((el) => memberOf(el) === id);
    if (at < 0) return missing;
    return (root) => {
      const remaining = tiles(root);
      return remaining[at] ?? remaining[at - 1] ?? null;
    };
  };

  const removeMember = (groupId: string, entry: Entry, region: TileRegion) =>
    run(async () => {
      // 同一块的下一张（卸载后它占了这个位置）、上一张；这一块空了到另一块、页标题；参考组随之消失时到名单。
      focusAfter(
        firstOf(
          neighbour(region, entry.member.id, firstOf(TILES(region))),
          lastOf(TILES(region === "pinned" ? "closed" : "pinned")),
          TITLE,
          ...HOME,
        ),
      );
      const token = await removeDeskGroupMember(groupId, entry.member.id);
      // 那组已经不在桌面上时没有撤销记录，不给“撤销”。
      if (token) {
        const isCapture = "captureFile" in entry.member;
        offerPruneUndo(
          token,
          t("deskPanel.removed"),
          isCapture ? t("deskPanel.prunedCaptures", { count: 1 }) : undefined,
        );
      }
    });

  /**
   * 显示一张：不在桌面上的那张钉出来后，它原来那格卸载。焦点到托盘里的下一张、上一张；托盘空了到桌面上那块的
   * 同一张；都没有时到桌面上的第一张、页标题、名单。
   */
  const showMember = (groupId: string, entry: Entry) =>
    run(async () => {
      if (isClosed(entry)) {
        focusAfter(
          firstOf(
            neighbour("closed", entry.member.id, () => null),
            (root) => tilesOf("pinned")(root).find((el) => memberOf(el) === entry.member.id) ?? null,
            TILES("pinned"),
            TITLE,
            ...HOME,
          ),
        );
      }
      await showGroupMember(groupId, entry.member.id);
    });

  const split = (day: string) =>
    run(async () => {
      // 换到新的那组：落在它的页标题上，读屏先报出是哪一组。
      focusAfter(firstOf(TITLE));
      const done = await splitOffReferenceGroup(day);
      if (!done) return;
      offerUndo(
        "split",
        done.switchError
          ? { error: done.switchError, description: t("deskPanel.splitNotShown") }
          : { title: t("deskPanel.splitDone") },
        undoSplitOff,
      );
    });

  /** 删除能撤销，所以不先确认：直接删，再给带“撤销”的轻提示。提示关了还没撤销就真正删除暂放的那份。 */
  const removeGroup = (g: GroupSummary) =>
    run(async () => {
      const deleted = await deleteReferenceGroup(g.id);
      const description = groupLabel(g);
      let state: "deleted" | "restoring" | "restored" | "retry" = "deleted";
      const undo = async () => {
        if (state === "restoring" || state === "restored") return;
        state = "restoring";
        try {
          await restoreReferenceGroup(deleted);
          state = "restored";
        } catch (e) {
          state = "retry";
          toast.error(errorText(e), { description, undo });
        }
      };
      toast.show({
        title: t("groups.deleted"),
        description,
        tone: "success",
        undo,
        onClose: () => {
          // 撤销也会关掉原提示。只在从未尝试恢复时清理，失败后由错误提示接手。
          // 忽略失败：暂放内容会在程序下次启动时清理。
          if (state === "deleted") void purgeDeletedReferenceGroup(deleted.groupId).catch(() => {});
        },
      });
    });

  return { run, repinAll, prune, removeMember, showMember, split, removeGroup };
}
