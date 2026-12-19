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
  const panes = usePaneFold({
    body: bodyWidth,
    inspector: inspector.inspectorOpen || inspectorTemporarilyHidden ? inspector.panelWidth : 0,
    inspectorTemporarilyHidden,
    paneOpen,
    onPaneOpen,
  });
  // 主区滑过侧栏，留在原地的纸保持上次并排时的宽度。
  const [sheetWidth, setSheetWidth] = useState(panes.sidebar || SIDEBAR_WIDTH.initial);
  if (panes.sidebar > 0 && panes.sidebar !== sheetWidth) setSheetWidth(panes.sidebar);
  const panelSlide = usePanelSlide(
    inspector.inspectorElement,
    inspectorFloating ? null : inspector.inspectorOpen ? inspector.shownWidth : 0,
  );

  return { panes, sheetWidth, panelSlide, restoreInspectorFocus };
}
