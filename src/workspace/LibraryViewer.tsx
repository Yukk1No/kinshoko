import { type ColorFind, ColorFindContext } from "../colors/colorFind";
import { isTrashScope } from "../library/trashScope";
import type { BrowseScope } from "../bindings/BrowseScope";
import { type BrowserCard } from "../wall/Wall";
import { type WallMenuActions } from "../wall/WallMenu";
import { Viewer } from "../viewer/Viewer";
import { ViewerLayer } from "../viewer/ViewerLayer";
import type { LocateTile } from "../viewer/tileAnchor";
import { ErrorBoundary } from "../ui/ErrorBoundary";
import { ViewerRecovery } from "../viewer/ViewerRecovery";

/**
 * 同一工作区浏览所有已登记资料库。没有“窗口打开的资料库”（ADR-0008）：资料库只来自卡片、浏览范围
 * 或画师的明确选择，后端按需切换可写句柄不影响这里的任何状态。
 */

// 图片页的查看器：资料库 Adapter 放进查看器层（#1103），开合由查看器层负责。

type Props = {
  viewing: BrowserCard | null;
  setViewing: (card: BrowserCard | null) => void;
  /** 图片墙上的格子在哪。 */
  locate: LocateTile;
  safe: boolean;
  /** 要立刻看到图片墙（页面藏起、捕获请求）。 */
  instant: boolean;
  /** 浏览结果撤销了这次查看（换范围、改条件、变严）时递增：还在飞回的过渡当场收掉。 */
  revoked: number;
  reloadKey: number;
  viewerPosition: { current: { index: number; total: number } | undefined };
  /** 换到上一张或下一张；返回那一头还有没有图（可能要先读下一页）。 */
  step: (delta: -1 | 1) => boolean;
  viewCrop: boolean;
  inspectorOpen: boolean;
  toggleInspector: () => void;
  scope: BrowseScope;
  wallActions: WallMenuActions;
  /** 看图取色后找同色。 */
  colorFind: ColorFind;
};

export function LibraryViewer({
  viewing,
  setViewing,
  locate,
  safe,
  instant,
  revoked,
  reloadKey,
  viewerPosition,
  step,
  viewCrop,
  inspectorOpen,
  toggleInspector,
  scope,
  wallActions,
  colorFind,
}: Props) {
  return (
    <ViewerLayer
      opened={viewing}
      locate={locate}
      isSealed={(card) => card.adult && safe}
      instant={instant}
      scopeKey={revoked}
    >
      {(card) => (
        <ErrorBoundary
          surface="library-viewer"
          resetKey={`${card.libraryId}:${card.imageId ?? card.id}:${reloadKey}`}
          fallback={({ retry }) => <ViewerRecovery retry={retry} onClose={() => setViewing(null)} />}
        >
          <ColorFindContext value={colorFind}>
            <Viewer
              onFindColor={(hex) => colorFind.findEverywhere(hex, card.id)}
              libraryId={card.libraryId}
              card={{ ...card, id: card.imageId ?? card.id }}
              onClose={() => setViewing(null)}
              reloadKey={reloadKey}
              position={viewerPosition.current}
              onStep={step}
              startCrop={viewCrop}
              inspectorOpen={inspectorOpen}
              onToggleInspector={toggleInspector}
              onTrash={
                !viewing ||
                (viewing.sources?.find((source) => source.libraryId === viewing.libraryId)?.deleted ??
                  isTrashScope(scope))
                  ? undefined
                  : () => {
                      wallActions.edit([viewing], [{ kind: "delete" }], true);
                      // 接着看下一张，后面没有了就看上一张。这张不在浏览结果里（没有序号）时没有“下一张”，关闭查看器。
                      if (!viewerPosition.current || !(step(1) || step(-1))) setViewing(null);
                    }
              }
            />
          </ColorFindContext>
        </ErrorBoundary>
      )}
    </ViewerLayer>
  );
}
