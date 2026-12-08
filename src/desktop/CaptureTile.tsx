import { memo, type CSSProperties, type MouseEvent } from "react";
import { useTranslation } from "react-i18next";
import { BookmarkCheck, BookmarkPlus, Check, Copy, Maximize, Pin, Trash } from "kubai-icons-react/line";
import type { CaptureEntry } from "../bindings/CaptureEntry";
import { captureThumbUrl } from "../ipc";
import { MediaCardFrame } from "../ui/MediaCardFrame";
import { Tip } from "../ui/Tip";
import { WarnIcon } from "../ui/WarnIcon";
import { ago } from "./relativeTime";
import { captureRatio, captureTime, TALL_BELOW } from "./captureGallery";

export type CaptureTileHandlers = {
  /** 点卡片主体：平时钉住或提到最前，多选时切换选中（由面板判断）。 */
  onOpen: (id: string, e: MouseEvent) => void;
  onToggle: (id: string) => void;
  onCopy: (id: string) => void;
  onCollect: (entry: CaptureEntry) => void;
  onPreview: (id: string) => void;
  onDelete: (id: string) => void;
  onMissing: (id: string) => void;
};

/**
 * 截图侧栏里的一张卡片（#149）：`MediaCardFrame`（`surface="sheet"`）上铺满整张图，画幅取截图的比例并夹紧。
 * 四角是纸面轻玻璃的小控件，只给指针用（`tabIndex={-1}`），每张卡片只占一个 Tab 位，键盘走卡片焦点、快捷键与右键菜单：
 * 左上多选圈、右上删除、左下已钉住 / 已收藏、底边居中复制 · 收藏 · 查看大图。
 */
export const CaptureTile = memo(function CaptureTile({
  entry,
  selected,
  multi,
  thumbPx,
  missing,
  flash = false,
  collectBlocked,
  libraryName,
  handlers,
}: {
  entry: CaptureEntry;
  selected: boolean;
  multi: boolean;
  /** 缩略图要的设备像素宽（卡宽 × DPR）。 */
  thumbPx: number;
  /** 图读不出来：斜纹加警示图标，只留删除。 */
  missing: boolean;
  /** 刚被钉图菜单“在 Kinshoko 中打开”找出来：闪一下。 */
  flash?: boolean;
  /** 收藏用不了时的原因（没有图库、所在图库暂时用不了）；能收藏时为 null。 */
  collectBlocked: string | null;
  libraryName: (libraryId: string) => string | null;
  handlers: CaptureTileHandlers;
}) {
  const { t } = useTranslation("desktop", { keyPrefix: "history" });
  const { id, width, height, pinned } = entry;
  const collected = entry.collectionState === "collected" && entry.collected.length > 0;
  const time = captureTime(entry.createdAt);
  const ratio = captureRatio(entry);
  const firstLibrary = collected ? libraryName(entry.collected[0].libraryId) : null;
  const collectedText = !collected
    ? null
    : entry.collected.length > 1
      ? t("collectedInMany", { count: entry.collected.length })
      : firstLibrary
        ? t("collectedInOne", { library: firstLibrary })
        : t("collected");
  const label = [t("cardLabel", { time, width, height }), pinned && t("pinned"), collectedText]
    .filter(Boolean)
    .join(t("labelJoin"));
  const primary = multi ? (selected ? t("deselect") : t("select")) : pinned ? t("bringToFront") : t("pin");
  const tip = missing ? (
    t("imageMissing")
  ) : (
    <>
      {primary}
      {"\n"}
      <span className="k-parts">
        <span>
          {width} × {height}
        </span>
        <span>{ago(entry.createdAt)}</span>
      </span>
      {collectedText && `\n${collectedText}`}
    </>
  );
  const blocked = missing || collectBlocked !== null;
  return (
    <MediaCardFrame
      surface="sheet"
      className="capture-tile"
      selected={selected}
      data-id={id}
      data-crop={ratio < TALL_BELOW ? "tall" : undefined}
      data-flash={flash || undefined}
      style={{ "--capture-ratio": ratio.toFixed(4) } as CSSProperties}
      corners={{
        topStart: (
          <Tip label={selected ? t("deselect") : t("select")} side="top" focus={false}>
            <button
              type="button"
              className="capture-tile-check"
              role="checkbox"
              aria-checked={selected}
              aria-label={selected ? t("deselect") : t("select")}
              tabIndex={-1}
              data-kubai-trigger
              onClick={() => handlers.onToggle(id)}
            >
              <Check size={12} strokeWidth={2} trigger="parent" aria-hidden="true" />
            </button>
          </Tip>
        ),
        topEnd: (
          <Tip label={t("delete")} keys="Delete" side="top" focus={false}>
            <button
              type="button"
              className="capture-tile-remove"
              aria-label={t("deleteItemLabel", { time })}
              tabIndex={-1}
              data-kubai-trigger
              onClick={() => handlers.onDelete(id)}
            >
              <Trash size={13} strokeWidth={1.75} trigger="parent" aria-hidden="true" />
            </button>
          </Tip>
        ),
        bottomStart: (pinned || collected) && (
          <div className="capture-tile-status" aria-hidden="true">
            {pinned && <Pin size={12} strokeWidth={1.75} trigger="none" />}
            {collected && <BookmarkCheck size={12} strokeWidth={1.75} trigger="none" />}
          </div>
        ),
        bottomCenter: (
          <div className="capture-tile-bar">
            <Tip label={t("copy")} keys="Ctrl+C" side="top" focus={false}>
              <button
                type="button"
                className="capture-tile-bar-btn"
                aria-label={t("copy")}
                aria-disabled={missing || undefined}
                tabIndex={-1}
                data-kubai-trigger
                onClick={() => !missing && handlers.onCopy(id)}
              >
                <Copy size={13} strokeWidth={1.75} trigger="parent" aria-hidden="true" />
              </button>
            </Tip>
            <Tip
              label={missing ? null : (collectBlocked ?? (collected ? t("collectElsewhere") : t("collect")))}
              side="top"
              focus={false}
            >
              <button
                type="button"
                className={`capture-tile-bar-btn${collected ? " is-done" : ""}`}
                aria-label={collected ? t("collectElsewhere") : t("collect")}
                aria-disabled={blocked || undefined}
                tabIndex={-1}
                data-kubai-trigger
                onClick={() => !blocked && handlers.onCollect(entry)}
              >
                {collected ? (
                  <BookmarkCheck size={13} strokeWidth={1.75} trigger="parent" aria-hidden="true" />
                ) : (
                  <BookmarkPlus size={13} strokeWidth={1.75} trigger="parent" aria-hidden="true" />
                )}
              </button>
            </Tip>
            <Tip label={t("preview")} keys="Space" side="top" focus={false}>
              <button
                type="button"
                className="capture-tile-bar-btn"
                aria-label={t("preview")}
                aria-disabled={missing || undefined}
                tabIndex={-1}
                data-kubai-trigger
                onClick={() => !missing && handlers.onPreview(id)}
              >
                <Maximize size={13} strokeWidth={1.75} trigger="parent" aria-hidden="true" />
              </button>
            </Tip>
          </div>
        ),
      }}
    >
      <Tip label={tip} side="top" focus={false}>
        <button
          type="button"
          className="k-media-card-open capture-tile-open"
          aria-label={label}
          aria-pressed={multi ? selected : undefined}
          onClick={(e) => handlers.onOpen(id, e)}
        >
          {missing ? (
            <span className="capture-tile-missing">
              <WarnIcon size={16} />
            </span>
          ) : (
            <img
              className="capture-tile-img"
              src={captureThumbUrl(id, thumbPx)}
              alt=""
              loading="lazy"
              draggable={false}
              onError={() => handlers.onMissing(id)}
            />
          )}
        </button>
      </Tip>
    </MediaCardFrame>
  );
});
