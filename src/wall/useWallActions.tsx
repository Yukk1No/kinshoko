import { useFrozenActions } from "./useFrozenActions";
import type { FrozenSelection } from "../workspace/frozenSelection";
import { useRef, useState, type ReactNode } from "react";
import type { LibraryBatchFailure } from "../bindings/LibraryBatchFailure";
import type { ScreenRect } from "../bindings/ScreenRect";
import type { WorkspaceSourceTarget } from "../bindings/WorkspaceSourceTarget";
import {
  clipboardHasImage,
  copyReferenceImage,
  newReferenceDesk,
  pinReference,
  referenceGroups,
  revealReferenceImage,
  workspaceEditSources,
  workspaceImage,
  workspaceSourceGroup,
} from "../ipc";
import { PermanentDeleteConfirm } from "../library/SelectionPanel";
import { libraryFailures, PermanentDeleteBatchConfirm } from "../library/PermanentDeleteBatch";
import type { BrowserCard } from "./Wall";
import { pagesOf } from "./imageSets";
import type { ImportSource, WallMenuActions } from "./WallMenu";
import { useToast } from "../ui/Toast";
import { i18n } from "../i18n";
import { errorText } from "../ipc/commandError";
import { folderLibraryOf, putTargets, showPut } from "./putInFolder";
import { leavesView, removalIntent, removeLeaving, type RemoveCards, type SourceRef } from "./removal";

/** 一次最多钉住的张数；超过时只钉前这么多张，再用轻提示说明。 */
export const PIN_LIMIT = 20;
/** 多张钉图依次错开的距离（CSS 像素）。 */
const PIN_STAGGER = 28;

type Point = { x: number; y: number };

/**
 * 多张钉图的位置：从指针位置起，每张向右下错开一点。钉图以给出的矩形中心出现，
 * 所以这里只给中心（窗口客户区的物理像素，与查看器钉图同一坐标）。
 */
export function staggeredPins(point: Point, count: number, dpr: number, offset = 0): ScreenRect[] {
  return Array.from({ length: count }, (_, i) => ({
    x: Math.round((point.x + (offset + i) * PIN_STAGGER) * dpr) - 1,
    y: Math.round((point.y + (offset + i) * PIN_STAGGER) * dpr) - 1,
    width: 2,
    height: 2,
  }));
}

/** 换成空桌面，成功后钉图：钉下的第一张开出新参考组，原来那一组留着。没换成时不钉，免得钉进原来那一组。 */
export function startNewGroup(pin: () => void, onError: (message: string) => void) {
  newReferenceDesk().then(pin, (e) => onError(errorText(e)));
}

/** 卡片显示的那份来源。 */
const targetOf = (card: BrowserCard): WorkspaceSourceTarget => ({
  libraryId: card.libraryId,
  imageId: card.imageId,
  contentId: card.id,
});

/** 这一份来源。 */
const same = (target: SourceRef) => (s: SourceRef) => s.libraryId === target.libraryId && s.imageId === target.imageId;

export type WallActionsOptions = {
  frozen?: FrozenSelection;
  loadedCards?: BrowserCard[];
  libraryName?: (id: string) => string;
  safe: boolean;
  canActOnSelection?: () => boolean;
  selectionIsCurrent: (completed?: ReadonlySet<string>) => boolean;
  onOpen: (card: BrowserCard) => void;
  onCrop: (card: BrowserCard) => void;
  onInspect: (card: BrowserCard) => void;
  /** 整理写入后：重新浏览并刷新词表。 */
  onChanged: () => void;
  /** 先把卡片从墙上移走（#290），说明为什么离开（#181）；返回结束函数，后端做完后带上没做成的卡片调用（全部做成时为空）。 */
  removeCards?: RemoveCards;
  /** 画师点击轻提示里的“撤销”时立即通知，供离场演出层立刻中止正在播放的副本。 */
  onUndo?: () => void;
  onClearSelection: (completed?: ReadonlySet<string>) => void;
  onError: (message: string) => void;
  /** 成功的轻提示（例如“已复制图片”）。 */
  onNotice: (message: string) => void;
  importFrom: (source: ImportSource) => void;
  /** 从剪贴板导入的入口（导入菜单）；剪贴板没有图片等原因以 reject 给出。 */
  importClipboard: () => Promise<void>;
  selectAll: () => void;
  setDensity: (value: number) => void;
};

/**
 * 图片墙右键菜单与快捷键背后的动作：钉住（最多 20 张，超过只钉前 20 张）、按来源整理（移到回收站后可撤销）、加入参考组、
 * 彻底删除（先确认受影响的参考组）、复制图片、在资源管理器中显示与从剪贴板导入（#105）。
 * 整摞（#418）：整理（删除、还原、移文件夹、分级）与彻底删除作用于它的全部页，钉住与加入参考组只取封面。
 * dialogs 由调用方放进界面。
 */
export function useWallActions(o: WallActionsOptions): {
  actions: WallMenuActions;
  frozenActions: WallMenuActions;
  dialogs: ReactNode;
} {
  const options = useRef(o);
  options.current = o;
  const toast = useToast();
  const [purging, setPurging] = useState<{
    pages: BrowserCard[];
    selectionIsCurrent: WallActionsOptions["selectionIsCurrent"];
    clear: WallActionsOptions["onClearSelection"];
  } | null>(null);
  const canActOnSelection = () => options.current.canActOnSelection?.() ?? true;

  const pinNow = async (cards: BrowserCard[], point: Point) => {
    const { onError } = options.current;
    const rects = staggeredPins(point, cards.length, window.devicePixelRatio);
    // 依次钉住：后钉的盖在先钉的上面，错开的顺序与图片墙一致。
    for (const [i, card] of cards.entries()) {
      const target = targetOf(card);
      try {
        await pinReference(target.libraryId, target.imageId, null, rects[i]);
      } catch (e) {
        onError(i18n.t("common:image.pinFailed", { error: errorText(e) }));
        return false;
      }
    }
    return true;
  };

  /** 卡片来源里写着的图库名；没有时用 id。 */
  const libraryName = (libraryId: string) =>
    cardsNamed.current.flatMap((card) => card.sources ?? []).find((source) => source.libraryId === libraryId)
      ?.libraryName ?? libraryId;
  const cardsNamed = useRef<BrowserCard[]>([]);
  /**
   * 加入参考组跨图库逐张执行（ADR-0008；整理走一次批量命令，见 `edit`）：后端按需把可写句柄切到每张图的图库；一个图库失败（断连等）时
   * 其他图库照常完成，最后按图库报告没完成的原因。按图库分组依次做（按图库第一次出现的顺序）：
   * 可写句柄每个图库只切一次；一个图库失败（例如导入一直没收尾、等到上限）后跳过它剩下的图，
   * 不让每张图各等一次上限，其他图库也不必跟着等。
   */
  const eachCard = async (
    cards: BrowserCard[],
    report: (failures: string) => string,
    run: (target: WorkspaceSourceTarget) => Promise<unknown>,
  ) => {
    cardsNamed.current = cards;
    const byLibrary = new Map<string, { card: BrowserCard; target: WorkspaceSourceTarget }[]>();
    for (const card of cards) {
      const target = targetOf(card);
      const group = byLibrary.get(target.libraryId);
      if (group) group.push({ card, target });
      else byLibrary.set(target.libraryId, [{ card, target }]);
    }
    const failed: { libraryId: string; error: unknown }[] = [];
    /** 已完成的图：有图库失败时，撤销只作用于这些。 */
    const succeeded: BrowserCard[] = [];
    for (const [libraryId, entries] of byLibrary) {
      for (const { card, target } of entries) {
        try {
          await run(target);
          succeeded.push(card);
        } catch (e) {
          failed.push({ libraryId, error: e });
          break;
        }
      }
    }
    if (failed.length) options.current.onError(report(libraryFailures(failed, libraryName)));
    return { ok: failed.length === 0, succeeded };
  };

  const actions: WallMenuActions = {
    open: (card) => options.current.onOpen(card),
    crop: (card) => options.current.onCrop(card),
    inspectSources: (card) => options.current.onInspect(card),
    importFrom: (source) => options.current.importFrom(source),
    selectAll: () => options.current.selectAll(),
    setDensity: (value) => options.current.setDensity(value),
    copy(card) {
      if (!canActOnSelection()) return;
      const { onNotice, onError } = options.current;
      const target = targetOf(card);
      copyReferenceImage(target.libraryId, target.imageId).then(
        () => onNotice(i18n.t("common:image.copied")),
        (e) => onError(i18n.t("common:image.copyFailed", { error: errorText(e) })),
      );
    },
    reveal(card) {
      const { onError } = options.current;
      const target = targetOf(card);
      revealReferenceImage(target.libraryId, target.imageId).catch((e) =>
        onError(i18n.t("common:image.revealFailed", { error: errorText(e) })),
      );
    },
    importClipboard() {
      const { importClipboard, onError } = options.current;
      importClipboard().catch((e) => onError(errorText(e)));
    },
    clipboardHasImage: () => clipboardHasImage(),
    pin(cards, point) {
      if (!canActOnSelection()) return;
      if (cards.length <= PIN_LIMIT) {
        void pinNow(cards, point);
        return;
      }
      // 超过上限不弹确认：钉住前 PIN_LIMIT 张，再告诉画师只钉了这么多。
      void pinNow(cards.slice(0, PIN_LIMIT), point).then((ok) => {
        if (ok)
          toast.show({
            title: i18n.t("wall:notice.pinnedFirst", { count: PIN_LIMIT }),
            description: i18n.t("wall:notice.pinLimit", { count: PIN_LIMIT }),
            tone: "success",
          });
      });
    },
    edit(stacks, edits, clear) {
      const { safe, onChanged, onClearSelection, onError, removeCards } = options.current;
      const cards = pagesOf(stacks);
      cardsNamed.current = cards;
      const entries = cards.map((card) => ({ card, target: targetOf(card) }));
      // 移到回收站与还原让卡片离开当前视图：先移走，不等后端与整墙重读（#290）。别的来源还让它留在视图里的卡片不动。
      const intent = removalIntent(edits);
      const moved = intent
        ? entries.filter(({ card, target }) => leavesView(card, same(target))).map(({ card }) => card)
        : [];
      const putBack = intent && moved.length ? removeCards?.(moved, intent) : undefined;
      void (async () => {
        try {
          // 一次调用：后端按图库分组，每个图库只切一次可写句柄、整理一次；一个图库失败不影响其他图库（ADR-0008）。
          let failed: LibraryBatchFailure[];
          try {
            failed = await workspaceEditSources(
              entries.map(({ target }) => target),
              safe,
              edits,
            );
          } catch (e) {
            putBack?.(moved);
            onError(i18n.t("wall:notice.organizeFailed", { error: errorText(e) }));
            return;
          }
          const failedLibraries = new Set(failed.map((f) => f.libraryId));
          const succeeded = entries
            .filter(({ target }) => !failedLibraries.has(target.libraryId))
            .map(({ card }) => card);
          if (putBack) {
            const succeededSet = new Set(succeeded);
            putBack(moved.filter((card) => !succeededSet.has(card)));
          }
          if (failed.length) {
            onError(i18n.t("wall:notice.librariesNotOrganized", { failures: libraryFailures(failed, libraryName) }));
          }
          if (!failed.length && clear) onClearSelection();
          // 移到回收站能撤销，所以不先确认：直接做，再给一个带“撤销”的轻提示。有图库失败时，已移走的那部分照样能撤销。
          if (succeeded.length > 0 && edits.length === 1 && edits[0].kind === "delete") {
            toast.show({
              title: i18n.t("wall:notice.trashed"),
              description:
                succeeded.length > 1 ? i18n.t("wall:notice.trashedCount", { count: succeeded.length }) : undefined,
              tone: "success",
              action: {
                kind: "undo",
                onClick: () => {
                  options.current.onUndo?.();
                  actions.edit(succeeded, [{ kind: "restore" }], false);
                },
              },
            });
          }
        } finally {
          onChanged();
        }
      })();
    },
    putInFolder(cards, put) {
      if (!canActOnSelection() || !o.selectionIsCurrent()) return;
      const pages = pagesOf(cards);
      if (folderLibraryOf(pages) !== put.libraryId) return;
      const { safe, onError, onChanged, onClearSelection } = o;
      const targets = pages.map(targetOf);
      void putTargets(targets, safe, put)
        .then((changes) => {
          if (changes.length && put.from !== null && o.selectionIsCurrent()) onClearSelection();
          showPut(toast, put, changes, options);
        })
        .catch((e) => onError(i18n.t("wall:notice.organizeFailed", { error: errorText(e) })))
        .finally(onChanged);
    },
    addToGroup(cards, groupId, point) {
      if (!canActOnSelection()) return;
      const { safe } = options.current;
      // 加进桌面上的参考组就是钉到桌面上：与“钉住”一样钉在右键处、依次错开。
      const rects = point ? staggeredPins(point, cards.length, window.devicePixelRatio) : [];
      let i = 0;
      void eachCard(
        cards,
        (failures) => i18n.t("wall:notice.librariesNotAddedToGroup", { failures }),
        (target) => workspaceSourceGroup(target, safe, groupId, rects[i++] ?? null),
      );
    },
    newGroup(cards, point) {
      if (!canActOnSelection()) return;
      startNewGroup(() => actions.pin(cards, point), options.current.onError);
    },
    purge(cards) {
      if (!canActOnSelection()) return;
      // 多张可以跨图库（ADR-0008）：后端按图库分组，逐组切换可写句柄删除。
      const pages = pagesOf(cards);
      cardsNamed.current = pages;
      const { selectionIsCurrent, onClearSelection } = options.current;
      setPurging({ pages, selectionIsCurrent, clear: onClearSelection });
    },
    inFolder: (card, folderId) => {
      const target = targetOf(card);
      return workspaceImage(target.libraryId, target.imageId).then((detail) =>
        detail.folders.some((folder) => folder.id === folderId),
      );
    },
    groups: () => referenceGroups(),
  };

  const purgeTarget = purging?.pages.length === 1 ? targetOf(purging.pages[0]) : undefined;
  /** 确认彻底删除后先移走卡片，没删成的放回（#181）。 */
  const removeFromWall = (gone: (source: SourceRef) => boolean) =>
    removeLeaving(purging?.pages ?? [], gone, "purge", options.current.removeCards);
  const closePurge = () => setPurging((open) => (open === purging ? null : open));
  const purged = (completed?: ReadonlySet<string>) => {
    closePurge();
    purging?.clear(completed);
    options.current.onChanged();
  };
  const dialogs = (
    <>
      {purging && purgeTarget && (
        <PermanentDeleteConfirm
          libraryId={purgeTarget.libraryId}
          ids={[purgeTarget.imageId]}
          safeMode={o.safe}
          selectionIsCurrent={purging.selectionIsCurrent}
          removeFromWall={removeFromWall}
          onDone={purged}
          onCancel={closePurge}
          onError={(message) => options.current.onError(message)}
        />
      )}
      {purging && !purgeTarget && (
        <PermanentDeleteBatchConfirm
          safeMode={o.safe}
          targets={purging.pages.map(targetOf)}
          libraryName={libraryName}
          selectionIsCurrent={purging.selectionIsCurrent}
          removeFromWall={removeFromWall}
          onDone={purged}
          onCancel={closePurge}
          onError={(message) => options.current.onError(message)}
        />
      )}
    </>
  );
  const frozen = useFrozenActions(o, actions);
  return {
    actions: {
      ...actions,
      edit: (...args) => {
        if (canActOnSelection()) actions.edit(...args);
      },
    },
    frozenActions: frozen.actions,
    dialogs: (
      <>
        {dialogs}
        {frozen.dialog}
      </>
    ),
  };
}
