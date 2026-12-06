import { PanelRightClose } from "kubai-icons-react/line";
import { useTranslation } from "react-i18next";
import { useRef } from "react";
import type { SafeModeScope } from "../bindings/SafeModeScope";
import type { WorkspaceStatus } from "../bindings/WorkspaceStatus";
import { SelectionPanel } from "../library/SelectionPanel";
import { WorkspaceSources } from "../library/WorkspacePane";
import { InspectorResizer } from "../shell/InspectorResizer";
import { WinCtrls } from "../ui/WinCtrls";
import { sameInspectorContent, type InspectorContent, type WorkspaceInspectorState } from "./useWorkspaceInspector";
import { Tip } from "../ui/Tip";
import { TagPanel } from "../library/TagPanel";
import { tagFrozen, useFrozenOwner } from "./frozenConsumers";
import { InspectorEmpty } from "./InspectorEmpty";

/** 工作区右侧的详情面板：明确打开的来源整理，或当前选择的整理；没有可整理的内容时留空，宽度不变。收起时不读详情。 */
export function WorkspaceInspector({
  inspector,
  status,
  safe,
  safeModeScope,
  reloadKey,
  vocabularyKey,
  clearCurrentSelection,
  selectionIsCurrent,
  onError,
  onInspectorWidth,
  floating,
}: {
  inspector: WorkspaceInspectorState;
  floating: boolean;
  status: WorkspaceStatus | null;
  safe: boolean;
  safeModeScope?: SafeModeScope;
  reloadKey: number;
  vocabularyKey: number;
  clearCurrentSelection: () => void;
  selectionIsCurrent: () => boolean;
  onError: (error: unknown) => void;
  onInspectorWidth: (width: number) => void;
}) {
  const owner = useFrozenOwner();
  const { t } = useTranslation("workspace");
  const {
    setInspectorElement,
    inspected,
    selected,
    inspectorOpen,
    draggedWidth,
    setDraggedWidth,
    panelWidth,
    closeInspector,
    closeSources,
    selectionLibrary,
    eligible,
    panelIds,
  } = inspector;
  // 收起时不读详情；但开着时已经在看的内容收起后留着，没保存的备注草稿再打开还在。换了内容才放下。
  const content = inspected?.id ?? inspector.frozen?.revision ?? selected;
  const shown = useRef<InspectorContent | null>(null);
  // 收起期间内容一换就忘掉：再换回原来那张时不在收起的面板里重新挂载、去读详情。
  if (inspectorOpen || sameInspectorContent(shown.current, content)) shown.current = content;
  else shown.current = null;
  const keepContent = shown.current !== null;
  return (
    <aside
      ref={setInspectorElement}
      className="inspector"
      aria-label={t("inspector.label")}
      data-selection={inspected?.id ?? (selected.size === 1 ? selected.values().next().value : undefined)}
      data-collapsed={!inspectorOpen}
      data-resizing={draggedWidth !== null}
      data-float={floating || undefined}
      aria-hidden={!inspectorOpen}
      inert={!inspectorOpen}
    >
      <InspectorResizer
        width={panelWidth}
        onResize={(width, done) => {
          if (!done) {
            setDraggedWidth(width);
            return;
          }
          setDraggedWidth(null);
          onInspectorWidth(width);
        }}
      />
      <header className="insp-head" data-tauri-drag-region>
        <Tip label={t("inspector.collapse")}>
          <button
            type="button"
            className="k-icon-btn"
            aria-label={t("inspector.collapse")}
            onClick={closeInspector}
            data-kubai-trigger
          >
            <PanelRightClose size={16} aria-hidden="true" trigger="parent" strokeWidth={1.75} />
          </button>
        </Tip>
        <span className="insp-title">{t("inspector.title")}</span>
        {inspectorOpen && <WinCtrls />}
      </header>
      <div className="insp-body">
        {!keepContent ? null : inspected ? (
          <WorkspaceSources
            key={inspected.id}
            card={inspected}
            registrations={status?.libraries ?? []}
            safe={safe}
            safeModeScope={safeModeScope}
            reloadKey={reloadKey}
            onClose={() => {
              if (selectionIsCurrent()) closeSources(clearCurrentSelection);
            }}
          />
        ) : owner &&
          inspector.frozen &&
          selectionLibrary &&
          !(inspector.frozen.count === 1 && panelIds.length === 1) ? (
          <div className="selection">
            <TagPanel
              libraryId={selectionLibrary}
              ids={[]}
              frozen={{
                count: inspector.frozen.count,
                revision: inspector.frozen.revision,
                edit: (edits) => tagFrozen(owner, selectionLibrary, edits),
              }}
              safe={safe}
              generation={vocabularyKey}
              onError={onError}
            />
          </div>
        ) : panelIds.length === 0 ? (
          <InspectorEmpty />
        ) : (
          eligible && (
            <SelectionPanel
              libraryId={selectionLibrary ?? ""}
              selected={new Set(panelIds)}
              onClear={clearCurrentSelection}
              reloadKey={reloadKey}
              onError={onError}
              safeMode={safe}
              safeModeScope={safeModeScope}
              generation={vocabularyKey}
            />
          )
        )}
      </div>
    </aside>
  );
}
