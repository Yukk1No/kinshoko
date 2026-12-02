import type { ArtistSummary } from "../bindings/ArtistSummary";
import { createBackendMirror } from "../ipc/backendMirror";
import { useBackendMirror } from "../ipc/useBackendMirror";
import { subscriptionArtistSummaries } from "../ipc/pixivBrowse";

/**
 * 画师速切托盘用的批量本地摘要（#950）：只按用户 ID 批读后端已经知道的摘要，不为托盘触发 `/v1/user/detail`。
 * 键是逗号分隔的用户 ID；订阅名单变了就换键重读。
 */
const summariesMirror = createBackendMirror<string, readonly ArtistSummary[]>({
  read: (key) => subscriptionArtistSummaries(key ? key.split(",") : []),
});

export function useArtistSummaries(userIds: readonly string[] | null) {
  const key = userIds?.join(",") ?? "";
  return useBackendMirror(summariesMirror, key, userIds !== null);
}
