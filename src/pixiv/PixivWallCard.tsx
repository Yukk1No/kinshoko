import { ArrowDownToLine, Heart } from "kubai-icons-react/line";
import { memo, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import type { PixivWork } from "../bindings/PixivWork";
import { pixivImageSrc } from "../ipc/pixivBrowse";
import type { WallCardItemProps } from "../wall/core";
import { CardCheck, CardMarks } from "../ui/CardMarks";
import { MediaCardFrame } from "../ui/MediaCardFrame";
import { ActionBar, CollectedBadge, cardOf, CornerButton } from "./PixivCardCorners";
import { PixivPreview } from "./PixivPreview";
import type { CollectOptions } from "./useCollect";
import { useFeedbackContext } from "./useFeedback";
import { heartAction, type WorkReceipt, type WorkState } from "./workState";

/**
 * 墙上的一件作品。卡片本身是共用墙的选项（单击选中、Enter 打开）；四角的分工同别的页面（`CardMarks.tsx`）：左上张数，
 * 右上是勾，只表示选中。左下是图库（#730）：收齐了只有图库图标（悬停时写收进了哪个库），收了几页时后面写“已收页/总页”。
 * 右下是动作：已收藏时实心心形一直在，点它就取消收藏（做完给带“撤销”的轻提示，收进图库的图不动）；没收藏时悬停才出现
 * 空心心形（#736）。还有页没收时，悬停在心形左边出现收图箭头。能点的标记都在卡片后面的标记层里，不进 Tab 顺序
 * （键盘走 Space、右键菜单与详情面板）。
 */
export const PixivWallCard = memo(function PixivWallCard({
  work,
  left,
  top,
  width,
  height,
  on,
  state,
  receipt,
  busy,
  collectDisabled = false,
  bookmarked,
  arriving = false,
  onCollect,
  itemProps,
  toggleSelect,
  stack,
}: {
  work: PixivWork;
  left: number;
  top: number;
  width: number;
  height: number;
  on: boolean;
  /** 收图状态（见 `workState`）；`allCollected` 时“收藏”只剩写 pixiv 收藏。 */
  state: Pick<WorkState, "collectedPages" | "pages" | "allCollected" | "unverified" | "partial">;
  /** 账本里的这件作品：悬停在图库标记上时写收进了哪些图库。 */
  receipt?: WorkReceipt;
  busy: boolean;
  /** 收图现在不能点（登录过期或订阅关着）。 */
  collectDisabled?: boolean;
  bookmarked: boolean;
  /** 关上安全模式时正从封印书飞回来（#737）：落定之前藏着。 */
  arriving?: boolean;
  onCollect?: (work: PixivWork, options?: CollectOptions) => void;
  itemProps?: WallCardItemProps;
  toggleSelect: () => void;
  /** 多页作品叠成一摞（#734）：四周的纸边、露出的纸与张数按钮。 */
  stack?: { inset: number; layers: ReactNode; count: ReactNode };
}) {
  const { t } = useTranslation(["subscriptions", "wall"]);
  const [failed, setFailed] = useState(false);
  const feedback = useFeedbackContext();
  const src = pixivImageSrc(work.pages[0]?.preview ?? "");
  const animation = work.kind === "animation";
  const { allCollected } = state;
  // 墙不收图（单独渲染）时卡片不给收图与收藏按钮；动图不收进图库，心形只写 pixiv 收藏。
  const action =
    onCollect && !busy
      ? heartAction({ animation, allCollected, bookmarked }, !!feedback, feedback?.removedBookmark(work.id))
      : null;
  const label =
    action === "favorite" ? t("browse.favoriteAndCollect") : action === "bookmark" ? t("browse.bookmark") : null;
  // 收了几页、知道缺哪几页时是“补收其余 N 页”，只收缺的页；旧版多页记录不知道缺哪几页，按“收进图库”收全部。
  const rest = work.pageCount - state.collectedPages;
  const some = state.partial && rest > 0;
  const arrow = onCollect && !busy && !animation && !allCollected;
  const pending = feedback?.expired || feedback?.bookmarkPending(work.id) || false;
  const inset = stack?.inset ?? 0;
  const control = itemProps?.["data-wall-item"];
  const heart = bookmarked ? !!feedback : !!action;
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
        aria-description={failed ? t("wall:card.loadFailed") : undefined}
        style={{ left, top, width, height, ...(stack && { ["--stack-inset" as string]: `${inset}px` }) }}
        corners={{
          bottomStart: <CollectedBadge busy={busy} state={state} receipt={receipt} />,
          // 不能写 pixiv 收藏（单独渲染的墙）时，已收藏只是右下角的一个标记。
          bottomEnd: bookmarked && !feedback && (
            <span className="k-mark pw-bookmarked" role="img" aria-label={t("browse.bookmarkedState")}>
              <Heart size={12} strokeWidth={2} trigger="none" />
            </span>
          ),
        }}
      >
        {src && <PixivPreview src={src} lazy failed={failed} onFailed={setFailed} />}
      </MediaCardFrame>
      <CardMarks
        left={left}
        top={top}
        width={width}
        height={height}
        inset={inset}
        corners={{
          topStart: stack?.count,
          topEnd: (
            <CardCheck
              id={control}
              checked={on}
              label={t("browse.selectWork", { title: work.title })}
              onToggle={toggleSelect}
            />
          ),
          bottomEnd: (arrow || heart) && (
            <ActionBar control={control}>
              {arrow && (
                <CornerButton
                  className="pw-arrow"
                  control={control}
                  tip={some ? t("browse.collectRest", { count: rest }) : t("browse.localAction")}
                  label={
                    some
                      ? t("browse.collectRestOf", { title: work.title, count: rest })
                      : t("browse.collectWorkOf", { title: work.title })
                  }
                  disabled={collectDisabled}
                  onClick={(e) => onCollect(work, { missing: some, from: cardOf(e.currentTarget) })}
                >
                  <ArrowDownToLine size={14} strokeWidth={2} trigger="parent" />
                </CornerButton>
              )}
              {bookmarked && feedback && (
                <CornerButton
                  className="pw-heart is-on"
                  control={control}
                  tip={t("browse.unbookmark")}
                  label={t("browse.unbookmarkWork", { title: work.title })}
                  disabled={pending}
                  onClick={(e) => {
                    if (e.detail < 2) void feedback.unbookmark(work);
                  }}
                >
                  <Heart size={14} strokeWidth={2} trigger="parent" />
                </CornerButton>
              )}
              {action && label && (
                <CornerButton
                  className="pw-heart"
                  control={control}
                  tip={label}
                  label={t(action === "favorite" ? "browse.favoriteWork" : "browse.bookmarkWork", {
                    title: work.title,
                  })}
                  disabled={pending || collectDisabled}
                  onClick={(e) => {
                    if (e.detail > 1) return;
                    if (action === "favorite") onCollect?.(work, { bookmark: true, from: cardOf(e.currentTarget) });
                    else onCollect?.(work, { bookmark: "only" });
                  }}
                >
                  <Heart size={14} strokeWidth={2} trigger="parent" />
                </CornerButton>
              )}
            </ActionBar>
          ),
        }}
      />
    </>
  );
});
