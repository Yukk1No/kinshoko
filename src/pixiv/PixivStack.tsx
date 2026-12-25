import { ArrowDownToLine, Check, GalleryVerticalEnd, LoaderCircle } from "kubai-icons-react/line";
import { memo, useState } from "react";
import { useTranslation } from "react-i18next";
import type { PixivWork } from "../bindings/PixivWork";
import { pixivImageSrc } from "../ipc/pixivBrowse";
import { MediaCardFrame } from "../ui/MediaCardFrame";
import type { WallCardItemProps } from "../wall/core";
import { stackInset, stackPaper } from "../wall/stackPaper";
import { CAP_RATIO } from "../wall/wallShared";
import { CollectedBadge, CornerButton, cardBefore } from "./PixivCardCorners";
import { PixivPreview } from "./PixivPreview";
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

const pose = ({ x, y, r }: { x: number; y: number; r: number }) =>
  `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) rotate(${r.toFixed(2)}deg)`;

/** 封面下露出的几层纸与接触阴影。纸上不放图：只露几像素的纸边，不为它多读 pixiv 的图。 */
function StackPaper({ work, inset, width, height }: { work: PixivWork; inset: number; width: number; height: number }) {
  const face = { w: width - inset * 2, h: height - inset * 2 };
  const sheets = stackPaper(work.id, paperPages(work), face);
  return (
    <>
      <div
        className="k-media-contact"
        aria-hidden="true"
        style={{
          left: `${inset + 8}px`,
          width: `${face.w - 16}px`,
          top: `${inset + face.h - 9}px`,
          ["--weight" as string]: 0.4 + sheets.length * 0.15,
        }}
      />
      {sheets.map((sheet) => (
        <div
          key={sheet.page}
          className="k-media-sheet"
          aria-hidden="true"
          style={{
            left: `${inset}px`,
            top: `${inset}px`,
            width: `${sheet.w}px`,
            height: `${sheet.h}px`,
            ["--rest" as string]: pose(sheet.rest),
            ["--hot" as string]: pose(sheet.hot),
          }}
        />
      ))}
    </>
  );
}

/** `PixivWallCard` 要的叠纸层与纸边。 */
export function stackFrame(work: PixivWork, width: number, height: number, inset: number) {
  return { inset, layers: <StackPaper work={work} inset={inset} width={width} height={height} /> };
}

/**
 * 张数按钮：封面左上角，样子同图片墙一摞的张数。点它开托盘；各页的尺寸还在读时转圈，读好了托盘才打开。
 * 是卡片的兄弟元素，不参与选择。
 */
export const PixivStackCount = memo(function PixivStackCount({
  itemId,
  work,
  left,
  top,
  inset,
  measuring,
  onOpenTray,
}: {
  itemId: string;
  work: PixivWork;
  left: number;
  top: number;
  inset: number;
  measuring: boolean;
  onOpenTray: (itemId: string, work: PixivWork) => void;
}) {
  const { t } = useTranslation("subscriptions");
  const count = work.pages.length;
  return (
    <button
      type="button"
      className="card-count"
      data-wall-control={itemId}
      data-wall-badge="top-start"
      data-kubai-trigger=""
      aria-label={measuring ? t("browse.measuringPages") : t("browse.pages", { count })}
      aria-busy={measuring || undefined}
      aria-expanded={false}
      style={{ left: `${left + inset + 6}px`, top: `${top + inset + 6}px` }}
      onClick={(e) => {
        e.stopPropagation();
        onOpenTray(itemId, work);
      }}
      onKeyDown={(e) => e.stopPropagation()}
    >
      {measuring ? (
        <LoaderCircle size={12} strokeWidth={2} trigger="none" className="k-spinner" />
      ) : (
        <GalleryVerticalEnd size={12} strokeWidth={2} trigger="parent" />
      )}
      <span className="k-label">{count}</span>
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
  left,
  top,
  width,
  height,
  on,
  collected,
  busy,
  collectDisabled = false,
  receipt,
  onCollect,
  itemProps,
  toggleSelect,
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
  const { t } = useTranslation(["subscriptions", "wall"]);
  const [failed, setFailed] = useState(false);
  const src = pixivImageSrc(work.pages[page]?.preview ?? "");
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
        aria-description={failed ? t("wall:card.loadFailed") : undefined}
        style={{ left, top, width, height }}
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
        {src && <PixivPreview src={src} failed={failed} onFailed={setFailed} />}
      </MediaCardFrame>
      <button
        type="button"
        role="checkbox"
        className="card-check"
        data-wall-control={id}
        data-wall-badge="top-start"
        data-kubai-trigger=""
        aria-checked={on}
        aria-label={t("browse.pageCheck", { page: work.pages[page].sourcePage + 1 })}
        style={{ left: `${left + width - 28}px`, top: `${top + 6}px` }}
        onClick={(e) => {
          e.stopPropagation();
          toggleSelect();
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") e.stopPropagation();
        }}
      >
        <Check size={11} strokeWidth={2} trigger="parent" />
      </button>
      {onCollect && !collected && !busy && (
        <CornerButton
          className="pw-arrow is-page"
          control={id}
          tip={t("browse.collectPage")}
          label={t("browse.collectPageOf", { page: work.pages[page].sourcePage + 1 })}
          at={{ left: left + width - 8, top: top + height - 8 }}
          disabled={collectDisabled}
          onClick={(e) => onCollect(work, { pages: [page], from: cardBefore(e.currentTarget) })}
        >
          <ArrowDownToLine size={14} strokeWidth={2} trigger="parent" />
        </CornerButton>
      )}
    </>
  );
});
