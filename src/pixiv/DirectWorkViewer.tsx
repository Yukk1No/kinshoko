import { useLayoutEffect, useMemo } from "react";
import type { PixivWork } from "../bindings/PixivWork";
import { ViewerLayer } from "../viewer/ViewerLayer";
import type { ArtistHead } from "./ArtistsView";
import { usePixivInspectorContext } from "./PixivInspector";
import { PixivViewer } from "./PixivViewer";
import type { Collecting } from "./useCollect";

type DirectPage = { id: string; work: PixivWork; page: number };

/** 墙上没有这件作品的格子：查看器层淡入淡出。 */
const noTile = () => null;

/**
 * 搜索框认出的作品直接打开的查看器；只有这一件作品，翻页在它的各页之间。墙上没有它的格子，开合是淡入淡出（#1107）。
 * 关上后查看器层留着它淡出，`viewed` 已经是 null。
 */
export function DirectWorkViewer({
  viewed,
  safe,
  collecting,
  onStep,
  onClose,
  onArtist,
}: {
  viewed: { work: PixivWork; page: number } | null;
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
  const opened = useMemo<DirectPage | null>(
    () => (viewed ? { id: `direct:${viewed.work.id}:${viewed.page}`, work: viewed.work, page: viewed.page } : null),
    [viewed],
  );
  return (
    <ViewerLayer opened={opened} locate={noTile} isSealed={(page) => safe && page.work.explicit}>
      {(page) => (
        <PixivViewer
          work={page.work}
          page={page.page}
          position={{ index: page.page, total: page.work.pageCount }}
          onStep={onStep}
          onBack={onClose}
          collected={collecting.collected.get(page.work.id)}
          busy={collecting.busy.has(page.work.id)}
          onCollect={collecting.collect}
          onArtist={onArtist}
          inspectorOpen={inspector?.open ?? false}
          onToggleInspector={inspector?.toggle}
        />
      )}
    </ViewerLayer>
  );
}
