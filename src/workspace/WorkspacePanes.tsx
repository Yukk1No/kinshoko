import {
  useCallback,
  useContext,
  useLayoutEffect,
  useMemo,
  useState,
  type ComponentProps,
  type CSSProperties,
} from "react";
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
import { Wall } from "../wall/Wall";
import { focusWallCard } from "../wall/wallFocus";
import { useInspectorShortcut } from "./useInspectorShortcut";
import type { WorkspaceInspectorState } from "./useWorkspaceInspector";

export function WorkspaceWall(props: ComponentProps<typeof Wall>) {
  const { inset, panelSlide } = useContext(PaneLayout)!;
  return <Wall {...props} inset={inset} settle={panelSlide} />;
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
  children,
  ...desk
}: ComponentProps<typeof SheetDesk> & {
  inspector: WorkspaceInspectorState;
  bodyWidth: number;
  inspectorTemporarilyHidden: boolean;
  onPaneOpen: (open: boolean) => void;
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

  const layout = useMemo(
    () => ({ sidebar: panes.sidebar, inset: panes.inset, floating: panes.floating, open: paneOpen, panelSlide }),
    [panes.sidebar, panes.inset, panes.floating, paneOpen, panelSlide],
  );

  return (
    <SheetDesk {...desk} style={{ "--sidebar-width": `${sheetWidth}px` } as CSSProperties}>
      <PaneLayout value={layout}>{children}</PaneLayout>
    </SheetDesk>
  );
}
