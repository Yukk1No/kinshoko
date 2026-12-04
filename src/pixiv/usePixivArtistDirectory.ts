import { useCallback, useMemo } from "react";
import { useTranslation } from "react-i18next";
import type { Artist } from "../bindings/Artist";
import type { ArtistOptions } from "../bindings/ArtistOptions";
import type { SubscriptionStatus } from "../bindings/SubscriptionStatus";
import { errorText } from "../ipc";
import { useArtistDirectory } from "../ipc/useArtistDirectory";
import { useToast } from "../ui/Toast";
import { useArtistDirectoryControl } from "./useArtistDirectoryControl";
import { useArtistDirectoryView } from "./useArtistDirectoryView";
import type { Subscriptions } from "./useSubscriptions";

/**
 * 订阅页的统一画师目录接缝：目录镜像、统一写入口、筛选视图、速切托盘 rows 与左上目录控制条共用一份状态。
 * `ensureFresh` 只在这里开着；单画师页与托盘都读同一份，不各自请求。
 */
export function usePixivArtistDirectory({
  status,
  safe,
  subs,
  onAdd,
}: {
  status: SubscriptionStatus | null;
  safe: boolean;
  subs: Subscriptions;
  onAdd: () => void;
}) {
  const { t } = useTranslation("subscriptions");
  const toast = useToast();
  const ownerUserId = status?.enabled && status.login.state !== "loggedOut" ? status.login.account.userId : null;
  const reportDirectory = useCallback(
    (error: unknown) => toast.error(t("browse.directoryReadFailedDetail", { error: errorText(error) })),
    [toast, t],
  );
  const directory = useArtistDirectory({ ownerUserId, safeMode: safe, report: reportDirectory, ensureFresh: true });
  const directoryControl = useArtistDirectoryControl(directory, subs);
  const directoryView = useArtistDirectoryView(directoryControl.rows);
  const subscribeThroughDirectory = useCallback(
    async (artist: Artist, subscription: ArtistOptions) => {
      const row = directoryControl.byId.get(artist.userId);
      await directory.setSubscriptions([{ userId: artist.userId, expected: row?.subscription ?? null, subscription }]);
    },
    [directory, directoryControl.byId],
  );
  const tray = useMemo(
    () =>
      (directoryControl.rows ?? [])
        .filter((row) => row.subscription)
        .map((row) => ({
          userId: row.userId,
          name: row.name,
          avatar: row.avatar,
          lastNewAt: row.lastReceivedAt,
          unseen: false,
          failed: !!row.subscription?.lastError,
        })),
    [directoryControl.rows],
  );
  const directoryTop = useMemo(
    () => ({
      view: directoryView,
      sync: directory.value?.sync ?? null,
      onSyncFull: () => void directory.sync({ kind: "full" }).catch(reportDirectory),
      onCancelSync: () => {
        const running = directory.value?.sync.running;
        if (running) void directory.sync({ kind: "cancel", runId: running.runId }).catch(reportDirectory);
      },
      onAdd,
    }),
    [directory, directoryView, reportDirectory, onAdd],
  );
  return { directoryControl, directoryView, directoryTop, subscribeThroughDirectory, tray };
}
