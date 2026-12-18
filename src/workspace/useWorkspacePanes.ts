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
  panePinned: boolean,
  onPanePinned: (pinned: boolean) => void,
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
    pinned: panePinned,
    onPinned: onPanePinned,
    hidden,
  });
  // 侧栏这张纸里按多宽排：不并排（抽屉）时 panes.sidebar 是 0，纸仍按上次并排的宽度画（frame.css）。
  const [sheetWidth, setSheetWidth] = useState(panes.sidebar || SIDEBAR_WIDTH.initial);
  if (panes.sidebar > 0 && panes.sidebar !== sheetWidth) setSheetWidth(panes.sidebar);
  // 详情面板开合时图片墙一开始就按终点宽度排，卡片随面板一起滑到位；抽屉里的侧栏不占墙的宽度。
  // 窄窗口里两边会一起让位或收回，变化一并算进终点。
  const panelSlide = usePanelSlide([
    { element: sidebarElement, finalWidth: panes.docked ? panes.sidebar : null },
    {
      element: inspector.inspectorElement,
      finalWidth: inspectorFloating ? null : inspector.inspectorOpen ? inspector.shownWidth : 0,
    },
  ]);

  /** 开着的抽屉固定成并排；并排放不下时没有。 */
  const pin = panes.pinnable ? () => onPanePinned(true) : undefined;
  return { panes, sheetWidth, panelSlide, setSidebarElement, restoreInspectorFocus, pin };
}
