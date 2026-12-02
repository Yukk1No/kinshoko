import { Check, Heart } from "kubai-icons-react/line";
import { memo, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import type { PixivWork } from "../bindings/PixivWork";
import { pixivImageSrc } from "../ipc/pixivBrowse";
import type { WallCardItemProps } from "../wall/core";
import { MediaCardFrame } from "../ui/MediaCardFrame";
import { Tip } from "../ui/Tip";
import type { CollectOptions } from "./useCollect";
import { useFeedbackContext } from "./useFeedback";
import { heartAction } from "./workState";

/**
 * 墙上的一件作品。卡片本身是共用墙的选项（单击选中、Enter 打开）；左下勾形“已收”表示收进了图库，右下心形表示
 * pixiv 收藏，两样分开（#730）。没收藏时，悬停或键盘移到卡片上，右下角出现空心的心形按钮（#736）：还有页没收时是
 * “收藏”，图都收齐了（例如自动订阅收的）只在 pixiv 收藏。心形按钮不参与选择。
 */
export const PixivWallCard = memo(function PixivWallCard({
  work,
  left,
  top,
  width,
  height,
  on,
  collected,
  allCollected,
  busy,
  bookmarked,
  arriving = false,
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
  /** 每一页都收进了图库：“收藏”只剩写 pixiv 收藏。 */
  allCollected: boolean;
  busy: boolean;
  bookmarked: boolean;
  /** 关上安全模式时正从封印书飞回来（#737）：落定之前藏着。 */
  arriving?: boolean;
  onCollect?: (work: PixivWork, options?: CollectOptions) => void;
  itemProps?: WallCardItemProps;
  /** 多页作品叠成一摞（#734）：四周的纸边、露出的纸与张数按钮。 */
  stack?: { inset: number; layers: ReactNode; count: ReactNode };
}) {
  const { t } = useTranslation("subscriptions");
  const feedback = useFeedbackContext();
  const src = pixivImageSrc(work.pages[0]?.preview ?? "");
  const animation = work.kind === "animation";
  // 墙不收图（单独渲染）时卡片不给按钮；动图不收进图库，心形只写 pixiv 收藏。
  const action = onCollect && !busy ? heartAction({ animation, allCollected, bookmarked }, !!feedback) : null;
  const label = action === "favorite" ? t("browse.favorite") : action === "bookmark" ? t("browse.bookmark") : null;
  const inset = stack?.inset ?? 0;
  return (
    <>
      <MediaCardFrame
        {...itemProps}
        className={arriving ? "pw-card is-arriving" : "pw-card"}
        selected={on}
        stacked={!!stack}
        layers={stack?.layers}
        data-work={work.id}
        data-explicit={work.explicit || undefined}
        role="option"
        tabIndex={0}
        aria-selected={on}
        aria-label={t("browse.work", { title: work.title, artist: work.artist.name })}
        style={{ left, top, width, height, ...(stack && { ["--stack-inset" as string]: `${inset}px` }) }}
        corners={{
          bottomStart: busy ? (
            <span className="pw-collected">{t("browse.collecting")}</span>
          ) : (
            collected && (
              <span className="pw-collected">
                <Check size={12} strokeWidth={2.5} trigger="none" />
                {t("browse.collected")}
              </span>
            )
          ),
          bottomEnd: bookmarked && (
            <span className="pw-bookmarked" role="img" aria-label={t("browse.bookmarkedState")}>
              <Heart size={12} strokeWidth={2} trigger="none" />
            </span>
          ),
        }}
      >
        {src && <img src={src} alt="" loading="lazy" decoding="async" draggable={false} />}
      </MediaCardFrame>
      {stack?.count}
      {/* 选项里不放可聚焦的子元素：心形按钮是卡片的兄弟元素，叠在卡片右下角（一摞时在封面的右下角）。 */}
      {action && label && (
        <Tip label={label} side="top">
          <button
            type="button"
            className="pw-heart"
            data-kubai-trigger
            data-wall-control={itemProps?.["data-wall-item"]}
            aria-label={t(action === "favorite" ? "browse.favoriteWork" : "browse.bookmarkWork", { title: work.title })}
            disabled={feedback?.bookmarkPending(work.id) ?? false}
            style={{ left: left + width - 8 - inset, top: top + height - 8 - inset }}
            onClick={(e) => {
              e.stopPropagation();
              if (action === "favorite") onCollect?.(work, { bookmark: true, from: cardBefore(e.currentTarget) });
              else void feedback?.setBookmark(work, true);
            }}
            onKeyDown={(e) => e.stopPropagation()}
          >
            <Heart size={14} strokeWidth={2} trigger="parent" />
          </button>
        </Tip>
      )}
    </>
  );
});

/** 心形按钮前面的那张卡片：一摞时两者之间隔着张数按钮。收好的图从它飞出去。 */
function cardBefore(button: Element): Element | null {
  let node = button.previousElementSibling;
  while (node && !node.classList.contains("pw-card")) node = node.previousElementSibling;
  return node;
}
