import type { TFunction } from "i18next";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import type { Subscription } from "../bindings/Subscription";
import { failureText } from "../subscriptions/checkStatus";
import { normalizePixivArtistId } from "../subscriptions/pixivArtistId";
import { Tip } from "../ui/Tip";
import { WarnIcon } from "../ui/WarnIcon";
import { ArtistAvatar } from "./ArtistAvatar";
import type { ArtistHead } from "./ArtistsView";
import type { ArtistDirectoryControl } from "./useArtistDirectoryControl";

export type Activity = {
  // undefined 表示尚无名单或目录快照，不能当作未订阅或从未收到新图。
  subscription: Subscription | null | undefined;
  lastReceivedAt?: number | null;
  unfollowed?: boolean;
};

export function artistActivity(control: ArtistDirectoryControl, userId: string): Activity {
  const key = normalizePixivArtistId(userId) ?? userId;
  const row = control.byId.get(key);
  const subscription = control.localByArtist.get(key);
  return {
    subscription: subscription ?? (control.ready ? null : row?.subscription),
    lastReceivedAt: row?.subscription?.id === subscription?.id ? row?.lastReceivedAt : undefined,
  };
}

function updateText(row: Activity, t: TFunction<"subscriptions", undefined>, now: number): string {
  if (row.subscription === undefined) return "";
  if (!row.subscription) return t("browse.notSubscribed");
  if (row.lastReceivedAt === undefined) return t("browse.subscribed");
  if (!row.lastReceivedAt) {
    // 订阅很久了还没收到过：说出多久，免得以为是刚订阅的。
    const months = Math.floor((now - row.subscription.createdAt) / 86_400_000 / 30);
    return months >= 2 ? t("browse.noNewForMonths", { count: months }) : t("browse.noNewYet");
  }
  const days = Math.floor((now - row.lastReceivedAt) / 86_400_000);
  if (days <= 0) return t("browse.newToday");
  if (days < 30) return t("browse.newDaysAgo", { count: days });
  return t("browse.quietMonths", { count: Math.max(1, Math.floor(days / 30)) });
}

const receivedToday = ({ subscription, lastReceivedAt }: Activity, now: number) =>
  !!subscription && !!lastReceivedAt && now - lastReceivedAt < 86_400_000;

export function ArtistIdentity({
  artist,
  size,
  activity,
  now,
  hideAvatar,
  hideUnsubscribed,
  title,
  children,
}: {
  artist: ArtistHead;
  size: "list" | "card" | "hero";
  activity: Activity;
  now: number;
  hideAvatar?: boolean;
  /** 旁边就是“订阅”时，不再写一遍“未订阅”。 */
  hideUnsubscribed?: boolean;
  title: ReactNode;
  children?: ReactNode;
}) {
  const { t } = useTranslation("subscriptions");
  const bare = hideUnsubscribed && !activity.subscription;
  const unfollowed = activity.unfollowed && <span>{t("browse.notFollowed")}</span>;
  return (
    <div className="pw-identity" data-size={size}>
      {!hideAvatar && (
        <ArtistAvatar
          name={artist.name}
          avatar={artist.avatar ?? null}
          userId={artist.userId}
          className={size === "hero" ? "pw-avatar pw-artist-hero-avatar" : "pw-avatar"}
        />
      )}
      <div className="pw-identity-text">
        {size === "card" ? (
          <div className="pw-dir-title k-description">
            {title}
            {unfollowed}
          </div>
        ) : (
          title
        )}
        {!bare && (
          <div className="pw-dir-meta k-description">
            {activity.subscription?.lastError ? (
              <Tip label={failureText(activity.subscription.lastError)}>
                <span className="k-list-desc is-warn pw-dir-warn" tabIndex={0}>
                  <WarnIcon />
                  {t("lastFailed")}
                </span>
              </Tip>
            ) : (
              <span className={receivedToday(activity, now) ? "pw-dir-fresh" : undefined}>
                {updateText(activity, t, now)}
              </span>
            )}
            {size !== "card" && unfollowed}
          </div>
        )}
        {children}
      </div>
    </div>
  );
}
