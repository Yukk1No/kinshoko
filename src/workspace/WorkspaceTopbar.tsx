import { PaneOpenContext } from "../shell/paneFit";
import { memo, useContext, useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { useTranslation } from "react-i18next";
import { formatNumber } from "../i18n/format";
import { PanelLeftOpen, PanelRight } from "kubai-icons-react/line";
import type { SortSpec } from "../bindings/SortSpec";
import type { WorkspaceScope } from "../bindings/WorkspaceScope";
import { ImportMenu, type ImportControl } from "../library/ImportMenu";
import { SearchBox } from "../search/SearchBox";
import { TagGroupPicker } from "../search/TagGroupPicker";
import { WinCtrls } from "../ui/WinCtrls";
import { Tip } from "../ui/Tip";
import { SortMenu } from "./SortMenu";
import { TagGroupsDialog } from "./TagGroupsDialog";
import { useSearchTree } from "./useSearchTree";
import { registerLibraryOpener } from "../backup/kinshokoFile";
import { ResultCountMenu, SmartFolderLead } from "./SmartFolderTopbar";
import type { SmartFolderTopbar } from "./useSmartFolders";

// 工作区顶栏与分组编辑对话框（#607）：顶栏只有一行，查找框、导入、详情栏开关、窗口控件。
// 张数只在有查找条件时出现，与标签分组一起放在查找框尾部（design/ui-system/main-window-material.md“顶栏”）。

type Search = ReturnType<typeof useSearchTree>;

type Props = {
  onPaneOpen: (open: boolean) => void;
  safe: boolean;
  vocabularyKey: number;
  search: Search["search"];
  searching: Search["searching"];
  treeSafe: Search["treeSafe"];
  tree: Search["tree"];
  changeSearch: Search["changeSearch"];
  showApproxSource: boolean;
  onError: (error: unknown) => void;
  resultCount: number | null;
  importControl: RefObject<ImportControl | null>;
  workspaceScope: WorkspaceScope;
  setWorkspaceScope: (scope: WorkspaceScope) => void;
  hidden: boolean;
  onOpenBrowse: () => void;
  inspectorOpen: boolean;
  toggleInspector?: () => void;
  /** 存为智能文件夹与条件条（挡板关着时没有）。 */
  smartFolders?: SmartFolderTopbar;
  sort?: SortSpec | null;
  onSortChange?: (next: SortSpec | null) => void;
};

export const WorkspaceTopbar = memo(function WorkspaceTopbar({
  onPaneOpen,
  safe,
  vocabularyKey,
  search,
  searching,
  treeSafe,
  tree,
  changeSearch,
  showApproxSource,
  onError,
  resultCount,
  importControl,
  workspaceScope,
  setWorkspaceScope,
  hidden,
  onOpenBrowse,
  inspectorOpen,
  toggleInspector,
  smartFolders,
  sort = null,
  onSortChange,
}: Props) {
  const paneOpen = useContext(PaneOpenContext);
  const { t } = useTranslation(["workspace", "viewer"]);
  const [editingGroups, setEditingGroups] = useState(false);
  // 从备份文件恢复时“打开”已有副本：回到图片页，看那个图库的全部图。
  useEffect(
    () =>
      registerLibraryOpener((libraryId) => {
        onOpenBrowse();
        setWorkspaceScope({ kind: "library", libraryId, scope: { kind: "all" } });
        changeSearch((prev) => ({ ...prev, conditions: [] }));
      }),
    [onOpenBrowse, setWorkspaceScope, changeSearch],
  );
  const searchExtras = useMemo(
    () => (
      <>
        {search.conditions.length > 0 && (
          <ResultCountMenu save={smartFolders?.save ?? null}>
            <span
              className="result-count tabular k-label"
              role="status"
              aria-label={t("results")}
              // 查找框很窄时只画数字（search-bar.css），带单位的全文仍给读屏。
              data-short={resultCount === null ? "…" : formatNumber(resultCount)}
            >
              <span>{resultCount === null ? "…" : t("resultCount", { count: resultCount })}</span>
            </span>
          </ResultCountMenu>
        )}
        <TagGroupPicker
          workspace
          libraryId="workspace"
          safe={safe}
          generation={vocabularyKey}
          input={search}
          onChange={changeSearch}
          onError={onError}
          onEdit={() => setEditingGroups(true)}
        />
      </>
    ),
    [search, resultCount, safe, vocabularyKey, changeSearch, onError, t, smartFolders?.save],
  );
  // 打开智能文件夹时查找框前的条件条：只在看的那个、它的条件或安全模式视角换了时重画（查找框按它量宽度）。
  const current = smartFolders?.current ?? null;
  const editCurrent = useRef(current?.edit);
  editCurrent.current = current?.edit;
  // biome-ignore lint/correctness/useExhaustiveDependencies: current 每次都是新对象，条件条自行订阅同库目录与范围名称
  const lead = useMemo(
    () =>
      current && (
        <SmartFolderLead
          folder={current.folder}
          libraryId={current.libraryId}
          safe={current.safe}
          onEdit={() => editCurrent.current?.()}
        />
      ),
    [current?.folder, current?.libraryId, current?.safe, current?.folder.scopeBase],
  );
  return (
    <>
      <header className="topbar" data-tauri-drag-region>
        {!paneOpen && (
          <Tip label={t("expandPane")} keys="Ctrl+B">
            <button
              type="button"
              className="k-icon-btn"
              onClick={() => onPaneOpen(true)}
              aria-label={t("expandPane")}
              data-kubai-trigger
            >
              <PanelLeftOpen size={16} aria-hidden="true" trigger="parent" strokeWidth={1.75} />
            </button>
          </Tip>
        )}
        <SearchBox
          workspace
          libraryId="workspace"
          safe={safe}
          generation={vocabularyKey}
          input={search}
          tree={searching && treeSafe === safe ? tree : null}
          showSource={showApproxSource}
          onError={onError}
          onChange={changeSearch}
          extras={searchExtras}
          lead={lead}
          hotkey={!hidden}
        />
        <div className="topbar-tools" data-tauri-drag-region>
          {onSortChange && <SortMenu sort={sort} onChange={onSortChange} scope={workspaceScope} />}
          <ImportMenu
            control={importControl}
            scope={workspaceScope}
            enabled={!hidden}
            onOpenTrash={(owner) => {
              onOpenBrowse();
              setWorkspaceScope({ kind: "library", libraryId: owner, scope: { kind: "trash" } });
              // 来源面板保持现状（与换左栏范围不同）。
              changeSearch({ conditions: [], exact: false });
            }}
            onShowDestination={(destination) => {
              onOpenBrowse();
              setWorkspaceScope({
                kind: "library",
                libraryId: destination.libraryId,
                // 没选文件夹时打开整个图库：Eagle 导入与合并的重复项会保留原有文件夹，“未归类”可能一张也看不到。
                scope:
                  destination.folderId === null ? { kind: "all" } : { kind: "folderTree", id: destination.folderId },
              });
              changeSearch((prev) => ({ ...prev, conditions: [] }));
            }}
          />
          {!inspectorOpen && (
            <>
              {toggleInspector && (
                <Tip label={t("viewer:tools.showInspector")}>
                  <button
                    type="button"
                    className="k-icon-btn"
                    aria-label={t("viewer:tools.showInspector")}
                    onClick={toggleInspector}
                    data-kubai-trigger
                  >
                    <PanelRight size={16} aria-hidden="true" trigger="parent" strokeWidth={1.75} />
                  </button>
                </Tip>
              )}
              <WinCtrls />
            </>
          )}
        </div>
      </header>
      <TagGroupsDialog
        open={editingGroups}
        onOpenChange={setEditingGroups}
        safe={safe}
        generation={vocabularyKey}
        onBrowse={(globalIds) => {
          changeSearch((prev) => ({
            ...prev,
            conditions: [{ any: globalIds.map((id) => ({ kind: "tag", id, dismissed: [] })), negate: false }],
          }));
          setEditingGroups(false);
        }}
        onError={onError}
      />
    </>
  );
});
