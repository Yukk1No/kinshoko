import { createContext, useCallback } from "react";
import { useTranslation } from "react-i18next";
import { errorText } from "../ipc/commandError";
import { useBackendMirror, useMirrorErrorReport } from "../ipc/useBackendMirror";
import { type FirstPageQuery as Query, firstPages } from "../state/subscriptions";
import { useOptionalToast } from "../ui/Toast";

export const BrowseOwner = createContext<string | null>(null);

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
