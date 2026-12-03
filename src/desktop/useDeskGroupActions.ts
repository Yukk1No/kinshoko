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
import type { TileRegion } from "./ActiveDeskCard";
import { firstOf, type FocusPick } from "./deskFocus";
import { isClosed, type Entry } from "./DeskGroupMembers";
import { groupLabel } from "./groupLabel";

// 焦点回退的落点（deskFocus.ts）。
export const CARD = ".desk-active-card";
const CARD_TILES = (region: TileRegion) => `${CARD} [data-region="${region}"] .desk-group-tile-body`;
export const CARD_HEAD = `${CARD} .desk-card-head button`;
export const FIRST_ROW = ".desk-groups-list .desk-group-head";
const IMPORT = ".side-foot button";
const lastOf =
  (selector: string): FocusPick =>
  (root) => {
    const all = root.querySelectorAll<HTMLElement>(selector);
    return all[all.length - 1] ?? null;
  };
const tilesOf = (region: TileRegion) => (root: HTMLElement) => [
  ...root.querySelectorAll<HTMLElement>(CARD_TILES(region)),
];
const memberOf = (el: HTMLElement) => el.closest<HTMLElement>(".desk-group-tile")?.dataset.member;
const either =
  (...picks: FocusPick[]): FocusPick =>
  (root) => {
    for (const pick of picks) {
      const found = pick(root);
      if (found) return found;
    }
    return null;
  };

/** 撤销记录各只有最近一次那份：移出（一张或已关闭的）共用一份，移到新参考组一份。 */
type UndoSlot = "prune" | "split";

/**
 * 参考组侧栏里会改参考组、做完给提示的操作（全部钉上、移出已关闭、移出一张、移到新参考组、删除）：
 * 调命令、给带“撤销”的轻提示、按钮随操作卸载时把焦点放回卡片里（`focusAfter`，见 deskFocus.ts）。
 */
export function useDeskGroupActions(paneRef: RefObject<HTMLElement | null>, focusAfter: (pick: FocusPick) => void) {
  const { t } = useTranslation("desktop");
  const toast = useToast();

  /** 批量动作做完之前不再接同一个（连点两下）；按钮不变灰，免得焦点先掉出去。 */
  const busy = useRef(false);
  const once = async (action: () => Promise<void>) => {
    if (busy.current) return;
    busy.current = true;
    try {
      await action();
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
      label: t("groups.undo"),
      onClick: () => {
        undoing = true;
        void undo().catch((error) => offerUndo(slot, { error }, undo, forget));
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
      focusAfter(either(firstOf(CARD_TILES("pinned")), firstOf(CARD_HEAD)));
      try {
        const { failed } = await repinAllGroupMembers(groupId);
        if (failed > 0) toast.error(t("deskPanel.repinFailed", { count: failed }));
      } catch (e) {
        toast.error(errorText(e));
      }
    });

  const prune = (groupId: string, captures: number) =>
    once(async () => {
      focusAfter(either(lastOf(CARD_TILES("pinned")), firstOf(CARD_HEAD, FIRST_ROW, IMPORT)));
      try {
        const { count, token } = await pruneUnpinnedMembers(groupId);
        if (count > 0 && token) {
          offerPruneUndo(
            token,
            t("deskPanel.pruned", { count }),
            captures > 0 ? t("deskPanel.prunedCaptures", { count: captures }) : undefined,
          );
        }
      } catch (e) {
        toast.error(errorText(e));
      }
    });

  const removeMember = async (groupId: string, entry: Entry, region: TileRegion) => {
    const tiles = tilesOf(region);
    const at = tiles(paneRef.current ?? document.body).findIndex((el) => memberOf(el) === entry.member.id);
    // 同一区的下一张（卸载后它占了这个位置）、上一张；这一区空了到另一区、卡片标题行；参考组随之消失时到列表。
    focusAfter(
      either(
        (root) => tiles(root)[Math.max(0, at)] ?? tiles(root)[at - 1] ?? null,
        lastOf(CARD_TILES(region === "pinned" ? "closed" : "pinned")),
        firstOf(CARD_HEAD, FIRST_ROW, IMPORT),
      ),
    );
    try {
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
    } catch (e) {
      toast.error(errorText(e));
    }
  };

  /**
   * 显示一张：已关闭的那张钉出来后，凹槽里那格卸载。焦点到凹槽里的下一张、上一张；凹槽空了或折着时到钉着那区的
   * 同一张；都没有时到钉着的第一张、卡片标题行、列表。
   */
  const showMember = async (groupId: string, entry: Entry) => {
    if (isClosed(entry)) {
      const closed = tilesOf("closed");
      const at = closed(paneRef.current ?? document.body).findIndex((el) => memberOf(el) === entry.member.id);
      focusAfter(
        either(
          (root) => (at < 0 ? null : (closed(root)[at] ?? closed(root)[at - 1] ?? null)),
          (root) => tilesOf("pinned")(root).find((el) => memberOf(el) === entry.member.id) ?? null,
          firstOf(CARD_TILES("pinned"), CARD_HEAD, FIRST_ROW),
        ),
      );
    }
    try {
      await showGroupMember(groupId, entry.member.id);
    } catch (e) {
      toast.error(errorText(e));
    }
  };

  const split = async (day: string) => {
    focusAfter(either(firstOf(CARD_TILES("pinned"), CARD_TILES("closed")), firstOf(CARD_HEAD)));
    try {
      const done = await splitOffReferenceGroup(day);
      if (!done) return;
      offerUndo(
        "split",
        done.switchError
          ? { error: done.switchError, description: t("deskPanel.splitNotShown") }
          : { title: t("deskPanel.splitDone") },
        undoSplitOff,
      );
    } catch (e) {
      toast.error(errorText(e));
    }
  };

  /** 删除能撤销，所以不先确认：直接删，再给带“撤销”的轻提示。提示关了还没撤销就真正删除暂放的那份。 */
  const removeGroup = async (g: GroupSummary) => {
    let undone = false;
    try {
      const deleted = await deleteReferenceGroup(g.id);
      toast.show({
        title: t("groups.deleted"),
        description: groupLabel(g),
        tone: "success",
        action: {
          label: t("groups.undo"),
          onClick: () => {
            undone = true;
            restoreReferenceGroup(deleted).catch((e) => toast.error(errorText(e)));
          },
        },
        onClose: () => {
          // 忽略失败：删不掉的暂放内容由程序下次启动时清掉，界面上参考组已经删除。
          if (!undone) void purgeDeletedReferenceGroup(g.id).catch(() => {});
        },
      });
    } catch (e) {
      toast.error(errorText(e));
    }
  };

  return { repinAll, prune, removeMember, showMember, split, removeGroup };
}
