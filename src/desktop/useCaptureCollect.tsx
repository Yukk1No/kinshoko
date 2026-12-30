import { useContext, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { CaptureCollectReceipt } from "../bindings/CaptureCollectReceipt";
import type { CaptureEntry } from "../bindings/CaptureEntry";
import type { SaveDestination } from "../bindings/SaveDestination";
import { captureThumbUrl, collectCaptures, moveCollectedCapture } from "../ipc";
import { errorText, isErrorCode } from "../ipc/commandError";
import { destinationLabel, SaveDestinationDialog, useSaveDestination } from "../library/SaveDestination";
import { capturePrefill } from "../library/savePrefill";
import { beginCaptureMemorySync, type CaptureMemorySync } from "../library/workspaceDirectoriesMirror";
import { useSafeModeSetting } from "../shell/useShellSettings";
import { ObjectSummary } from "../ui/ObjectSummary";
import { type ToastApi, useToast } from "../ui/Toast";
import { captureTime, placeLabel } from "./captureGallery";
import { DeskViewGeneration } from "./desktopMirrors";

type Dialog =
  | { kind: "collect"; ids: string[]; onDone?: (failed: string[]) => void }
  | { kind: "move"; placementId: string; initial: SaveDestination };

/**
 * 对话框里的请求编号：每打开一次对话框是一个新的用户动作；同一次里点“确认”失败后再点沿用同一个编号，
 * 换了目标就是新的动作（后端拒绝同键不同参数）。做完的动作不留编号：同一张、同一位置再收藏要真的再做一次。
 */
function useDialogRequestIds() {
  const last = useRef<{ key: string; id: string } | null>(null);
  return {
    id: (key: string) => {
      if (last.current?.key !== key) last.current = { key, id: crypto.randomUUID() };
      return last.current.id;
    },
    reset: () => {
      last.current = null;
    },
  };
}

// 切到别的侧栏会卸载截图面板，常驻提示仍归同一窗口的 ToastProvider 管理。
type PartialNotices = Map<
  string,
  { sequence: number; destination: string; pending: Set<string>; title: string; reason?: string }
>;
const partialByWindow = new WeakMap<ToastApi, PartialNotices>();

const destinationKey = (d: SaveDestination) => JSON.stringify([d.libraryId, d.folderId]);

// 直存由后端逐次固定位置。先记下同组选图中已返回的新目标，等旧回执到达再比较。
type Batch = {
  ids: string;
  sequence: number;
  requested: string | null;
  newerDestinations: Set<string>;
};
const pendingByWindow = new WeakMap<ToastApi, Set<Batch>>();
let nextBatch = 0;

function beginBatch(toast: ToastApi, ids: string[], destination: SaveDestination | null): Batch {
  const pending = pendingByWindow.get(toast) ?? new Set<Batch>();
  const batch: Batch = {
    ids: JSON.stringify(ids.toSorted()),
    sequence: ++nextBatch,
    requested: destination && destinationKey(destination),
    newerDestinations: new Set(),
  };
  pending.add(batch);
  pendingByWindow.set(toast, pending);
  return batch;
}

function acceptBatch(toast: ToastApi, batch: Batch, destination = batch.requested) {
  const pending = pendingByWindow.get(toast);
  if (!pending?.delete(batch)) return false;
  if (destination !== null && batch.newerDestinations.has(destination)) return false;
  for (const other of pending) {
    if (other.ids !== batch.ids || other.sequence >= batch.sequence) continue;
    if (destination !== null) other.newerDestinations.add(destination);
    // 整次直存被拒时没有回执，保留同组选图最新的重试入口和选择。
    else if (other.requested === null) pending.delete(other);
  }
  return true;
}

function useVisiblePlace(toast: ToastApi) {
  const generation = useContext(DeskViewGeneration);
  const { value, error } = useSafeModeSetting();
  const visible = error === null && value?.on === false && generation === value.generation ? generation : null;
  const current = useRef<number | null>(null);
  useLayoutEffect(() => {
    current.current = visible;
    return () => {
      current.current = null;
      // 提示比侧栏活得久。切换视角或离开侧栏时，在绘制前同时去掉画面和播报里的位置。
      if (visible === null) return;
      for (const [id, notice] of partialByWindow.get(toast) ?? []) {
        toast.update(id, { tone: "error", title: notice.title, description: notice.reason });
      }
    };
  }, [toast, visible]);
  return () => visible !== null && current.current === visible;
}

/**
 * 截图收藏（#149）：点“收藏”直存（后端按截图收藏自己的记忆解析位置，ADR-0016），提示写出实际位置并带“换位置”；
 * “收藏到…”与钉图送来的收藏请求打开选图库与文件夹的对话框。换位置按收藏回执移动这一次收藏，可能还没做完（`pending`）。
 */
export function useCaptureCollect(entries: readonly CaptureEntry[] | null) {
  const { t } = useTranslation("desktop", { keyPrefix: "history" });
  const toast = useToast();
  const canShowPlace = useVisiblePlace(toast);
  const saving = useSaveDestination();
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const requests = useDialogRequestIds();
  const open = (next: Dialog) => {
    requests.reset();
    setDialog(next);
  };

  const offerMove = (placementId: string, initial: SaveDestination) => ({
    label: t("changeLocation"),
    onClick: () => open({ kind: "move", placementId, initial }),
  });

  /** 读回执：写后的记忆、内容已存下后的警告、成功提示；返回没收成的截图（多选时它们保持选中）。 */
  const settle = (
    receipt: CaptureCollectReceipt,
    offer: boolean,
    sync: CaptureMemorySync,
    batch: Batch,
  ): string[] | null => {
    sync.settle(receipt.memory);
    for (const warning of receipt.warnings) toast.error(errorText(warning));
    const done = receipt.items.filter((item) => item.status !== "failed" && item.status !== "skipped");
    const failed = receipt.items.filter((item) => item.status === "failed" || item.status === "skipped");
    const failure = failed.find((item) => item.status === "failed");
    const failedIds = failed.map((item) => item.captureId);
    const place = done.length > 0 && !receipt.privateSummary ? placeLabel(receipt.placeLabelParts) : null;

    // 迟到的成功也能补完原目标的旧提示，但不能收起更新批次的失败。
    const destination = destinationKey(receipt.destination);
    const notices: PartialNotices = partialByWindow.get(toast) ?? new Map();
    for (const [id, notice] of notices) {
      if (notice.sequence >= batch.sequence || notice.destination !== destination) continue;
      for (const item of done) notice.pending.delete(item.captureId);
      if (notice.pending.size === 0) toast.close(id);
    }

    if (!acceptBatch(toast, batch, destination)) return null;
    if (!done.length) {
      if (failure) toast.error(errorText(failure.error));
    } else if (failed.length) {
      // 同一批只提示一次。等待时可能改选，张数以回执为准。
      const title = t("partlyCollected", { saved: done.length, remaining: failed.length });
      const reason = failure && errorText(failure.error);
      const id = toast.error(title, {
        onClose: () => notices.delete(id),
        description: (
          <span className="k-parts">
            {reason && <span>{reason}</span>}
            {place && canShowPlace() && <span>{place}</span>}
          </span>
        ),
      });
      notices.set(id, { sequence: batch.sequence, destination, pending: new Set(failedIds), title, reason });
      partialByWindow.set(toast, notices);
    } else {
      const single = done.length === 1 ? done[0] : null;
      const placement = single && "placementId" in single ? single.placementId : null;
      toast.show({
        title: single
          ? place
            ? t("collectedTo", { place })
            : t("collected")
          : t("collectedBatch", { count: done.length }),
        description: !single && place ? place : undefined,
        tone: "success",
        action: offer && placement && place ? offerMove(placement, receipt.destination) : undefined,
      });
    }
    return failedIds;
  };

  /**
   * 直存。每次点击是新的动作；整个动作没做成时，提示上的“重试”沿用这次的 `requestId`。
   * `onDone` 拿到没收成的截图，第一次与每次重试都给（多选时据此只留失败的几张）。
   */
  const collect = (ids: string[], onDone?: (failed: string[]) => void) => {
    const requestId = crypto.randomUUID();
    const attempt = async () => {
      const batch = beginBatch(toast, ids, null);
      const sync = beginCaptureMemorySync(requestId);
      try {
        const failed = settle(await collectCaptures(ids, null, requestId), true, sync, batch);
        if (failed) onDone?.(failed);
      } catch (error) {
        if (!acceptBatch(toast, batch)) return;
        // 退场中的按钮还能收到第二次点击。每条失败提示只发起一次重试。
        let retried = false;
        const retry = () => {
          if (retried) return;
          retried = true;
          void attempt();
        };
        toast.error(errorText(error), { action: { label: t("retry"), onClick: retry } });
      } finally {
        sync.cancel();
      }
    };
    return attempt();
  };

  const collectTo = (ids: string[], onDone?: (failed: string[]) => void) => open({ kind: "collect", ids, onDone });

  const moveTo = async (placementId: string, destination: SaveDestination, requestId: string) => {
    const sync = beginCaptureMemorySync(requestId);
    try {
      const receipt = await moveCollectedCapture(placementId, destination, requestId);
      if (receipt.status === "pending") {
        // 已决定、还没做完：后端会接着做完。提示上的“重试”用同一个 requestId 取进度，不会再移一次。
        toast.error(errorText(receipt.reason), {
          action: {
            label: t("retry"),
            onClick: () => void moveTo(placementId, destination, requestId).catch(moveFailed),
          },
        });
        return;
      }
      sync.settle(receipt.memory, { invalidateOnReplayWithoutMemory: true });
      for (const warning of receipt.warnings) toast.error(errorText(warning));
      toast.show({
        title: t("movedTo", { place: destinationLabel(receipt.actualDestination, saving.providers) }),
        tone: "success",
      });
    } finally {
      sync.cancel();
    }
  };
  const moveFailed = (error: unknown) => toast.error(errorText(error));

  const entry = (id: string) => entries?.find((e) => e.id === id);
  const dialogs =
    dialog?.kind === "collect" ? (
      <SaveDestinationDialog
        title={t("collectTitle")}
        summary={<CollectSummary ids={dialog.ids} entry={entry} />}
        confirmLabel={t("collectConfirm")}
        onClose={() => setDialog(null)}
        initial={capturePrefill(saving.memory.captureDestination, saving.providers)}
        onConfirm={async (destination) => {
          const requestId = requests.id(`${dialog.ids.join(",")}:${destinationKey(destination)}`);
          const sync = beginCaptureMemorySync(requestId);
          const batch = beginBatch(toast, dialog.ids, destination);
          try {
            const receipt = await collectCaptures(dialog.ids, destination, requestId);
            // 一张都没收成：留在对话框里写出原因，可以换个位置再试。
            const first = receipt.items.find((item) => item.status === "failed");
            if (first && "error" in first && receipt.items.every((item) => item.status === "failed")) throw first.error;
            // 先读回执（记忆、警告、提示），再交给调用方；不能写成 onDone?.(settle(…))，没有回调时 settle 不会执行。
            const failed = settle(receipt, false, sync, batch);
            if (failed) dialog.onDone?.(failed);
          } catch (error) {
            if (acceptBatch(toast, batch)) throw error;
          } finally {
            sync.cancel();
          }
        }}
      />
    ) : dialog?.kind === "move" ? (
      <SaveDestinationDialog
        title={t("changeLocationTitle")}
        confirmLabel={t("changeLocationConfirm")}
        onClose={() => setDialog(null)}
        initial={dialog.initial}
        onConfirm={(destination) =>
          moveTo(
            dialog.placementId,
            destination,
            requests.id(`${dialog.placementId}:${destinationKey(destination)}`),
          ).catch((error) => {
            // 这张图已不能换位置（凭据失效、已被别处引用）：再试也一样，关掉对话框只留提示。
            if (isErrorCode(error, "captureMoveConflict")) {
              moveFailed(error);
              return;
            }
            throw error;
          })
        }
      />
    ) : null;

  return { collect, collectTo, dialogs };
}

/** 收藏对话框里要收藏的截图：缩略图（几张时叠起来），一张时写时间与尺寸，几张时写张数。 */
function CollectSummary({ ids, entry }: { ids: string[]; entry: (id: string) => CaptureEntry | undefined }) {
  const { t } = useTranslation("desktop", { keyPrefix: "history" });
  const shown = ids.length === 1 ? entry(ids[0]) : undefined;
  return (
    <ObjectSummary
      compact
      thumbs={ids.slice(0, 3).map((id) => captureThumbUrl(id, 128))}
      title={
        ids.length !== 1
          ? t("collectCount", { count: ids.length })
          : shown
            ? captureTime(shown.createdAt)
            : t("unnamed")
      }
      facts={shown && `${shown.width} × ${shown.height}`}
    />
  );
}
