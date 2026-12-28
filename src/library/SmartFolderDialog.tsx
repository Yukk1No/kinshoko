import { browseScope, scopeKey, scopeTargets, whole } from "./smartFolderScope";
import { safeModeMirror, SAFE_MODE_KEY } from "../state/settings";
import { smartFolderCountsKey, smartFolderCountsMirror } from "../state/smartFolders";
import type { SmartFolderScope } from "../bindings/SmartFolderScope";
// 新建与编辑智能文件夹共用的对话框（docs/design/smart-folders.md 第 5 节，Q113）：名称、位置、条件和里面的图都在一屏，
// 一次确认才写入；取消、Esc 什么都不改。写入与之后去哪里由 useSmartFolders 决定。
import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { ChevronDown, Folder, FolderSearch, Library } from "kubai-icons-react/line";
import type { FolderNode } from "../bindings/FolderNode";
import type { SearchInput } from "../bindings/SearchInput";
import type { SmartFolder } from "../bindings/SmartFolder";
import type { SmartFolderEdit } from "../bindings/SmartFolderEdit";
import { useUiLang } from "../i18n";
import { errorText } from "../ipc";
import { useBackendMirror } from "../ipc/useBackendMirror";
import { SearchBox } from "../search/SearchBox";
import { searchTreeKey, searchTreeMirror } from "../state/search";
import { smartFoldersMirror } from "../state/smartFolders";
import { isComposingKey } from "../ui/composing";
import { DialogShell } from "../ui/DialogShell";
import { PickerPopover, type PickerItem } from "../ui/PickerPopover";
import { SegmentedControl } from "../ui/SegmentedControl";
import { WarnIcon } from "../ui/WarnIcon";
import type { MixedNode } from "./folderMove";
import { MaintenanceError } from "./MaintenanceError";
import { mixFolders } from "./smartFolderTree";
import { conditionName, SmartFolderOutcome, useHeld } from "./SmartFolderOutcome";
import { useWorkspaceDirectories } from "./workspaceDirectoriesMirror";

/** 放在哪里：哪个智能文件夹下面，或哪个普通文件夹里；都空是图库顶层，两样不同时给。 */
export type SmartFolderLocation = { parent: string | null; folderId: string | null };

/** 打开对话框时的内容；`folder` 是要编辑的那个，新建时为 null。 */
export type SmartFolderRequest = {
  libraryId: string;
  folder: SmartFolder | null;
  scope: SmartFolderScope;
  location: SmartFolderLocation;
  query: SearchInput;
};

const TOP = "/";
const NO_FOLDERS: FolderNode[] = [];
const NO_SMART: SmartFolder[] = [];

/** 一棵混排的树按侧栏顺序摊平，带层级；`skip` 那一支不列（位置不能移进自己或下级）。 */
function flatten(forest: MixedNode[], skip: string | null) {
  const found: { node: MixedNode; depth: number; path: string }[] = [];
  const walk = (nodes: MixedNode[], depth: number, prefix: string) => {
    for (const node of nodes) {
      if (node.id === skip) continue;
      const path = prefix + node.name;
      found.push({ node, depth, path });
      walk(node.children, depth + 1, path + " / ");
    }
  };
  walk(forest, 0, "");
  return found;
}

const glyph = (smart: boolean, size = 16) =>
  smart ? (
    <FolderSearch size={size} trigger="none" strokeWidth={1.75} aria-hidden="true" />
  ) : (
    <Folder size={size} trigger="none" strokeWidth={1.75} aria-hidden="true" />
  );
const libraryGlyph = <Library size={16} trigger="none" strokeWidth={1.75} aria-hidden="true" />;
const chevron = <ChevronDown className="k-chevron" size={12} trigger="none" strokeWidth={2} aria-hidden="true" />;

export function SmartFolderDialog({
  request: { libraryId, folder, location: from, scope: initial, query },
  open,
  safe,
  generation,
  showSource,
  onCancel,
  onSubmit,
  onError,
}: {
  request: SmartFolderRequest;
  open: boolean;
  safe: boolean;
  /** 词表代次：查找框的候选随它重新取得。 */
  generation: number;
  showSource: boolean;
  onCancel: () => void;
  /** 写入；失败时抛出，对话框留着，填的东西都在。 */
  onSubmit: (edit: SmartFolderEdit) => Promise<void>;
  onError: (error: unknown) => void;
}) {
  const { t } = useTranslation("library", { keyPrefix: "smartFolders.dialog" });
  const lang = useUiLang();
  const [input, setInput] = useState(query);
  const [location, setLocation] = useState(from);
  /** 画师写的名称；null 时用自动起的（新建时按条件起，编辑时是原来的名称）。 */
  const [typed, setTyped] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const nameField = useRef<HTMLInputElement>(null);
  const conditionField = useRef<HTMLInputElement>(null);

  const [scope, setScope] = useState(initial);
  const lens = useBackendMirror(safeModeMirror, SAFE_MODE_KEY).value?.generation;
  const dirs = useWorkspaceDirectories(safe, open && lens !== undefined, [lens]);
  const directories = dirs.error ? null : dirs.value;
  const smartFolders = useBackendMirror(smartFoldersMirror, libraryId, open).value;
  const library = directories?.providers.find((p) => p.registration.library.id === libraryId);
  const { forest, byId } = useMemo(
    () => mixFolders(library?.sidebar?.folders ?? NO_FOLDERS, smartFolders ?? NO_SMART),
    [library, smartFolders],
  );
  const libraryName = library?.registration.library.name ?? "…";
  const at = location.parent ?? location.folderId ?? TOP;
  const targets = useMemo(() => scopeTargets(forest), [forest]);
  const selected = targets.get(scopeKey(scope));
  const disabled = (value: SmartFolderScope) =>
    value.kind === "smartFolder" && (value.id === folder?.id || byId.get(value.id)?.scopeBase.kind === "unavailable");
  const brokenTarget = (value: SmartFolderScope) =>
    value.kind !== "library" &&
    (disabled(value) || (!targets.has(scopeKey(value)) && !!library?.sidebar && !!smartFolders));
  const unavailable =
    brokenTarget(scope) ||
    (scopeKey(scope) === scopeKey(initial) && folder?.scopeBase.kind === "unavailable" && !selected);
  const suggested =
    scope.kind !== "library"
      ? scope
      : initial.kind !== "library"
        ? initial
        : location.parent
          ? { kind: "smartFolder" as const, id: location.parent }
          : location.folderId && (library?.descendants[location.folderId] ?? 0) > 0
            ? { kind: "folder" as const, id: location.folderId }
            : null;
  /** 收图范围用哪种控件：有一个能并排的具体范围时是两格分段，没有时是一枚下拉胶囊，原范围坏了时是提醒胶囊。 */
  const segment = suggested && !brokenTarget(suggested) ? suggested : null;
  const [picking, setPicking] = useState<"scope" | "place" | null>(null);
  const scopeAnchor = useRef<HTMLButtonElement>(null);
  const placeAnchor = useRef<HTMLButtonElement>(null);
  const counts = useBackendMirror(
    smartFolderCountsMirror,
    smartFolderCountsKey(libraryId, safe, lens ?? 0, lang),
    open && lens !== undefined && (segment?.kind === "smartFolder" || picking === "scope"),
  );
  const countOf = (value: SmartFolderScope) =>
    lens === undefined
      ? null
      : value.kind === "library"
        ? (library?.sidebar?.all ?? null)
        : value.kind === "folder"
          ? (library?.descendants[value.id] ?? null)
          : counts.error
            ? null
            : (counts.value?.find((row) => row.id === value.id)?.count ?? null);
  const pick = (next: SmartFolderScope) => {
    setScope(next);
    setError(null);
  };
  const branches = useMemo(() => flatten(forest, null), [forest]);
  const scopeItems: PickerItem[] = [
    { id: scopeKey(whole), label: t("whole"), icon: libraryGlyph, count: countOf(whole), divider: true },
    ...branches.map(({ node, depth, path }) => {
      const value: SmartFolderScope = { kind: node.smart ? "smartFolder" : "folder", id: node.id };
      return {
        id: scopeKey(value),
        label: node.name,
        depth,
        path,
        icon: glyph(node.smart),
        count: countOf(value),
        disabled: disabled(value),
        reason: disabled(value) ? t("unavailable") : undefined,
      };
    }),
  ];
  const places = useMemo(() => flatten(forest, folder?.id ?? null), [forest, folder?.id]);
  const placeItems: PickerItem[] = [
    { id: TOP, label: libraryName, icon: libraryGlyph, divider: places.length > 0 },
    ...places.map(({ node, depth, path }) => ({ id: node.id, label: node.name, depth, path, icon: glyph(node.smart) })),
  ];
  const placeHere = places.find(({ node }) => node.id === at)?.node;
  /** 下面的常用标签与自动收图那一句按范围说。 */
  const range = { kind: scope.kind, name: selected?.name ?? "…" } as const;

  const searching = input.conditions.length > 0;
  const tree = useBackendMirror(searchTreeMirror, searchTreeKey(input, lang, safe, [], libraryId), open && searching);
  const shownTree = useHeld(tree.value, searching, JSON.stringify([libraryId, safe, lens, lang]));

  // 只取要的条件的名称；都是“不要…”，或只有文件夹、日期这类项时起不出名称。
  const fromConditions =
    tree.value === null || tree.error !== null
      ? ""
      : input.conditions
          .flatMap((c, i) => (c.negate ? [] : (conditionName(c, tree.value?.conditions[i]) ?? [])))
          .join(" ") || t("unnamed");
  const automatic = folder ? folder.name : searching ? fromConditions : "";
  const shownAutomatic =
    useHeld(automatic || null, searching || folder !== null, JSON.stringify([libraryId, safe, lens, lang])) ?? "";
  const name = typed ?? shownAutomatic;
  // 过渡时显示的旧名称不属于当前条件，只有手写名可以跳过解析。
  const finalName = typed?.trim() || automatic;
  const ready =
    (!unavailable || (folder?.scopeBase.kind === "unavailable" && scopeKey(scope) === scopeKey(initial))) &&
    (searching || folder?.query.conditions.length === 0) &&
    finalName !== "" &&
    !busy;

  // 自动起的名称晚一步才到：焦点已在名称框里时照样整段选中，直接打字就换掉它。
  // biome-ignore lint/correctness/useExhaustiveDependencies(shownAutomatic): 自动名称换了才重新选中
  useEffect(() => {
    if (typed === null && document.activeElement === nameField.current) nameField.current?.select();
  }, [shownAutomatic, typed]);

  const change = (next: SearchInput) => {
    setInput(next);
    setError(null);
  };
  const addTag = (id: string) => {
    change({
      ...input,
      conditions: [...input.conditions, { any: [{ kind: "tag", id, dismissed: [] }], negate: false }],
    });
    conditionField.current?.focus();
  };

  const submit = async () => {
    if (!ready) return;
    setBusy(true);
    setError(null);
    try {
      await onSubmit({
        scope,
        name: finalName,
        parent: location.parent,
        containingFolderId: location.folderId,
        query: input,
      });
    } catch (e) {
      setError(t(folder ? "saveFailed" : "createFailed", { error: errorText(e) }));
      setBusy(false);
    }
  };

  const conditionsChanged = JSON.stringify(input) !== JSON.stringify(query);
  const scopeChanged = scopeKey(scope) !== scopeKey(initial);
  const naming = !folder && query.conditions.length > 0;
  const segmentOption = (value: SmartFolderScope) => {
    const count = countOf(value);
    if (value.kind === "library")
      return { value: scopeKey(value), label: t("whole"), count: count ?? "…", ariaLabel: t("whole") };
    const target = targets.get(scopeKey(value));
    return {
      value: scopeKey(value),
      label: target?.name ?? "…",
      icon: glyph(value.kind === "smartFolder", 14),
      count: count ?? "…",
      title: target && [target.path, t(value.kind === "folder" ? "children" : "smartHint")].join(" "),
      ariaLabel: t("only", { name: target?.name ?? "…" }),
    };
  };
  const openPicker = (which: "scope" | "place") => setPicking((now) => (now === which ? null : which));
  const pickerProps = (which: "scope" | "place") => ({
    ref: which === "scope" ? scopeAnchor : placeAnchor,
    type: "button" as const,
    "aria-haspopup": "listbox" as const,
    "aria-expanded": picking === which,
    onClick: () => openPicker(which),
  });
  // 选好或收起后焦点回到触发器；选了范围后触发器可能换成另一个按钮，所以等这一轮画完再交回去。
  const [refocus, setRefocus] = useState<"scope" | "place" | null>(null);
  useEffect(() => {
    if (!refocus) return;
    (refocus === "scope" ? scopeAnchor : placeAnchor).current?.focus();
    setRefocus(null);
  }, [refocus]);
  const closePicker = (restore: boolean) => {
    if (restore) setRefocus(picking);
    setPicking(null);
  };
  const wholeCount = countOf(whole);
  return (
    <DialogShell
      open={open}
      onOpenChange={(next) => {
        if (!next) onCancel();
      }}
      purpose="form"
      title={folder ? t("editTitle") : naming ? t("saveAsTitle") : t("newTitle")}
      className="smart-folder-dialog"
      busy={busy}
      // 常见的几种内容一样高；没有标签、出错、正在加标签时才变，变的时候过渡。
      autoHeight
      // 条件已经有了（存为智能文件夹）就先起名，其他时候先写条件。
      initialFocus={naming ? nameField : conditionField}
      footer={
        <>
          {/* 放在：只选侧栏位置，和收图范围分开，落在底栏左端。 */}
          <span className="smart-folder-place">
            <span className="k-section-label smart-folder-place-label" aria-hidden="true">
              {t("place")}
            </span>
            <button {...pickerProps("place")} className="smart-folder-trigger is-quiet" aria-label={t("place")}>
              {placeHere ? glyph(placeHere.smart) : libraryGlyph}
              <span className="k-name">{placeHere?.name ?? libraryName}</span>
              {chevron}
            </button>
          </span>
          <span className="k-grow" />
          <button type="button" className="k-btn is-quiet" disabled={busy} onClick={onCancel}>
            <span className="k-label">{t("cancel")}</span>
          </button>
          <button type="button" className="k-btn is-primary" disabled={!ready} onClick={() => void submit()}>
            <span className="k-label">{folder || naming ? t("save") : t("create")}</span>
          </button>
        </>
      }
    >
      <input
        ref={nameField}
        className="k-input smart-folder-name"
        aria-label={t("name")}
        placeholder={t("namePlaceholder")}
        value={name}
        onFocus={(e) => typed === null && e.currentTarget.select()}
        onChange={(e) => setTyped(e.target.value)}
        onBlur={() => name.trim() === "" && setTyped(null)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !isComposingKey(e)) void submit();
        }}
      />
      {/* 自动收集工作台：收图范围、条件和里面的图在同一块浅暖沙底上。 */}
      <div className="smart-folder-bench">
        <div className="smart-folder-scope" role="group" aria-label={t("scope")}>
          <span className="k-section-label" aria-hidden="true">
            {t("scope")}
          </span>
          {unavailable ? (
            <>
              <button {...pickerProps("scope")} className="smart-folder-trigger is-pill is-warn">
                <WarnIcon size={14} />
                <span className="k-name">{selected ? t("unavailable") : t("gone")}</span>
                <span className="smart-folder-trigger-act">{t("reselect")}</span>
                {chevron}
              </button>
              <button type="button" className="k-btn is-quiet is-sm" onClick={() => pick(whole)}>
                <span className="k-label">{t("useWhole")}</span>
              </button>
            </>
          ) : segment ? (
            <>
              <SegmentedControl
                label={t("scope")}
                value={scopeKey(scope)}
                options={[segmentOption(whole), segmentOption(segment)]}
                onChange={(key) => pick(key === scopeKey(whole) ? whole : segment)}
              />
              <button {...pickerProps("scope")} className="smart-folder-trigger is-other">
                <span className="k-label">{t("other")}</span>
                {chevron}
              </button>
            </>
          ) : (
            <button {...pickerProps("scope")} className="smart-folder-trigger is-pill">
              <span className="k-name">{t("whole")}</span>
              <span className="smart-folder-trigger-count">
                {wholeCount === null ? "…" : t("images", { count: wholeCount })}
              </span>
              {chevron}
            </button>
          )}
        </div>
        <SearchBox
          form
          workspace
          libraryId="workspace"
          safe={safe}
          generation={generation}
          input={input}
          tree={shownTree}
          showSource={showSource}
          label={t("conditions")}
          placeholder={searching ? t("nextCondition") : t("firstCondition")}
          inputRef={conditionField}
          onChange={change}
          onError={onError}
        />
        {error && <MaintenanceError message={error} />}
        {unavailable ? (
          <p className="smart-folder-hint" role="status">
            {t("goneHint")}
          </p>
        ) : (
          lens !== undefined && (
            <SmartFolderOutcome
              key={JSON.stringify([libraryId, scopeKey(scope), safe, lens, lang])}
              generation={lens}
              libraryId={libraryId}
              scope={browseScope(libraryId, scope)}
              range={range}
              whole={scope.kind === "library" ? null : { scope: browseScope(libraryId, whole), use: () => pick(whole) }}
              input={input}
              tree={tree}
              // 条件和范围都没动时预览就是它现在的内容，前后张数不会差出一截。
              saved={folder && { id: folder.id, unchanged: !conditionsChanged && !scopeChanged }}
              safe={safe}
              open={open}
              onTag={addTag}
              onError={onError}
              onRemove={(i) => {
                change({ ...input, conditions: input.conditions.filter((_, j) => j !== i) });
                conditionField.current?.focus();
              }}
            />
          )
        )}
      </div>
      <PickerPopover
        open={picking === "scope"}
        anchor={scopeAnchor.current}
        label={t("scope")}
        searchLabel={t("findFolder")}
        empty={t("folderNotFound")}
        items={scopeItems}
        value={unavailable ? null : scopeKey(scope)}
        note={t("scopeNote")}
        onClose={closePicker}
        onChoose={(key) => {
          const next = key === scopeKey(whole) ? whole : targets.get(key)?.scope;
          closePicker(true);
          if (next) pick(next);
        }}
      />
      <PickerPopover
        open={picking === "place"}
        anchor={placeAnchor.current}
        side="top"
        label={t("place")}
        searchLabel={t("findFolder")}
        empty={t("folderNotFound")}
        items={placeItems}
        value={at}
        onClose={closePicker}
        onChoose={(next) => {
          closePicker(true);
          setLocation({
            parent: byId.has(next) ? next : null,
            folderId: next === TOP || byId.has(next) ? null : next,
          });
        }}
      />
    </DialogShell>
  );
}
