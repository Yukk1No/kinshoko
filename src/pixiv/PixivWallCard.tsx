import { memo } from "react";
import { useTranslation } from "react-i18next";
import type { PixivWork } from "../bindings/PixivWork";
import { pixivImageSrc } from "../ipc/pixivBrowse";
import type { WallCardItemProps } from "../wall/core";
import type { CollectOptions } from "./useCollect";
import { useFeedbackContext } from "./useFeedback";
import { MediaCardFrame } from "../ui/MediaCardFrame";

export const PixivWallCard = memo(function PixivWallCard({
  sectionKey,
  work,
  left,
  top,
  width,
  height,
  on,
  collected,
  busy,
  onSelect,
  onCollect,
  onMenu,
  itemProps,
}: {
  sectionKey: string;
  work: PixivWork;
  left: number;
  top: number;
  width: number;
  height: number;
  on: boolean;
  collected: boolean;
  busy: boolean;
  onSelect: (section: string, id: string) => void;
  onCollect?: (work: PixivWork, options?: CollectOptions) => void;
  /** 右键或菜单键：在这一点打开作品菜单。 */
  onMenu: (work: PixivWork, x: number, y: number) => void;
  itemProps?: WallCardItemProps;
}) {
  const { t } = useTranslation("subscriptions");
  const feedback = useFeedbackContext();
  const src = pixivImageSrc(work.pages[0]?.preview ?? "");
  // 动图不收，不给收图按钮。
  const collectable = !!onCollect && work.kind !== "animation";
  return (
    <MediaCardFrame
      {...itemProps}
      className="pw-card"
      selected={on}
      data-work={work.id}
      style={{ left, top, width, height }}
      onContextMenu={(e) => {
        e.preventDefault();
        onMenu(work, e.clientX, e.clientY);
      }}
      corners={{
        topStart: work.pages.length > 1 && (
          <span className="pw-pages">{t("browse.pages", { count: work.pages.length })}</span>
        ),
        bottomEnd: collected ? (
          <span className="pw-collected">{t("browse.collected")}</span>
        ) : busy ? (
          <span className="pw-collected">{t("browse.collecting")}</span>
        ) : (
          collectable && (
            <button
              type="button"
              className="pw-collect k-btn"
              aria-label={t("browse.favoriteWork", { title: work.title })}
              disabled={feedback?.bookmarkPending(work.id) ?? false}
              onClick={(e) => onCollect?.(work, { bookmark: true, from: e.currentTarget.closest(".pw-card") })}
            >
              {t("browse.favorite")}
            </button>
          )
        ),
      }}
    >
      <button
        type="button"
        className="k-media-card-open pw-card-open"
        aria-pressed={on}
        aria-label={t("browse.work", { title: work.title, artist: work.artist.name })}
        onClick={() => onSelect(sectionKey, work.id)}
      >
        {src && <img src={src} alt="" loading="lazy" decoding="async" draggable={false} />}
      </button>
    </MediaCardFrame>
  );
});
