import { PaneOpenContext } from "../shell/paneFit";
import {
  createRef,
  memo,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from "react";
import { useTranslation } from "react-i18next";
import { formatNumber } from "../i18n/format";
import { Palette, PanelLeftOpen, PanelRight, Search as SearchIcon, XSmall } from "kubai-icons-react/line";
import { ColorBadge, ColorChips } from "../colors/ColorChips";
import { type ColorSearch, NO_COLORS } from "../colors/colorSearch";
import type { WorkspaceScope } from "../bindings/WorkspaceScope";
import { ImportMenu, type ImportControl } from "../library/ImportMenu";
import { SearchBox, type SearchLeadSlot } from "../search/SearchBox";
import { TagGroupPicker } from "../search/TagGroupPicker";
import { WindowTopbar } from "../shell/WindowTopbar";
import { Tip } from "../ui/Tip";
import { TagGroupsDialog } from "./TagGroupsDialog";
import { useSearchTree } from "./useSearchTree";
import { registerLibraryOpener } from "../backup/kinshokoFile";
import { FolderLead, SmartFolderLead } from "./SearchLead";
import { ResultCountMenu } from "./SmartFolderTopbar";
import { useFoldedSearch } from "./useFoldedSearch";
import type { SmartFolderTopbar } from "./useSmartFolders";

// 工作区顶栏与分组编辑对话框（#607）：顶栏只有一行，查找框、导入、详情栏开关、窗口控件。查找框最前面写着现在在哪个文件夹里；
// 主区很窄时查找框收成一颗钮，那一段留在它左边。
// 张数只在有查找条件时出现，与标签分组一起放在查找框尾部（design/ui-system/main-window-material.md“顶栏”）。

type Search = ReturnType<typeof useSearchTree>;

type Props = {
  onPaneOpen: (open: boolean) => void;
  safe: boolean;
  vocabularyKey: number;
  search: Search["search"];
  tree: Search["tree"] | null;
  retrySearch: Search["retrySearch"];
  changeSearch: Search["changeSearch"];
  showApproxSource: boolean;
  onError: (error: unknown) => void;
  resultCount: number | null;
  importControl: RefObject<ImportControl | null>;
  workspaceScope: WorkspaceScope;
  setWorkspaceScope: (scope: WorkspaceScope) => void;
  hidden: boolean;
  searchHotkey: boolean;
  onOpenBrowse: () => void;
  inspectorOpen: boolean;
  toggleInspector?: () => void;
  /** 存为智能文件夹与纸签（挡板关着时没有）。 */
  smartFolders?: SmartFolderTopbar;
  /** 正在找的颜色，与选色区开没开着。 */
  colors: ColorSearch;
  changeColors: (next: ColorSearch) => void;
  colorsOpen: boolean;
  onColorsOpen: (open: boolean) => void;
  /** 查找框收成钮时，颜色写到顶栏下面那一行。 */
  onFolded: (folded: boolean) => void;
};

/** 查找框收成钮时，前面那一段的宽度与条件无关，定下来不用再告诉谁。 */
const settled = () => {};

export const WorkspaceTopbar = memo(function WorkspaceTopbar({
  onPaneOpen,
  safe,
  vocabularyKey,
  search,
  retrySearch,
  tree,
  changeSearch,
  showApproxSource,
  onError,
  resultCount,
  importControl,
  workspaceScope,
  setWorkspaceScope,
  hidden,
  searchHotkey,
  onOpenBrowse,
  inspectorOpen,
  toggleInspector,
  smartFolders,
  colors,
  changeColors,
  colorsOpen,
  onColorsOpen,
  onFolded,
}: Props) {
  const paneOpen = useContext(PaneOpenContext);
  const { t } = useTranslation(["workspace", "viewer", "search", "wall", "colors"]);
  const [editingGroups, setEditingGroups] = useState(false);
  /** 换一处看：查找条件与颜色一起放下。 */
  const latestColors = useRef({ colors, changeColors });
  latestColors.current = { colors, changeColors };
  const clearColors = useCallback(() => {
    const { colors, changeColors } = latestColors.current;
    if (colors.list.length) changeColors({ ...NO_COLORS, tolerance: colors.tolerance });
  }, []);
  // 从备份文件恢复时“打开”已有副本：回到图片页，看那个图库的全部图。
  useEffect(
    () =>
      registerLibraryOpener((libraryId) => {
        onOpenBrowse();
        setWorkspaceScope({ kind: "library", libraryId, scope: { kind: "all" } });
        changeSearch((prev) => ({ ...prev, conditions: [] }));
        clearColors();
      }),
    [onOpenBrowse, setWorkspaceScope, changeSearch, clearColors],
  );
  const bar = useRef<HTMLElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const { folded, finding, button, leadRoom, find, onKeyDown } = useFoldedSearch(bar, field);
  useLayoutEffect(() => onFolded(folded), [folded, onFolded]);
  const typed = search.conditions.length;
  const painted = colors.list.length > 0;
  const colorSlot = useMemo(() => {
    if (!colors.list.length) return null;
    const props = {
      search: colors,
      open: colorsOpen,
      onChange: changeColors,
      onOpen: (open: boolean, cur?: number) => {
        if (cur !== undefined) changeColors({ ...colors, cur });
        onColorsOpen(open);
      },
    };
    return { full: colorsOpen ? null : <ColorChips {...props} />, brief: <ColorBadge {...props} /> };
  }, [colors, colorsOpen, changeColors, onColorsOpen]);
  const searchExtras = useMemo(
    () => (
      <>
        {(typed > 0 || painted) && (
          <Tip label={t("empty.clearConditions")}>
            <button
              type="button"
              className="k-icon-btn search-clear"
              aria-label={t("empty.clearConditions")}
              // 只清这次的查找，文件夹存着的条件不动；按钮随之消失，焦点交回输入框。
              onClick={() => {
                if (typed) changeSearch((prev) => ({ ...prev, conditions: [] }));
                clearColors();
                field.current?.focus();
              }}
              data-kubai-trigger
            >
              <XSmall size={14} aria-hidden="true" trigger="parent" strokeWidth={1.75} />
            </button>
          </Tip>
        )}
        {retrySearch ? (
          <button type="button" className="k-btn is-quiet" onClick={retrySearch}>
            {t("wall:retry")}
          </button>
        ) : (
          (typed > 0 || painted) && (
            // 颜色只是临时找一找，不存进智能文件夹；带着颜色时不给“存为”，免得存下的和看见的不一样。
            <ResultCountMenu save={painted ? null : (smartFolders?.save ?? null)}>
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
          )
        )}
        <Tip label={t("colors:title")}>
          <button
            type="button"
            className="k-groups-btn color-btn"
            aria-label={t("colors:title")}
            aria-expanded={colorsOpen}
            onClick={() => onColorsOpen(!colorsOpen)}
            data-kubai-trigger
          >
            <Palette size={16} strokeWidth={1.75} trigger="parent" aria-hidden="true" />
          </button>
        </Tip>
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
    [
      search,
      typed,
      painted,
      resultCount,
      retrySearch,
      safe,
      vocabularyKey,
      changeSearch,
      clearColors,
      colorsOpen,
      onColorsOpen,
      onError,
      t,
      smartFolders?.save,
    ],
  );
  // 查找框最前面那一段：只在看的文件夹、它的条件或安全模式视角换了时重画（查找框按它量宽度）。
  const current = smartFolders?.current ?? null;
  // 仅同一图库的同一张纸签在顶栏内换位时沿用焦点与条件卡。
  const leadMemory = useMemo(
    () => ({
      key: JSON.stringify([current?.libraryId, current?.folder.id]),
      ref: createRef<{ focused: boolean; open: boolean }>(),
    }),
    [current?.libraryId, current?.folder.id],
  );
  const latest = useRef(current);
  latest.current = current;
  // biome-ignore lint/correctness/useExhaustiveDependencies: current 每次都是新对象，纸签自行订阅同库目录与范围名称
  const lead = useMemo(() => {
    if (!current) return (slot: SearchLeadSlot) => <FolderLead scope={workspaceScope} safe={safe} {...slot} />;
    const { folder, libraryId } = current;
    const stable = {
      folder,
      libraryId,
      safe: current.safe,
      edit: () => latest.current?.edit(),
      widen: () => latest.current?.widen(),
    };
    return (slot: SearchLeadSlot) => (
      <SmartFolderLead key={leadMemory.key} memory={leadMemory.ref} current={stable} {...slot} />
    );
  }, [current?.folder, current?.libraryId, current?.safe, workspaceScope, safe, leadMemory]);
  const room = leadRoom(typed);
  const tools = (
    <>
      <ImportMenu
        control={importControl}
        scope={workspaceScope}
        enabled={!hidden}
        filtered={typed > 0 || painted}
        onOpenTrash={(owner) => {
          onOpenBrowse();
          setWorkspaceScope({ kind: "library", libraryId: owner, scope: { kind: "trash" } });
          // 来源面板保持现状（与换左栏范围不同）。
          changeSearch({ conditions: [], exact: false });
          clearColors();
        }}
        onShowDestination={(destination) => {
          onOpenBrowse();
          setWorkspaceScope({
            kind: "library",
            libraryId: destination.libraryId,
            // 没选文件夹时打开整个图库：Eagle 导入与合并的重复项会保留原有文件夹，“未归类”可能一张也看不到。
            scope: destination.folderId === null ? { kind: "all" } : { kind: "folderTree", id: destination.folderId },
          });
          changeSearch((prev) => ({ ...prev, conditions: [] }));
          clearColors();
        }}
      />
      {!inspectorOpen && toggleInspector && (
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
    </>
  );
  return (
    <>
      <WindowTopbar
        ref={bar}
        controls={!inspectorOpen}
        tools={tools}
        data-folded={folded || undefined}
        data-finding={finding || undefined}
        onKeyDown={onKeyDown}
      >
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
        {folded && lead({ room, onFit: settled })}
        {folded && (
          <Tip label={t("search:label")} keys="Ctrl+F">
            <button
              ref={button}
              type="button"
              className="search-find"
              aria-label={typed ? t("findWith", { count: typed }) : t("search:label")}
              aria-expanded={finding}
              onClick={find}
              data-kubai-trigger
            >
              <SearchIcon size={16} aria-hidden="true" trigger="parent" strokeWidth={1.75} />
              {typed > 0 && <span className="search-find-count tabular">{formatNumber(typed)}</span>}
            </button>
          </Tip>
        )}
        {folded && (
          <Tip label={t("colors:title")}>
            <button
              type="button"
              className="search-find is-color"
              aria-label={t("colors:title")}
              aria-expanded={colorsOpen}
              onClick={() => onColorsOpen(!colorsOpen)}
              data-kubai-trigger
            >
              <Palette size={16} strokeWidth={1.75} trigger="parent" aria-hidden="true" />
            </button>
          </Tip>
        )}
        <SearchBox
          workspace
          libraryId="workspace"
          safe={safe}
          generation={vocabularyKey}
          input={search}
          tree={tree}
          showSource={showApproxSource}
          onError={onError}
          onChange={changeSearch}
          extras={searchExtras}
          lead={folded ? undefined : lead}
          colors={colorSlot}
          // 已经有条件时不再写提示，条件后面留白。
          placeholder={typed || painted ? "" : undefined}
          inputRef={field}
          hotkey={searchHotkey}
          onHotkey={find}
        />
      </WindowTopbar>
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
