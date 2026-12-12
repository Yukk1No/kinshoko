import { useCallback, useState } from "react";
import { useTranslation } from "react-i18next";
import { useFloatEscape, usePaneFold } from "../shell/paneFit";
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
  const [sidebarElement, setSidebarElement] = useState<HTMLElement | null>(null);
  const panes = usePaneFold({
    body: bodyWidth,
    inspector: inspector.inspectorOpen || inspectorTemporarilyHidden ? inspector.panelWidth : 0,
    inspectorTemporarilyHidden,
    paneOpen,
    onPaneOpen,
  });
  // 面板开合时图片墙一开始就按终点宽度排，卡片随面板一起滑到位；浮在墙上的侧栏不占墙的宽度。
  // 窄窗口里两边会一起让位或收回，变化一并算进终点。
  const panelSlide = usePanelSlide([
    { element: sidebarElement, finalWidth: panes.floating ? null : panes.sidebar },
    {
      element: inspector.inspectorElement,
      finalWidth: inspectorFloating ? null : inspector.inspectorOpen ? inspector.shownWidth : 0,
    },
  ]);

  return { panes, panelSlide, setSidebarElement, restoreInspectorFocus };
}
