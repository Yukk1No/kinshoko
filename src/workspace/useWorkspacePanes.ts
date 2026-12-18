import { useCallback, useState } from "react";
import { useTranslation } from "react-i18next";
import { SIDEBAR_WIDTH, useFloatEscape, usePaneFold } from "../shell/paneFit";
import { usePanelSlide } from "../shell/usePanelSlide";
import { focusWallCard } from "../wall/wallFocus";
import { useInspectorShortcut } from "./useInspectorShortcut";
import type { WorkspaceInspectorState } from "./useWorkspaceInspector";

export function useWorkspacePanes(
  inspector: WorkspaceInspectorState,
  appBody: HTMLDivElement | null,
  wallHost: HTMLDivElement | null,
  inspectorFloating: boolean,
  hidden: boolean,
  viewerOpen: boolean,
  bodyWidth: number,
  inspectorTemporarilyHidden: boolean,
  paneOpen: boolean,
  onPaneOpen: (open: boolean) => void,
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
  const [sidebarSpace, setSidebarSpace] = useState<HTMLElement | null>(null);
  const panes = usePaneFold({
    body: bodyWidth,
    inspector: inspector.inspectorOpen || inspectorTemporarilyHidden ? inspector.panelWidth : 0,
    inspectorTemporarilyHidden,
    paneOpen,
    onPaneOpen,
  });
  // 开合只改变主区左边的占位。侧栏整张纸留在原地，收起时仍按上次并排的宽度画。
  const [sheetWidth, setSheetWidth] = useState(panes.sidebar || SIDEBAR_WIDTH.initial);
  if (panes.sidebar > 0 && panes.sidebar !== sheetWidth) setSheetWidth(panes.sidebar);
  // 面板开合时图片墙一开始就按终点宽度排，侧栏开合时由主区带着整面墙移动，窄窗口浮出侧栏不改变墙宽。
  // 窄窗口里两边会一起让位或收回，变化一并算进终点。
  const panelSlide = usePanelSlide([
    { element: sidebarSpace, finalWidth: panes.floating ? null : panes.sidebar, moveAsUnit: true },
    {
      element: inspector.inspectorElement,
      finalWidth: inspectorFloating ? null : inspector.inspectorOpen ? inspector.shownWidth : 0,
    },
  ]);

  return { panes, sheetWidth, panelSlide, setSidebarSpace, restoreInspectorFocus };
}
