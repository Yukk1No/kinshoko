import { browseScope, scopeKey, scopeTargets, whole } from "./smartFolderScope";
import { safeModeMirror, SAFE_MODE_KEY } from "../state/settings";
import { smartFolderCountsKey, smartFolderCountsMirror } from "../state/smartFolders";
import type { SmartFolderScope } from "../bindings/SmartFolderScope";
// 新建与编辑智能文件夹共用的对话框（docs/design/smart-folders.md 第 5 节，Q113）：名称、位置、条件和里面的图都在一屏，
// 一次确认才写入；取消、Esc 什么都不改。写入与之后去哪里由 useSmartFolders 决定。
import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { useTranslation } from "react-i18next";
import { Folder, FolderSearch, Library } from "kubai-icons-react/line";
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
import { Select, type SelectOption } from "../ui/Select";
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

/** 位置列表：图库顶层在最前，下面照侧栏的顺序；`skip` 那一支不列（不能移进自己或下级）。 */
function locations(forest: MixedNode[], skip: string | null) {
  const found: { id: string; name: string; smart: boolean; depth: number }[] = [];
  const walk = (nodes: MixedNode[], depth: number) => {
    for (const { id, name, smart, children } of nodes) {
      if (id === skip) continue;
      found.push({ id, name, smart, depth });
      walk(children, depth + 1);
    }
  };
  walk(forest, 1);
  return found;
}

function LocationName({ name, depth, icon: Icon }: { name: string; depth: number; icon: typeof Folder }) {
  return (
    <span className="smart-folder-location" style={{ "--depth": depth } as CSSProperties}>
      <Icon size={14} trigger="none" strokeWidth={1.75} aria-hidden="true" />
      {name}
    </span>
  );
}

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
  const places = locations(forest, folder?.id ?? null);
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
  const counts = useBackendMirror(
    smartFolderCountsMirror,
    smartFolderCountsKey(libraryId, safe, lens ?? 0, lang),
    open && lens !== undefined && suggested?.kind === "smartFolder",
  );
  const cards = suggested ? [whole, suggested] : [whole];
  const pick = (next: SmartFolderScope) => {
    setScope(next);
    setError(null);
  };
  const scopeOptions: SelectOption[] = [
    { value: "", label: t("changeScope"), disabled: true },
    { value: "library", label: t("whole") },
    ...Array.from(targets, ([value, target]) => ({
      value,
      label: (
        <LocationName depth={0} name={target.path} icon={target.scope.kind === "folder" ? Folder : FolderSearch} />
      ),
      disabled: disabled(target.scope),
    })),
  ];
  const rangeName =
    scope.kind === "library"
      ? t("whole")
      : t(scope.kind === "folder" ? "within" : "among", { name: selected?.name ?? "…" });
  const options: SelectOption[] = [
    { value: TOP, label: <LocationName name={libraryName} depth={0} icon={Library} /> },
    ...places.map((p) => ({
      value: p.id,
      label: <LocationName name={p.name} depth={p.depth} icon={p.smart ? FolderSearch : Folder} />,
    })),
  ];

  const searching = input.conditions.length > 0;
  const tree = useBackendMirror(searchTreeMirror, searchTreeKey(input, lang, safe, [], libraryId), open && searching);
  const shownTree = useHeld(tree.value, searching, JSON.stringify([libraryId, safe, lens, lang]));

  // 只取要的条件的名称；都是“不要…”，或只有文件夹、日期这类项时起不出名称。
  const fromConditions =
    tree.value === null
      ? ""
      : input.conditions
          .flatMap((c, i) => (c.negate ? [] : (conditionName(c, tree.value?.conditions[i]) ?? [])))
          .join(" ") || t("unnamed");
  const automatic = folder ? folder.name : searching ? fromConditions : "";
  const shownAutomatic =
    useHeld(automatic || null, searching || folder !== null, JSON.stringify([libraryId, safe, lens, lang])) ?? "";
  const name = typed ?? shownAutomatic;
  const finalName = name.trim() || automatic;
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
  return (
    <DialogShell
      open={open}
      onOpenChange={(next) => {
        if (!next) onCancel();
      }}
      purpose="form"
      title={folder ? t("editTitle") : t("newTitle")}
      className="smart-folder-dialog"
      busy={busy}
      // 常见的几种内容一样高；没有标签、出错、正在加标签时才变，变的时候过渡。
      autoHeight
      // 条件已经有了（存为智能文件夹）就先起名，其他时候先写条件。
      initialFocus={naming ? nameField : conditionField}
      footer={
        <>
          <button type="button" className="k-btn" disabled={busy} onClick={onCancel}>
            <span className="k-label">{t("cancel")}</span>
          </button>
          <button type="button" className="k-btn is-primary" disabled={!ready} onClick={() => void submit()}>
            <span className="k-label">{folder ? t("save") : t("create")}</span>
          </button>
        </>
      }
    >
      <div className="smart-folder-fields">
        <label className="k-field">
          <span className="k-section-label">{t("name")}</span>
          <input
            ref={nameField}
            className="k-input"
            value={name}
            onFocus={(e) => typed === null && e.currentTarget.select()}
            onChange={(e) => setTyped(e.target.value)}
            onBlur={() => name.trim() === "" && setTyped(null)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !isComposingKey(e)) void submit();
            }}
          />
        </label>
        <div className="k-field">
          <span className="k-section-label" aria-hidden="true">
            {t("place")}
          </span>
          <Select
            label={t("place")}
            value={at}
            options={options}
            onChange={(next) =>
              setLocation({
                parent: byId.has(next) ? next : null,
                folderId: next === TOP || byId.has(next) ? null : next,
              })
            }
          />
        </div>
      </div>
      <div className="k-field">
        <div className="scope-heading">
          <span className="k-section-label">{t("source")}</span>
          <Select
            fit
            label={t("changeScope")}
            value=""
            options={scopeOptions}
            onChange={(key) => {
              const next = key === "library" ? whole : targets.get(key)?.scope;
              if (next) pick(next);
            }}
          />
        </div>
        <div className="k-radio-cards is-detailed scope-cards" role="radiogroup" aria-label={t("source")}>
          {cards.map((value) => {
            const key = scopeKey(value);
            const target = targets.get(key);
            const checked = key === scopeKey(scope);
            const broken = brokenTarget(value) || (checked && unavailable);
            const named = !broken && value.kind !== "library";
            const count =
              value.kind === "library"
                ? library?.sidebar?.all
                : value.kind === "folder"
                  ? library?.descendants[value.id]
                  : counts.error
                    ? undefined
                    : counts.value?.find((row) => row.id === value.id)?.count;
            const title =
              value.kind === "library"
                ? t("whole")
                : broken
                  ? t("unavailable")
                  : t("only", { name: target?.name ?? "…" });
            return (
              <label
                key={key}
                className={"k-radio-card" + (checked ? " is-on" : "")}
                title={broken ? undefined : target?.path}
              >
                <input
                  type="radio"
                  name="smart-scope"
                  aria-description={broken ? undefined : target?.path}
                  checked={checked}
                  disabled={broken}
                  onChange={() => pick(value)}
                />
                <span className={named ? "scope-title k-name" : "scope-title"}>{title}</span>
                {!broken && <span>{count === undefined || lens === undefined ? "…" : t("images", { count })}</span>}
                {value.kind === "folder" && !broken && <small>{t("children")}</small>}
              </label>
            );
          })}
        </div>
        {unavailable && <span className="k-description">{t("repair")}</span>}
        {error && <MaintenanceError message={error} />}
      </div>
      <div className="k-field">
        <span className="k-section-label" aria-hidden="true">
          {t("conditions")}
        </span>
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
      </div>
      {!unavailable && lens !== undefined && (
        <SmartFolderOutcome
          key={JSON.stringify([libraryId, scopeKey(scope), safe, lens, lang])}
          generation={lens}
          libraryId={libraryId}
          scope={browseScope(libraryId, scope)}
          rangeName={rangeName}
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
      )}
    </DialogShell>
  );
}
