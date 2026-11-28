import { useSyncExternalStore } from "react";
import { ArrowDownToLine, Check, Heart, LoaderCircle } from "lucide-react";
import { Tip } from "../../../src/ui/Tip";
import type { Box } from "../../../src/wall/layout";
import { parseWorkPageId } from "./artwork";
import { protoStore } from "./store";
import { derivePageModel, deriveWorkModel } from "./workState";

export function CardCorners({
  cardId,
  box,
  corner,
  trayPage,
}: {
  cardId: string;
  box: Box;
  corner: number;
  trayPage: number;
}) {
  const snap = useSyncExternalStore(protoStore.subscribe, protoStore.getSnapshot);
  const parsed = parseWorkPageId(cardId);
  const workId = parsed?.workId ?? cardId;
  const pageIndex = parsed?.pageIndex ?? 0;
  const work = snap.works.get(workId);
  if (!work) return null;

  const busy = snap.busyMap.get(workId);
  const multiMode = snap.selectedIds.size >= 2;
  const isMeasuring = trayPage === 0 && snap.measuringTrayWorkId === workId;
  const workModel = deriveWorkModel(work, busy, snap.libraries);
  const pageModel = derivePageModel(work, pageIndex, busy, snap.libraries);

  const stop = (e: React.SyntheticEvent) => {
    e.stopPropagation();
  };

  // 左下角：仅本地已收状态标（动图不放文字块，全收为 ✓，部分页为 ✓ k / N）
  let bottomStartNode: React.ReactNode = null;
  if (trayPage > 0) {
    if (pageModel.isPageCollected) {
      const libsText = pageModel.pageLibraries.map((l) => `「${l.name}」`).join("、");
      bottomStartNode = (
        <Tip label={`此页已收进${libsText}`}>
          <span className="p737-badge is-collected" aria-label={`此页已收进${libsText}`}>
            <Check size={12} strokeWidth={2.5} aria-hidden="true" />
          </span>
        </Tip>
      );
    }
  } else if (!workModel.isAnimation) {
    if (workModel.coverage === "full") {
      const tipText =
        workModel.collectedLibraries.length > 1
          ? `已收进 ${workModel.collectedLibraries.length} 个图库`
          : `已收进「${workModel.collectedLibraries[0]?.name ?? ""}」`;
      bottomStartNode = (
        <Tip label={tipText}>
          <span className="p737-badge is-collected" aria-label={tipText}>
            <Check size={12} strokeWidth={2.5} aria-hidden="true" />
          </span>
        </Tip>
      );
    } else if (workModel.coverage === "partial") {
      const tipText = `已收 ${workModel.collectedCount} / ${workModel.totalPages} 页`;
      bottomStartNode = (
        <Tip label={tipText}>
          <span className="p737-badge is-partial" aria-label={tipText}>
            <Check size={11} strokeWidth={2.5} aria-hidden="true" />
            <span>
              {workModel.collectedCount} / {workModel.totalPages}
            </span>
          </span>
        </Tip>
      );
    }
  }

  // 右下角：多选态下隐藏动作钮防误触；托盘单页绝不放 pixiv 心形
  let bottomEndNode: React.ReactNode = null;
  if (trayPage > 0) {
    if (!multiMode && pageModel.canCollectThisPage) {
      bottomEndNode = (
        <Tip label="只收这一页">
          <button
            type="button"
            className="p737-corner-btn"
            data-reveal="hover"
            disabled={pageModel.busyCollect}
            aria-label={`只收第 ${pageIndex + 1} 页进图库`}
            onPointerDown={stop}
            onDoubleClick={stop}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") e.stopPropagation();
            }}
            onClick={(e) => {
              e.stopPropagation();
              const cardEl = e.currentTarget.closest(".wall-canvas")?.querySelector(`.card[data-id="${cardId}"]`);
              void protoStore.collectWorksOrPages({
                workId,
                pages: [pageIndex],
                sourceEl: cardEl,
              });
            }}
          >
            {pageModel.busyCollect ? (
              <LoaderCircle size={13} className="k-spinner" aria-hidden="true" />
            ) : (
              <ArrowDownToLine size={14} strokeWidth={2} aria-hidden="true" />
            )}
          </button>
        </Tip>
      );
    }
  } else if (multiMode) {
    if (workModel.bookmarked) {
      bottomEndNode = (
        <span className="p737-badge is-heart-static" aria-label="已在 pixiv 收藏">
          <Heart size={13} fill="currentColor" strokeWidth={2} aria-hidden="true" />
        </span>
      );
    }
  } else {
    const collectButton =
      workModel.cardBottomEndMode === "collectAndHeart" ? (
        <Tip label={workModel.coverage === "partial" ? `补收其余 ${workModel.missingCount} 页` : "收进图库"}>
          <button
            type="button"
            className="p737-corner-btn"
            data-reveal="hover"
            disabled={workModel.busyCollect}
            aria-label={workModel.coverage === "partial" ? `补收其余 ${workModel.missingCount} 页` : "收进图库"}
            onPointerDown={stop}
            onDoubleClick={stop}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") e.stopPropagation();
            }}
            onClick={(e) => {
              e.stopPropagation();
              const cardEl = e.currentTarget.closest(".wall-canvas")?.querySelector(`.card[data-id="${cardId}"]`);
              void protoStore.collectWorksOrPages({
                workId,
                pages: workModel.missingPages,
                sourceEl: cardEl,
              });
            }}
          >
            {workModel.busyCollect ? (
              <LoaderCircle size={13} className="k-spinner" aria-hidden="true" />
            ) : (
              <ArrowDownToLine size={14} strokeWidth={2} aria-hidden="true" />
            )}
          </button>
        </Tip>
      ) : null;

    const heartBusy = workModel.busyBookmark || workModel.busyUnbookmark;
    const heartButton = (
      <Tip label={workModel.cardTooltip}>
        <button
          type="button"
          className={`p737-corner-btn is-heart${workModel.bookmarked ? " is-bookmarked" : ""}`}
          data-reveal={workModel.bookmarked ? "always" : "hover"}
          aria-pressed={workModel.bookmarked}
          aria-label={workModel.cardTooltip}
          disabled={workModel.bookmarked ? heartBusy : workModel.busyAny}
          onPointerDown={stop}
          onDoubleClick={stop}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") e.stopPropagation();
          }}
          onClick={(e) => {
            e.stopPropagation();
            if (workModel.bookmarked) {
              void protoStore.unbookmarkWork(workId);
            } else {
              const cardEl = e.currentTarget.closest(".wall-canvas")?.querySelector(`.card[data-id="${cardId}"]`);
              void protoStore.runPrimaryAction(workId, cardEl);
            }
          }}
        >
          {heartBusy || (!collectButton && workModel.busyCollect) ? (
            <LoaderCircle size={13} className="k-spinner" aria-hidden="true" />
          ) : (
            <Heart
              size={14}
              fill={workModel.bookmarked ? "currentColor" : "none"}
              strokeWidth={2}
              aria-hidden="true"
            />
          )}
        </button>
      </Tip>
    );

    bottomEndNode = (
      <>
        {collectButton}
        {heartButton}
      </>
    );
  }

  return (
    <div
      className="p737-corners"
      data-multi={multiMode || undefined}
      data-stack={corner > 0 || undefined}
      style={{
        left: `${box.x + corner}px`,
        top: `${box.y + corner}px`,
        width: `${box.w - corner * 2}px`,
        height: `${box.h - corner * 2}px`,
      }}
    >
      {isMeasuring && (
        <div className="p737-corner is-topStart">
          <span className="p737-badge is-measuring" role="status" aria-label="正在测量各页尺寸">
            <LoaderCircle size={12} className="k-spinner" aria-hidden="true" />
          </span>
        </div>
      )}
      {bottomStartNode && <div className="p737-corner is-bottomStart">{bottomStartNode}</div>}
      {bottomEndNode && <div className="p737-corner is-bottomEnd">{bottomEndNode}</div>}
    </div>
  );
}
