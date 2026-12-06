import type { ArtistDetail } from "../bindings/ArtistDetail";
import { createBackendMirror } from "../ipc/backendMirror";
import { subscriptionArtistProfile } from "../ipc/pixivBrowse";

// 画师资料的后端镜像（#147 S12-a 从 pixiv/useArtistProfile.ts 集中到这里）。

/** 画师卷首资料的镜像：同一个 userId 共用一次读取；换画师时旧读取因代次隔离不会写进新画师。 */
export const artistProfileMirror = createBackendMirror<string, ArtistDetail>({
  read: (key) => {
    const [, artist] = JSON.parse(key) as [string | null, string];
    return subscriptionArtistProfile(artist);
  },
});

/** 按浏览来源（`BrowseOwner`）与画师建键：不同来源各读各的。 */
export const artistProfileKey = (owner: string | null, userId: string) => JSON.stringify([owner, userId]);
