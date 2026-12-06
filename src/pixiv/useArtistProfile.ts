import { useCallback, useContext } from "react";
import { useTranslation } from "react-i18next";
import type { ArtistDetail } from "../bindings/ArtistDetail";
import { errorText } from "../ipc/commandError";
import { useBackendMirror, useMirrorErrorReport } from "../ipc/useBackendMirror";
import { artistProfileKey, artistProfileMirror } from "../state/artists";
import { useOptionalToast } from "../ui/Toast";
import { BrowseOwner } from "./firstPage";

function useProfile(userId: string) {
  const owner = useContext(BrowseOwner);
  return useBackendMirror(artistProfileMirror, artistProfileKey(owner, userId));
}

/**
 * 单画师页卷首的名片资料。作品墙不等它；读到旧缓存（离线或限流回退）时给一次轻提示，
 * 完全读不到时只保留作品页已有的名字与头像。
 */
export function useArtistProfile(userId: string) {
  const state = useProfile(userId);
  const toast = useOptionalToast();
  const { t } = useTranslation("subscriptions");
  const cached = state.value?.kind === "cached" ? state.value : null;
  const report = useCallback(
    (detail: unknown) => {
      const stale = detail as Extract<ArtistDetail, { kind: "cached" }>;
      toast?.show({ title: t("browse.artistProfileCached", { error: errorText(stale.reason) }), tone: "info" });
    },
    [t, toast],
  );
  useMirrorErrorReport(cached, report);
  const reportFailure = useCallback(
    (error: unknown) => {
      toast?.show({ title: t("browse.artistProfileFailed", { error: errorText(error) }), tone: "info" });
    },
    [t, toast],
  );
  useMirrorErrorReport(state.error, reportFailure);
  return state;
}

/**
 * 左上的岛用的画师头像：和卷首名片读同一份资料（共用一次读取），读不到时用进入画师页时带来的头像。
 * 不报读取失败，卷首名片已经报过。
 */
export function useArtistAvatar(userId: string, fallback: string | null | undefined): string | null {
  const state = useProfile(userId);
  return state.value?.artist.avatar ?? fallback ?? null;
}
