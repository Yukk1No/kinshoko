import { memo, useRef, type CSSProperties, type MouseEvent, type RefObject } from "react";
import { useTranslation } from "react-i18next";
import { ArrowDownToLine, Copy, Library, Maximize, Pin, Trash } from "kubai-icons-react/line";
import type { CaptureEntry } from "../bindings/CaptureEntry";
import { captureThumbUrl } from "../ipc";
import { CardCheck } from "../ui/CardMarks";
import { MediaCardFrame } from "../ui/MediaCardFrame";
import { Tip } from "../ui/Tip";
import { WarnIcon } from "../ui/WarnIcon";
import { ago } from "./relativeTime";
import { captureRatio, captureTime, TALL_BELOW } from "./captureGallery";

export type ThumbnailIssue = "failed" | "retrying";

export type CaptureTileHandlers = {
  /** 点卡片主体：平时钉住或提到最前，多选时切换选中（由面板判断）。 */
  onOpen: (id: string, e: MouseEvent) => void;
  onToggle: (id: string) => void;
  onCopy: (id: string) => void;
  onCollect: (entry: CaptureEntry) => void;
  onPreview: (id: string) => void;
  onDelete: (id: string) => void;
  onThumbnail: (id: string, issue: ThumbnailIssue | undefined) => void;
};

/**
 * 截图侧栏里的一张卡片（#149）：`MediaCardFrame`（`surface="sheet"`）上铺满整张图，画幅取截图的比例并夹紧。
 * 四角的分工与材质同别的页面（`CardMarks.tsx`），只给指针用（`tabIndex={-1}`），每张卡片只占一个 Tab 位，键盘走卡片焦点、
 * 快捷键与右键菜单：左下已钉住 / 已收藏、右上勾、右下一条动作。最常用的收藏贴着角，删除在离角最远的一头。
 */
export const CaptureTile = memo(function CaptureTile({
  entry,
  selected,
  multi,
  thumbPx,
  issue,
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
  /** 重试读成功前仍禁用依赖图片的动作。 */
  issue?: ThumbnailIssue;
  /** 刚被钉图菜单“在 Kinshoko 中打开”找出来：闪一下。 */
  flash?: boolean;
  /** 收藏用不了时的原因（没有图库、所在图库暂时用不了）；能收藏时为 null。 */
  collectBlocked: string | null;
  libraryName: (libraryId: string) => string | null;
  handlers: RefObject<CaptureTileHandlers>;
}) {
  const { t } = useTranslation("desktop", { keyPrefix: "history" });
  const { id, width, height, pinned } = entry;
  const openRef = useRef<HTMLButtonElement>(null);
  const missing = issue !== undefined;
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
  const label = [
    t("cardLabel", { time, width, height }),
    pinned && t("pinned"),
    collectedText,
    issue === "failed" && t("imageMissing"),
  ]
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
        topStart: issue === "failed" && (
          <button
            type="button"
            className="k-mark"
            tabIndex={-1}
            onClick={() => {
              openRef.current?.focus({ preventScroll: true });
              handlers.current.onThumbnail(id, "retrying");
            }}
          >
            <span className="k-mark-text">{t("retry")}</span>
          </button>
        ),
        topEnd: (
          <Tip label={selected ? t("deselect") : t("select")} side="top" focus={false}>
            <CardCheck
              id={undefined}
              checked={selected}
              label={selected ? t("deselect") : t("select")}
              onToggle={() => handlers.current.onToggle(id)}
            />
          </Tip>
        ),
        bottomStart: (pinned || collected) && (
          <div className="k-mark capture-tile-status" aria-hidden="true">
            {pinned && <Pin size={12} strokeWidth={2} trigger="none" />}
            {collected && <Library size={12} strokeWidth={2} trigger="none" />}
          </div>
        ),
        bottomEnd: (
          <div className="k-mark-bar">
            <Tip label={t("delete")} keys="Delete" side="top" focus={false}>
              <button
                type="button"
                className="k-mark-act is-danger"
                aria-label={t("deleteItemLabel", { time })}
                tabIndex={-1}
                data-kubai-trigger
                onClick={() => handlers.current.onDelete(id)}
              >
                <Trash size={14} strokeWidth={2} trigger="parent" aria-hidden="true" />
              </button>
            </Tip>
            <span className="k-mark-sep" aria-hidden="true" />
            <Tip label={t("preview")} keys="Space" side="top" focus={false}>
              <button
                type="button"
                className="k-mark-act"
                aria-label={t("preview")}
                aria-disabled={missing || undefined}
                tabIndex={-1}
                data-kubai-trigger
                onClick={() => !missing && handlers.current.onPreview(id)}
              >
                <Maximize size={14} strokeWidth={2} trigger="parent" aria-hidden="true" />
              </button>
            </Tip>
            <Tip label={t("copy")} keys="Ctrl+C" side="top" focus={false}>
              <button
                type="button"
                className="k-mark-act"
                aria-label={t("copy")}
                aria-disabled={missing || undefined}
                tabIndex={-1}
                data-kubai-trigger
                onClick={() => !missing && handlers.current.onCopy(id)}
              >
                <Copy size={14} strokeWidth={2} trigger="parent" aria-hidden="true" />
              </button>
            </Tip>
            <Tip
              label={missing ? null : (collectBlocked ?? (collected ? t("collectElsewhere") : t("collect")))}
              side="top"
              focus={false}
            >
              <button
                type="button"
                className="k-mark-act"
                aria-label={collected ? t("collectElsewhere") : t("collect")}
                aria-disabled={blocked || undefined}
                tabIndex={-1}
                data-kubai-trigger
                onClick={() => !blocked && handlers.current.onCollect(entry)}
              >
                <ArrowDownToLine size={14} strokeWidth={2} trigger="parent" aria-hidden="true" />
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
          ref={openRef}
          aria-label={label}
          aria-busy={issue === "retrying" || undefined}
          aria-pressed={multi ? selected : undefined}
          onClick={(e) => handlers.current.onOpen(id, e)}
        >
          {issue === "failed" ? (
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
              onError={() => handlers.current.onThumbnail(id, "failed")}
              onLoad={missing ? () => handlers.current.onThumbnail(id, undefined) : undefined}
            />
          )}
        </button>
      </Tip>
    </MediaCardFrame>
  );
});
