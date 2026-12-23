import { InspectorDetails } from "../shell/InspectorDetails";
import { useTranslation } from "react-i18next";
import { useUiLang } from "../i18n";
import { useBackendMirror, useMirrorErrorReport } from "../ipc/useBackendMirror";
import { imageSetTagsMirror } from "../state/library";
import { TagMarks, tagName } from "../search/SearchBox";
import { ArtistOrigin, useArtistReturnTarget } from "../subscriptions/artistJump";
import { memo, useMemo, useRef, useState } from "react";
import type { SafeModeScope } from "../bindings/SafeModeScope";
import type { WorkspaceStatus } from "../bindings/WorkspaceStatus";
import { SelectionPanel } from "../library/SelectionPanel";
import { WorkspaceSources } from "../library/WorkspacePane";
import { InspectorFrame } from "../shell/InspectorFrame";
import { sameInspectorContent, type InspectorContent, type WorkspaceInspectorState } from "./useWorkspaceInspector";
import { TagPanel } from "../library/TagPanel";
import { tagFrozen, useFrozenOwner } from "./frozenConsumers";
import { InspectorAcross } from "./InspectorAcross";
import { InspectorIdle, type InspectorIdleProps } from "./InspectorIdle";
import { type InspectorActions, InspectorActionsContext } from "../library/inspectorActions";
import { FolderJumpContext, type FolderJump } from "../library/FolderDirectory";
import { TagSearchContext, type TagSearch } from "../library/tagSearch";
import { createInspectorNoteDrafts, InspectorNoteDraftsContext } from "../library/inspectorNoteDrafts";
import { DEFAULT_SAFE_MODE_SCOPE } from "../shell/safeLens";

type PanelProps = {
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
  onRestoreFocus: () => void;
  /** 没有选中图片时显示的内容。 */
  idle: InspectorIdleProps;
};

export const WorkspaceInspector = memo(function WorkspaceInspector({
  hidden,
  viewKey,
  viewerId,
  folderJump,
  tagSearch,
  wallActions,
  onPickGroup,
  ...props
}: PanelProps & {
  hidden: boolean;
  viewKey: string;
  viewerId?: string;
  folderJump: FolderJump;
  tagSearch: TagSearch;
  wallActions: InspectorActions["wall"];
  onPickGroup: InspectorActions["onPickGroup"];
}) {
  // 切到订阅时卸载正在看的详情，草稿随仍挂载的图库工作区保留。
  const [drafts] = useState(createInspectorNoteDrafts);
  const { safe, safeModeScope } = props;
  const noteContext = useMemo(
    () => ({ drafts, visibility: { safeMode: safe, scope: safeModeScope ?? DEFAULT_SAFE_MODE_SCOPE } }),
    [drafts, safe, safeModeScope],
  );
  const [choice, setChoice] = useState<{ cardId: string; source: string } | null>(null);
  const { inspected, selectedCards, inspectorOpen } = props.inspector;
  const card = inspected ?? selectedCards[0];
  if (choice && choice.cardId !== inspected?.id) setChoice(null);
  const origin = card
    ? { cardId: card.id, viewerId, viewKey, current: props.selectionIsCurrent, sources: card.sources }
    : null;
  useArtistReturnTarget(origin);
  if (hidden) return null;
  const actions = card ? { card, viewing: viewerId !== undefined, wall: wallActions, onPickGroup } : null;
  return (
    <FolderJumpContext value={folderJump}>
      <TagSearchContext value={tagSearch}>
        <InspectorNoteDraftsContext value={noteContext}>
          <ArtistOrigin value={inspectorOpen ? origin : null}>
            <InspectorActionsContext value={actions}>
              <WorkspaceInspectorPanel
                {...props}
                picked={choice?.source}
                pick={(source) => {
                  if (inspected) setChoice({ cardId: inspected.id, source });
                }}
              />
            </InspectorActionsContext>
          </ArtistOrigin>
        </InspectorNoteDraftsContext>
      </TagSearchContext>
    </FolderJumpContext>
  );
});

/** 工作区右侧的详情面板：明确打开的来源整理，或当前选择的整理；没有可整理的内容时留空，宽度不变。收起时不读详情。 */
function WorkspaceInspectorPanel({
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
  onRestoreFocus,
  floating,
  picked,
  pick,
  idle,
}: PanelProps & { picked?: string; pick: (source: string) => void }) {
  const { t } = useTranslation("inspector");
  const owner = useFrozenOwner();
  const {
    setInspectorElement,
    inspected,
    selected,
    inspectorOpen,
    drag,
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
    <InspectorFrame
      ref={setInspectorElement}
      data-selection={inspected?.id ?? (selected.size === 1 ? selected.values().next().value : undefined)}
      open={inspectorOpen}
      floating={floating}
      drag={drag}
      onWidth={onInspectorWidth}
      onCollapse={closeInspector}
      onRestoreFocus={onRestoreFocus}
    >
      {!keepContent ? null : inspector.imageSet ? (
        <ImageSetTags {...inspector.imageSet} safe={safe} safeModeScope={safeModeScope} onError={onError} />
      ) : inspected ? (
        <WorkspaceSources
          key={inspected.id}
          picked={picked}
          onPick={pick}
          card={inspected}
          registrations={status?.libraries ?? []}
          safe={safe}
          safeModeScope={safeModeScope}
          reloadKey={reloadKey}
          onClose={() => {
            if (selectionIsCurrent()) closeSources(clearCurrentSelection);
          }}
        />
      ) : owner && inspector.frozen && selectionLibrary && !(inspector.frozen.count === 1 && panelIds.length === 1) ? (
        <InspectorDetails>
          <header className="insp-many">
            <h2 className="insp-headline">{t("shared.title", { count: inspector.frozen.count })}</h2>
            <p className="k-description is-body">{t("shared.uncounted")}</p>
          </header>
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
        </InspectorDetails>
      ) : inspector.across ? (
        <InspectorAcross {...inspector.across} safe={safe} onKeep={inspector.keepShare} />
      ) : panelIds.length === 0 ? (
        <InspectorIdle {...idle} safe={safe} onError={onError} />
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
    </InspectorFrame>
  );
}

function ImageSetTags({
  libraryId,
  setKey,
  safe,
  safeModeScope,
  onError,
}: Pick<PanelProps, "safe" | "safeModeScope" | "onError"> & {
  libraryId: string;
  setKey: string;
}) {
  const { t } = useTranslation("inspector");
  const lang = useUiLang();
  const key = JSON.stringify([libraryId, setKey, lang, safe, safeModeScope]);
  const { value, error, loading } = useBackendMirror(imageSetTagsMirror, key);
  useMirrorErrorReport(error, onError);
  return (
    <InspectorDetails
      tags={{
        loading,
        items: (value ?? []).map((tag) => ({
          key: tag.id,
          label: (
            <>
              {tagName(tag)}
              <TagMarks tag={tag} />
            </>
          ),
        })),
        empty: value?.length === 0 ? t("selection.noCommonTags") : undefined,
      }}
    />
  );
}
