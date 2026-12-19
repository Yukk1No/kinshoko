import { Tags } from "kubai-icons-react/line";
import { useTranslation } from "react-i18next";
import { useUiLang } from "../i18n";
import { useBackendMirror, useMirrorErrorReport } from "../ipc/useBackendMirror";
import { imageSetTagsMirror } from "../state/library";
import { TagMarks, tagName } from "../search/SearchBox";
import { ArtistOrigin, useArtistReturnTarget } from "../subscriptions/artistJump";
import { useMemo, useRef, useState } from "react";
import type { SafeModeScope } from "../bindings/SafeModeScope";
import type { WorkspaceStatus } from "../bindings/WorkspaceStatus";
import { SelectionPanel } from "../library/SelectionPanel";
import { WorkspaceSources } from "../library/WorkspacePane";
import { InspectorFrame } from "../shell/InspectorFrame";
import { sameInspectorContent, type InspectorContent, type WorkspaceInspectorState } from "./useWorkspaceInspector";
import { TagPanel } from "../library/TagPanel";
import { tagFrozen, useFrozenOwner } from "./frozenConsumers";
import { InspectorEmpty } from "./InspectorEmpty";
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
};

export function WorkspaceInspector({
  hidden,
  viewKey,
  viewerId,
  folderJump,
  tagSearch,
  ...props
}: PanelProps & {
  hidden: boolean;
  viewKey: string;
  viewerId?: string;
  folderJump: FolderJump;
  tagSearch: TagSearch;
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
  return (
    <FolderJumpContext value={folderJump}>
      <TagSearchContext value={tagSearch}>
        <InspectorNoteDraftsContext value={noteContext}>
          <ArtistOrigin value={inspectorOpen ? origin : null}>
            <WorkspaceInspectorPanel
              {...props}
              picked={choice?.source}
              pick={(source) => {
                if (inspected) setChoice({ cardId: inspected.id, source });
              }}
            />
          </ArtistOrigin>
        </InspectorNoteDraftsContext>
      </TagSearchContext>
    </FolderJumpContext>
  );
}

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
}: PanelProps & { picked?: string; pick: (source: string) => void }) {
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
        <ImageSetTags
          {...inspector.imageSet}
          safe={safe}
          safeModeScope={safeModeScope}
          reloadKey={reloadKey}
          vocabularyKey={vocabularyKey}
          onError={onError}
        />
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
    </InspectorFrame>
  );
}

function ImageSetTags({
  libraryId,
  setKey,
  safe,
  safeModeScope,
  reloadKey,
  vocabularyKey,
  onError,
}: Pick<PanelProps, "safe" | "safeModeScope" | "reloadKey" | "vocabularyKey" | "onError"> & {
  libraryId: string;
  setKey: string;
}) {
  const { t } = useTranslation(["tags", "inspector"]);
  const lang = useUiLang();
  const key = JSON.stringify([libraryId, setKey, lang, safe, safeModeScope, reloadKey, vocabularyKey]);
  const { value, error, loading } = useBackendMirror(imageSetTagsMirror, key);
  useMirrorErrorReport(error, onError);
  return (
    <div className="selection">
      <section className="tag-panel insp-sec k-tags" aria-label={t("panel.label")} aria-busy={loading}>
        <h4>
          <Tags size={13} aria-hidden="true" trigger="none" strokeWidth={2} />
          {t("panel.title")}
        </h4>
        {value &&
          (value.length ? (
            <ul className="insp-chips">
              {value.map((tag) => (
                <li key={tag.id} className="insp-chip">
                  {tagName(tag)}
                  <TagMarks tag={tag} />
                </li>
              ))}
            </ul>
          ) : (
            <p className="insp-file-meta">{t("inspector:selection.noCommonTags")}</p>
          ))}
      </section>
    </div>
  );
}
