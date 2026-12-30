import { ArrowDownToLine, GalleryVerticalEnd, LoaderCircle } from "kubai-icons-react/line";
import { memo } from "react";
import { useTranslation } from "react-i18next";
import type { PixivWork } from "../bindings/PixivWork";
import { pixivImageSrc } from "../ipc/pixivBrowse";
import { CardCheck, CardMarks } from "../ui/CardMarks";
import { MediaCardFrame } from "../ui/MediaCardFrame";
import type { WallCardItemProps } from "../wall/core";
import { stackInset, stackPaper } from "../wall/stackPaper";
import { paperLayers } from "../wall/WallCard";
import { CAP_RATIO } from "../wall/wallShared";
import { ActionBar, CollectedBadge, CornerButton, cardOf } from "./PixivCardCorners";
import { usePixivPreview } from "./PixivPreview";
import type { CollectOptions } from "./useCollect";
import type { WorkReceipt } from "./workState";

// 订阅墙上的一摞与托盘里的页（#734）。一摞只是浏览多页作品的样子：不建图集，没收进图库的页也不是参考图。

/** 叠成一摞的作品：有好几页的插画或漫画。动图只有一页。 */
export function stackable(work: PixivWork) {
  return work.kind !== "animation" && work.pages.length > 1;
}

/**
 * 纸的摆法只按第一页的尺寸算：pixiv 只给第一页的尺寸，各页量出来以后格子也不变高，墙不跳。
 */
function paperPages(work: PixivWork) {
  const size = { w: Math.max(1, work.width), h: Math.max(1, work.height) };
  return work.pages.map(() => size);
}

/** 一摞的格子四周留出的纸边（布局单位），见 stackInset。 */
export function pixivStackInset(work: PixivWork, columnWidth: number) {
  return stackInset(work.id, paperPages(work), columnWidth, CAP_RATIO);
}

/** 只露纸边，不为衬页多读预览。 */
export function stackFrame(work: PixivWork, width: number, height: number, inset: number) {
  const face = { w: width - inset * 2, h: height - inset * 2 };
  return { inset, layers: paperLayers(face, inset, stackPaper(work.id, paperPages(work), face)) };
}

/**
 * 张数按钮：封面左上角，样子同图片墙一摞的张数。点它开托盘；各页的尺寸还在读时转圈，读好了托盘才打开。
 * 放在标记层里，不参与选择。
 */
export const PixivStackCount = memo(function PixivStackCount({
  itemId,
  work,
  measuring,
  onOpenTray,
}: {
  itemId: string;
  work: PixivWork;
  measuring: boolean;
  onOpenTray: (itemId: string, work: PixivWork) => void;
}) {
  const { t } = useTranslation("subscriptions");
  const count = work.pages.length;
  return (
    <button
      type="button"
      className="k-mark card-count"
      data-wall-control={itemId}
      data-kubai-trigger=""
      aria-label={measuring ? t("browse.measuringPages") : t("browse.pages", { count })}
      aria-busy={measuring || undefined}
      aria-expanded={false}
      onClick={(e) => {
        e.stopPropagation();
        onOpenTray(itemId, work);
      }}
    >
      {measuring ? (
        <LoaderCircle size={12} strokeWidth={2} trigger="none" className="k-spinner" />
      ) : (
        <GalleryVerticalEnd size={12} strokeWidth={2} trigger="parent" />
      )}
      <span className="k-mark-text">{count}</span>
    </button>
  );
});

/**
 * 托盘里的一页（#734）：按页显示是否已收进图库；页上没有 pixiv 收藏的心形，也没有收藏按钮——pixiv 收藏是整件作品的事。
 * 右上角的勾同图片墙托盘里的页：点它增减选择。没收的页悬停时右下角出现“只收这一页”的箭头（#955），同卡片角上的按钮。
 */
export const PixivPageCard = memo(function PixivPageCard({
  work,
  page,
  on,
  collected,
  busy,
  collectDisabled = false,
  receipt,
  onCollect,
  itemProps,
  toggleSelect,
  ...bounds
}: {
  work: PixivWork;
  page: number;
  left: number;
  top: number;
  width: number;
  height: number;
  on: boolean;
  /** 这一页能证实已收（旧版多页记录只知道作品级已收，页上不标）。 */
  collected: boolean;
  busy: boolean;
  /** 按页收图现在不能点（登录过期或订阅关着）。 */
  collectDisabled?: boolean;
  receipt?: WorkReceipt;
  onCollect?: (work: PixivWork, options?: CollectOptions) => void;
  itemProps?: WallCardItemProps;
  toggleSelect: () => void;
}) {
  const { t } = useTranslation("subscriptions");
  const src = pixivImageSrc(work.pages[page]?.preview ?? "");
  const { cardProps, preview } = usePixivPreview(src);
  const id = itemProps?.["data-wall-item"];
  return (
    <>
      <MediaCardFrame
        {...itemProps}
        className="pw-card is-tray-page"
        selected={on}
        data-work={work.id}
        data-page={page}
        role="option"
        tabIndex={0}
        aria-selected={on}
        aria-label={t("browse.pageCard", { title: work.title, page: work.pages[page].sourcePage + 1 })}
        {...cardProps}
        style={bounds}
        corners={{
          // 收图按作品记“正在收”：已收的页不跟着显示。
          bottomStart: (
            <CollectedBadge
              busy={busy && !collected}
              state={{ collectedPages: collected ? 1 : 0, pages: 1, allCollected: collected, unverified: false }}
              receipt={receipt}
            />
          ),
        }}
      >
        {preview}
      </MediaCardFrame>
      <CardMarks
        {...bounds}
        corners={{
          topEnd: (
            <CardCheck
              id={id}
              checked={on}
              label={t("browse.pageCheck", { page: work.pages[page].sourcePage + 1 })}
              onToggle={toggleSelect}
            />
          ),
          bottomEnd: onCollect && !collected && !busy && (
            <ActionBar control={id}>
              <CornerButton
                className="pw-arrow is-page"
                control={id}
                tip={t("browse.collectPage")}
                label={t("browse.collectPageOf", { page: work.pages[page].sourcePage + 1 })}
                disabled={collectDisabled}
                onClick={(e) => onCollect(work, { pages: [page], from: cardOf(e.currentTarget) })}
              >
                <ArrowDownToLine size={14} strokeWidth={2} trigger="parent" />
              </CornerButton>
            </ActionBar>
          ),
        }}
      />
    </>
  );
});
