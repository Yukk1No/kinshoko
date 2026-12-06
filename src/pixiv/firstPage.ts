import { createContext, useCallback } from "react";
import { useTranslation } from "react-i18next";
import { subscription } from "../bindings/commands/subscription";
import type { Feed } from "../bindings/Feed";
import type { WorksPage } from "../bindings/WorksPage";
import { createBackendMirror } from "../ipc/backendMirror";
import { isLensChanged } from "../ipc/tagsAndSearch";
import { errorText } from "../ipc/commandError";
import { useBackendMirror, useMirrorErrorReport } from "../ipc/useBackendMirror";
import { useOptionalToast } from "../ui/Toast";

export const BrowseOwner = createContext<string | null>(null);

type Query = { ownerUserId: string; safeMode: boolean; feed: Feed };

const firstPages = createBackendMirror<string, WorksPage>({
  read: (key) => subscription.subscriptionBrowse({ ...(JSON.parse(key) as Query), cacheOnly: true }),
  stale: isLensChanged,
});

export function useFirstPage(query: Query | null) {
  const snapshot = useBackendMirror(firstPages, JSON.stringify(query), query !== null);
  const toast = useOptionalToast();
  const { t } = useTranslation("subscriptions");
  const report = useCallback(
    (error: unknown) => toast?.error(t("browse.failed", { error: errorText(error) })),
    [toast, t],
  );
  useMirrorErrorReport(snapshot.error, report);
  return snapshot;
}
