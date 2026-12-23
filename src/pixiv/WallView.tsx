import { usePixivDensity } from "./density";
import { type ReactNode, useEffect, useMemo } from "react";
import { useTranslation } from "react-i18next";
import type { Artist } from "../bindings/Artist";
import { SaveDestinationDialog } from "../library/SaveDestination";
import { DialogShell } from "../ui/DialogShell";
import { ObjectSummary } from "../ui/ObjectSummary";
import { describeIntent, intentThumbs } from "./collectIntent";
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
  header,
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
  /** 墙头：卷首名片这类在作品上方、随墙一起滚的一块。 */
  header?: ReactNode;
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
  // 一件也没读到就失败了：和空状态同一个位置说原因，不留一面空墙加底下一行字。
  const blank = !loading && !!failed && allWorks.length === 0;
  return (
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
      header={header}
      empty={status.empty ? empty : blank ? <PixivStatus page failed={failed} retry={retry} /> : null}
      tail={
        <>
          {!blank && <PixivStatus loading={loading} failed={failed || null} retry={retry} />}
          {footer}
        </>
      }
    />
  );
}

/** 订阅页的墙、详情和查看器共用一次确认。只收藏时没有本地去向。 */
export function CollectPrompts({ collecting, safe }: { collecting: Collecting; safe: boolean }) {
  const { t } = useTranslation("subscriptions");
  const { t: common } = useTranslation("common");
  const { asking, cancel, confirm, remembered } = collecting;
  if (!asking) return null;
  const { title, facts, label, local } = describeIntent(t, asking);
  if (!local) {
    return (
      <DialogShell
        open
        purpose="form"
        title={t("browse.bookmark")}
        onOpenChange={(open) => {
          if (!open) cancel();
        }}
        footer={
          <>
            <span className="k-grow" />
            <button type="button" className="k-btn" onClick={cancel}>
              <span className="k-label">{common("saveDestination.cancel")}</span>
            </button>
            <button type="button" className="k-btn is-primary" onClick={() => void confirm(null)}>
              <span className="k-label">{label}</span>
            </button>
          </>
        }
      >
        <ObjectSummary compact title={title} facts={facts} thumbs={intentThumbs(asking, safe)} />
      </DialogShell>
    );
  }
  return (
    <SaveDestinationDialog
      title={t("browse.chooseDestination")}
      summary={<ObjectSummary compact title={title} facts={facts} thumbs={intentThumbs(asking, safe)} />}
      confirmLabel={label}
      initial={remembered}
      onConfirm={confirm}
      onClose={cancel}
    />
  );
}
