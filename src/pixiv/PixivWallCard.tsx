import { Check, Heart } from "lucide-react";
import { memo, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import type { PixivWork } from "../bindings/PixivWork";
import { pixivImageSrc } from "../ipc/pixivBrowse";
import type { WallCardItemProps } from "../wall/core";
import type { CollectOptions } from "./useCollect";
import { useFeedbackContext } from "./useFeedback";
import { MediaCardFrame } from "../ui/MediaCardFrame";

/**
 * 墙上的一件作品。卡片本身是共用墙的选项（单击选中、Enter 打开）；左下勾形“已收”表示收进了图库，右下心形表示
 * pixiv 收藏，两样分开（#730）。收藏按钮不参与选择。
 */
export const PixivWallCard = memo(function PixivWallCard({
  work,
  left,
  top,
  width,
  height,
  on,
  collected,
  busy,
  bookmarked,
  onCollect,
  itemProps,
  stack,
}: {
  work: PixivWork;
  left: number;
  top: number;
  width: number;
  height: number;
  on: boolean;
  collected: boolean;
  busy: boolean;
  bookmarked: boolean;
  onCollect?: (work: PixivWork, options?: CollectOptions) => void;
  itemProps?: WallCardItemProps;
  /** 多页作品叠成一摞（#734）：四周的纸边、露出的纸与张数按钮。 */
  stack?: { inset: number; layers: ReactNode; count: ReactNode };
}) {
  const { t } = useTranslation("subscriptions");
  const feedback = useFeedbackContext();
  const src = pixivImageSrc(work.pages[0]?.preview ?? "");
  // 动图不收，不给收图按钮。
  const collectable = !!onCollect && work.kind !== "animation";
  const favorite = collectable && !busy && !bookmarked;
  const inset = stack?.inset ?? 0;
  return (
    <>
      <MediaCardFrame
        {...itemProps}
        className="pw-card"
        selected={on}
        stacked={!!stack}
        layers={stack?.layers}
        data-work={work.id}
        role="option"
        tabIndex={0}
        aria-selected={on}
        aria-label={t("browse.work", { title: work.title, artist: work.artist.name })}
        style={{ left, top, width, height, ...(stack && { ["--stack-inset" as string]: `${inset}px` }) }}
        corners={{
          topStart: !stack && work.pages.length > 1 && (
            <span className="pw-pages">{t("browse.pages", { count: work.pages.length })}</span>
          ),
          bottomStart: busy ? (
            <span className="pw-collected">{t("browse.collecting")}</span>
          ) : (
            collected && (
              <span className="pw-collected">
                <Check size={12} strokeWidth={2.5} aria-hidden="true" />
                {t("browse.collected")}
              </span>
            )
          ),
          bottomEnd: bookmarked && (
            <span className="pw-bookmarked" role="img" aria-label={t("browse.bookmarkedState")}>
              <Heart size={12} fill="currentColor" aria-hidden="true" />
            </span>
          ),
        }}
      >
        {src && <img src={src} alt="" loading="lazy" decoding="async" draggable={false} />}
      </MediaCardFrame>
      {stack?.count}
      {/* 选项里不放可聚焦的子元素：收藏按钮是卡片的兄弟元素，叠在右下角。 */}
      {favorite && (
        <button
          type="button"
          className="pw-collect k-btn"
          data-wall-control={itemProps?.["data-wall-item"]}
          aria-label={t("browse.favoriteWork", { title: work.title })}
          disabled={feedback?.bookmarkPending(work.id) ?? false}
          style={{ left: left + width - 8 - inset, top: top + height - 8 - inset }}
          onClick={(e) => {
            e.stopPropagation();
            onCollect?.(work, { bookmark: true, from: e.currentTarget.previousElementSibling });
          }}
          onKeyDown={(e) => e.stopPropagation()}
        >
          {t("browse.favorite")}
        </button>
      )}
    </>
  );
});
