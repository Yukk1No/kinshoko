import { usePixivDensity } from "./density";
import { type ReactNode, useEffect, useMemo } from "react";
import { useTranslation } from "react-i18next";
import type { Artist } from "../bindings/Artist";
import { SaveDestinationDialog } from "../library/SaveDestination";
import { PixivWall, type WallSection } from "./PixivWall";
import { PixivStatus } from "./Status";
import type { Collecting } from "./useCollect";
import { useFeedbackContext } from "./useFeedback";
import type { FeedInteraction } from "./usePixivFeed";

/** 墙下方的读取状态。 */
export type WallStatus = {
  loading: boolean;
  /** 读页失败的原因。 */
  failed: unknown;
  retry: () => void;
  /** 都读完了，一张也没有：墙换成 `empty`。 */
  empty: boolean;
};

/**
 * 一面作品墙连同已收标记、收图与读取状态（#461）。各个去处（新作与推荐、榜单、我的收藏、画师作品）都用它，
 * 只是给的作品段不同；收图状态整页共用一份，提示与保存目标对话框见 `CollectPrompts`。
 */
export function WallView({
  sections,
  interaction,
  safe,
  collecting,
  status,
  onNearEnd,
  onArtist,
  footer,
  empty,
}: {
  sections: WallSection[];
  interaction?: FeedInteraction;
  safe: boolean;
  /** 订阅页共用的一份（`useCollect`）。 */
  collecting: Collecting;
  status: WallStatus;
  onNearEnd?: () => void;
  onArtist?: (artist: Artist) => void;
  /** 读取状态下面再放的一行（“仅看未收”读满一轮时的“继续加载”）。 */
  footer?: ReactNode;
  /** 这一处读完了一件也没有时说什么（`PixivEmpty`）。 */
  empty: ReactNode;
}) {
  const density = usePixivDensity();
  const allWorks = useMemo(() => sections.flatMap((s) => s.works), [sections]);
  const learn = useFeedbackContext()?.learn;
  useEffect(() => learn?.(allWorks.map((w) => [w.artist.userId, w.followed])), [allWorks, learn]);
  const { loading, failed, retry } = status;
  return (
    <>
      <PixivWall
        interaction={interaction}
        sections={sections}
        density={density ?? undefined}
        safe={safe}
        collected={collecting.collected}
        busy={collecting.busy}
        onCollect={collecting.collect}
        onCollectMany={collecting.collectMany}
        batching={collecting.batching}
        onNearEnd={onNearEnd}
        onArtist={onArtist}
        empty={status.empty ? empty : null}
      />
      <PixivStatus loading={loading} failed={failed || null} retry={retry} />
      {footer}
    </>
  );
}

/** 第一次选保存目标的对话框，整页只放一份；收图、pixiv 收藏与关注的结果都由全局轻提示说明。 */
export function CollectPrompts({ collecting }: { collecting: Collecting }) {
  const { t } = useTranslation("subscriptions");
  return (
    <>
      {collecting.asking && (
        <SaveDestinationDialog
          title={t("browse.chooseDestination")}
          summary={
            collecting.asking.works.length === 1
              ? collecting.asking.works[0].title
              : t("browse.worksCount", { count: collecting.asking.works.length })
          }
          confirmLabel={t("browse.collect")}
          initial={collecting.remembered}
          onConfirm={collecting.confirm}
          onClose={collecting.cancel}
        />
      )}
    </>
  );
}
