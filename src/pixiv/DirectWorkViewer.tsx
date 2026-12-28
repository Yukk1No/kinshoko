import { useLayoutEffect, useMemo } from "react";
import type { PixivWork } from "../bindings/PixivWork";
import type { LocateTile } from "../viewer/tileAnchor";
import { ViewerLayer } from "../viewer/ViewerLayer";
import { useInspectorSlot, useSlotOwner } from "../wall/kit";
import type { ArtistHead } from "./ArtistsView";
import { type InspectorReport, usePixivInspectorContext } from "./PixivInspector";
import { PixivViewer } from "./PixivViewer";
import type { Collecting } from "./useCollect";

type DirectPage = { id: string; work: PixivWork; page: number };

/** 查看器层按它问格子在哪。 */
export const directPageId = (work: PixivWork, page: number) => `direct:${work.id}:${page}`;

/**
 * 搜索框认出的作品、从图库来看的作品直接打开的查看器；只有这一件作品，翻页在它的各页之间。从图库来的由 `locate`
 * 给出原来那张图的格子，图从那里飞出、飞回；没有格子时开合是淡入淡出（#1107）。
 * 关上后查看器层留着它淡出，`viewed` 已经是 null。
 */
export function DirectWorkViewer({
  viewed,
  locate,
  safe,
  collecting,
  onStep,
  onClose,
  onArtist,
}: {
  viewed: { work: PixivWork; page: number } | null;
  locate: LocateTile;
  safe: boolean;
  collecting: Collecting;
  onStep: (delta: -1 | 1) => void;
  onClose: () => void;
  onArtist: (artist: ArtistHead) => void;
}) {
  const inspector = usePixivInspectorContext();
  const { track } = collecting;
  const work = viewed?.work ?? null;
  useLayoutEffect(() => (work ? track([[work]]) : undefined), [track, work]);
  // 详情面板显示这一整件作品，翻页不变。按 `viewed` 报，不等查看器淡出：关上的当帧面板就回到墙上的选择。
  const details = useMemo<InspectorReport | null>(() => (work ? { works: [work], onArtist } : null), [work, onArtist]);
  useInspectorSlot(inspector?.reportDirect, useSlotOwner(), details, null);
  const opened = useMemo<DirectPage | null>(
    () => (viewed ? { id: directPageId(viewed.work, viewed.page), work: viewed.work, page: viewed.page } : null),
    [viewed],
  );
  return (
    <ViewerLayer opened={opened} appear locate={locate} isSealed={(page) => safe && page.work.explicit}>
      {(page) => (
        <PixivViewer
          work={page.work}
          page={page.page}
          position={{ index: page.page, total: page.work.pages.length }}
          onStep={onStep}
          onBack={onClose}
          collected={collecting.collected.get(page.work.id)}
          busy={collecting.busy.has(page.work.id)}
          collectDisabled={collecting.collectDisabled}
          onCollect={collecting.collect}
          onArtist={onArtist}
          inspectorOpen={inspector?.open ?? false}
          onToggleInspector={inspector?.toggle}
        />
      )}
    </ViewerLayer>
  );
}
