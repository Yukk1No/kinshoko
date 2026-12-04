import { useLayoutEffect, useMemo } from "react";
import type { PixivWork } from "../bindings/PixivWork";
import type { ArtistHead } from "./ArtistsView";
import { usePixivInspectorContext } from "./PixivInspector";
import { PixivViewer } from "./PixivViewer";
import type { Collecting } from "./useCollect";

/** 搜索框认出的作品直接打开的查看器；只有这一件作品，翻页在它的各页之间。 */
export function DirectWorkViewer({
  viewed,
  collecting,
  onStep,
  onClose,
  onArtist,
}: {
  viewed: { work: PixivWork; page: number };
  collecting: Collecting;
  onStep: (delta: -1 | 1) => void;
  onClose: () => void;
  onArtist: (artist: ArtistHead) => void;
}) {
  const inspector = usePixivInspectorContext();
  const owner = useMemo(() => ({}), []);
  const reportViewer = inspector?.reportViewer;
  useLayoutEffect(() => {
    reportViewer?.(owner, true);
    return () => reportViewer?.(owner, false);
  }, [reportViewer, owner]);
  const { track } = collecting;
  useLayoutEffect(() => track([[viewed.work]]), [track, viewed.work]);
  return (
    <PixivViewer
      work={viewed.work}
      page={viewed.page}
      position={{ index: viewed.page, total: viewed.work.pageCount }}
      onStep={onStep}
      onBack={onClose}
      collected={collecting.collected.get(viewed.work.id)}
      busy={collecting.busy.has(viewed.work.id)}
      onCollect={collecting.collect}
      onArtist={onArtist}
      inspectorOpen={inspector?.open ?? false}
      onToggleInspector={inspector?.toggle}
    />
  );
}
