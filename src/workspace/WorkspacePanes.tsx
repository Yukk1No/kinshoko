import { useCallback, useContext, useLayoutEffect, useState, type ComponentProps, type CSSProperties } from "react";
import { useTranslation } from "react-i18next";
import {
  fitPanes,
  floatingInspectorWidth,
  inspectorFloats,
  isNarrow,
  PaneOpenContext,
  SIDEBAR_WIDTH,
  useFloatEscape,
  usePaneFold,
} from "../shell/paneFit";
import { PaneLayout, SheetDesk } from "../shell/WindowSheets";
import { usePanelSlide } from "../shell/usePanelSlide";
import { DROP_SLOT_RATIO, useAcceptsFiles, useDropsIntoWall } from "../library/fileDrag";
import { Wall } from "../wall/Wall";
import { focusWallCard } from "../wall/wallFocus";
import { useInspectorShortcut } from "./useInspectorShortcut";
import type { WorkspaceInspectorState } from "./useWorkspaceInspector";

export function WorkspaceWall(props: ComponentProps<typeof Wall>) {
  const { inset, panelSlide } = useContext(PaneLayout)!;
  const lead = useDropsIntoWall() && !props.viewerOpen ? DROP_SLOT_RATIO : null;
  return <Wall {...props} inset={inset} settle={panelSlide} lead={lead} />;
}

export function useInspectorFocus(
  inspector: WorkspaceInspectorState,
  appBody: HTMLDivElement | null,
  wallHost: HTMLDivElement | null,
  inspectorFloating: boolean,
  hidden: boolean,
  viewerOpen: boolean,
) {
  const { t } = useTranslation("viewer");
  useInspectorShortcut(inspector.toggleInspector, hidden || viewerOpen);
  const restoreInspectorFocus = useCallback(() => {
    if (focusWallCard(wallHost)) return;
    const label = t("tools.showInspector");
    window.setTimeout(() => {
      const button = [...(appBody?.querySelectorAll<HTMLButtonElement>(".topbar button") ?? [])].find(
        (candidate) => candidate.getAttribute("aria-label") === label,
      );
      button?.focus({ preventScroll: true });
    }, 0);
  }, [appBody, t, wallHost]);
  useFloatEscape(inspector.inspectorOpen && inspectorFloating, inspector.closeInspector, {
    pane: "inspector",
    disabled: hidden || viewerOpen,
    focusWithin: inspector.inspectorElement,
    restoreFocus: restoreInspectorFocus,
  });
  return restoreInspectorFocus;
}

export function WorkspaceDesk({
  inspector,
  bodyWidth,
  inspectorTemporarilyHidden,
  onPaneOpen,
  foldersHere,
  children,
  ...desk
}: ComponentProps<typeof SheetDesk> & {
  inspector: WorkspaceInspectorState;
  bodyWidth: number;
  inspectorTemporarilyHidden: boolean;
  onPaneOpen: (open: boolean) => void;
  /** 左栏此刻是文件夹树（不是参考组或截图历史）。 */
  foldersHere: boolean;
}) {
  const paneOpen = useContext(PaneOpenContext);
  const panes = usePaneFold({
    body: bodyWidth,
    inspector: inspector.inspectorOpen || inspectorTemporarilyHidden ? inspector.panelWidth : 0,
    inspectorTemporarilyHidden,
    paneOpen,
    onPaneOpen,
  });
  useFloatEscape(panes.floating, () => onPaneOpen(false));
  // 主区滑过侧栏，留在原地的纸保持上次并排时的宽度。
  const [sheetWidth, setSheetWidth] = useState(panes.sidebar || SIDEBAR_WIDTH.initial);
  if (panes.sidebar > 0 && panes.sidebar !== sheetWidth) setSheetWidth(panes.sidebar);
  // 拖着文件进来时，收着的侧栏临时滑开，好指到别的文件夹；放下或离开就收回，不改开合的记录。
  // 图片墙不为它重新排版（inset 不变），只整块平移。并排放不下的窄窗口不滑开，免得盖住图片墙。
  const borrowed =
    useAcceptsFiles() &&
    foldersHere &&
    !paneOpen &&
    !isNarrow(bodyWidth, inspector.inspectorOpen ? inspector.panelWidth : 0);
  const sidebar = borrowed ? sheetWidth : panes.sidebar;
  const inspectorFloating = inspectorFloats(bodyWidth);
  const width = inspector.panelWidth;
  const shownWidth = inspectorFloating
    ? floatingInspectorWidth(bodyWidth, width)
    : fitPanes(bodyWidth, width, paneOpen && !isNarrow(bodyWidth, width)).inspector;
  // 面板与右下角挂在 body 上的任务卡片共用这个宽度。
  useLayoutEffect(() => {
    document.documentElement.style.setProperty("--inspector-width", `${shownWidth}px`);
    return () => {
      document.documentElement.style.removeProperty("--inspector-width");
    };
  }, [shownWidth]);
  const panelSlide = usePanelSlide(
    inspectorFloating ? null : inspector.inspectorElement,
    inspector.inspectorOpen ? shownWidth : 0,
  );

  return (
    <SheetDesk {...desk} style={{ "--sidebar-width": `${sheetWidth}px` } as CSSProperties}>
      <PaneLayout value={{ ...panes, sidebar, borrowed, open: paneOpen || borrowed, panelSlide }}>
        {children}
      </PaneLayout>
    </SheetDesk>
  );
}
