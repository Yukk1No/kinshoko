import { useEffect, useMemo, useRef, useState } from "react";
import { PencilLine, Search, Tag, XSmall } from "kubai-icons-react/line";
import type { CatalogNameEdit } from "../bindings/CatalogNameEdit";
import type { CatalogTag } from "../bindings/CatalogTag";
import type { LibraryTagMapping } from "../bindings/LibraryTagMapping";
import type { TagCatalogWorkspace } from "../bindings/TagCatalogWorkspace";
import { describeCommandError, errorText } from "../ipc/commandError";
import { editTagName, inspectTagCatalog, mapTagExternal, setSourceNameLang } from "../ipc";
import { SettingsRow, StatusPill } from "../ui/SettingsList";
import { currentName } from "../tags/catalogName";
import { sourceLanguages } from "../tags/languages";
import { Select } from "../ui/Select";
import { CheckItem } from "../ui/Checkbox";
import { Disclosure } from "../ui/Disclosure";
import { Combobox } from "../ui/Combobox";
import { useUiLang } from "../i18n";
import { useExternalSuggestions } from "../tags/useExternalSuggestions";
import { externalOptions } from "./EagleTagStep";
import { useTranslation } from "react-i18next";
import { i18n } from "../i18n/instance";
import type { TagNamespace } from "../bindings/TagNamespace";
import { Tip } from "../ui/Tip";
import { nameConflict } from "../tags/nameConflict";
import { NameConflictWarning } from "../tags/NameConflictWarning";
import { acceptTagCatalog, invalidateTagCatalog, useTagCatalog } from "../state/tagCatalog";
import { EmptyState } from "../ui/EmptyState";
import { useLensAction } from "./useLensAction";

const LIMIT = 80;
/** 行描述里的类别名；一般标签不写。 */
const namespaceName = (namespace: TagNamespace) =>
  namespace === "general" ? "" : i18n.t(`tags:namespaceOption.${namespace}`);

/**
 * 设置 › 标签 › 显示名：显示名先用名称偏好（界面上写“已改名”），没有时用默认名称；改一次在所有图库生效。
 * 别名单独用于查找。每行只标出状态，点“改名”展开一个标签的编辑，一次只编辑一个。
 * 图库带来的来源名称（例如 Eagle 原有标签，#217）在展开后列出，可以改它的语言；
 * “只看没有外部对应的”列出这类标签，展开后可以补上外部对应，或直接改显示名。
 * `focus`：从别处（例如详情面板的改名框，#182）打开时要定位的统一标签，排在最前并展开。
 */
export function TagNamePanel({ focus }: { focus?: string } = {}) {
  const catalog = useTagCatalog(true);
  const uiLang = useUiLang();
  const { t } = useTranslation("tagSettings");
  const [lang, setLang] = useState<string>(uiLang);
  const [filter, setFilter] = useState("");
  const [editing, setEditing] = useState<string | null>(focus ?? null);
  const [preferencesOnly, setPreferencesOnly] = useState(false);
  const [unmappedOnly, setUnmappedOnly] = useState(false);
  const [page, setPage] = useState(0);
  const list = useRef<HTMLUListElement>(null);
  // 安全模式切换后先把旧视角藏起来，等画师亲手重新读取；镜像自己的后台重读不能把它放回来。
  const [withheld, setWithheld] = useState(false);
  const [reloading, setReloading] = useState(false);
  const action = useLensAction(() => {
    setWithheld(true);
    setReloading(false);
    setEditing(null);
  });
  const { setError } = action;
  const run = (write: () => Promise<TagCatalogWorkspace>) => void action.run(write, acceptTagCatalog);
  useEffect(() => {
    if (!reloading || catalog.refreshing) return;
    setReloading(false);
    // 只有这次当前视角读成功才解除隐藏；失败时旧快照仍不能露出来。
    if (catalog.error === null) setWithheld(false);
    else setError(errorText(catalog.error));
  }, [reloading, catalog.refreshing, catalog.error, setError]);
  const workspace = withheld || reloading ? null : catalog.value;
  const busy = action.busy || reloading || (!withheld && catalog.refreshing);
  const mirrorError =
    !withheld && !reloading && !catalog.refreshing && catalog.error !== null ? errorText(catalog.error) : null;
  const error = action.error ?? mirrorError;
  const language = lang.trim();
  const needle = filter.trim().toLocaleLowerCase();
  const mappings = workspace?.catalog.mappings;
  const byCatalogId = useMemo(() => Map.groupBy(mappings ?? [], (mapping) => mapping.catalogId), [mappings]);
  const tags = workspace?.catalog.tags;
  const matches = useMemo(() => {
    const filtered = (tags ?? []).filter(
      (tag) =>
        (!preferencesOnly || tag.namePreferences.some((entry) => entry.lang === language)) &&
        (!unmappedOnly || tag.external.length === 0) &&
        (!needle ||
          [
            currentName(tag, language),
            ...tag.names.map((entry) => entry.name),
            ...tag.aliases.map((entry) => entry.name),
            ...tag.external.map((entry) => entry.name),
          ].some((name) => name.toLocaleLowerCase().includes(needle))),
    );
    const focused = filtered.findIndex((tag) => tag.id === focus);
    if (focused > 0) filtered.unshift(...filtered.splice(focused, 1));
    return filtered;
  }, [tags, preferencesOnly, language, unmappedOnly, needle, focus]);

  // 补上末页最后一个对应后，回到仍有内容的最后一页。
  const lastPage = Math.max(0, Math.ceil(matches.length / LIMIT) - 1);
  if (page > lastPage) setPage(lastPage);
  const start = page * LIMIT;
  const shown = matches.slice(start, start + LIMIT);
  const turnPage = (next: number) => {
    setPage(next);
    setEditing(null);
    list.current?.focus({ preventScroll: true });
    list.current?.scrollIntoView({ block: "start" });
  };
  return (
    <section className="tag-names" aria-label={t("names.label")} aria-busy={busy}>
      <div className="k-set-toolbar">
        <label className="k-input k-search">
          <Search size={14} aria-hidden="true" trigger="none" strokeWidth={1.75} />
          <input
            aria-label={t("names.filter")}
            value={filter}
            onChange={(event) => {
              setFilter(event.target.value);
              setPage(0);
            }}
            placeholder={t("names.filterPlaceholder")}
          />
        </label>
        <label className="k-lang">
          {t("names.langShort")}
          <input
            className="k-input"
            aria-label={t("names.lang")}
            value={lang}
            onChange={(event) => {
              setLang(event.target.value);
              setPage(0);
            }}
            placeholder="zh-CN"
          />
        </label>
        <div className="k-set-filters">
          <CheckItem
            checked={preferencesOnly}
            onCheckedChange={(checked) => {
              setPreferencesOnly(checked);
              setPage(0);
            }}
          >
            {t("names.renamedOnly")}
          </CheckItem>
          <CheckItem
            checked={unmappedOnly}
            onCheckedChange={(checked) => {
              setUnmappedOnly(checked);
              setPage(0);
            }}
          >
            {t("names.unmappedOnly")}
          </CheckItem>
        </div>
      </div>
      {busy && !workspace && (
        <p className="k-description is-spaced" role="status">
          {t("names.loading")}
        </p>
      )}
      {error && (
        <p className="k-error-text is-boxed" role="alert">
          {error}
        </p>
      )}
      {!workspace && !busy && (
        <button
          type="button"
          className="k-btn is-sm"
          onClick={() => {
            setReloading(true);
            setError(null);
            invalidateTagCatalog();
          }}
        >
          <span className="k-label">{t("names.load")}</span>
        </button>
      )}
      {workspace && (
        <>
          {workspace.libraries
            .filter((entry) => entry.unavailable)
            .map(({ library, unavailable }) => (
              <p key={library.id} className="k-description is-spaced" role="status">
                {t("libraryUnavailable", { name: library.name, reason: describeCommandError(unavailable!) })}
              </p>
            ))}
          {shown.length === 0 ? (
            <EmptyState
              size="list"
              spaced
              title={workspace.catalog.tags.length === 0 ? t("noTags") : t("names.noMatch")}
            />
          ) : (
            <ul ref={list} tabIndex={-1} className="k-list k-tray k-set-list" aria-label={t("names.list")}>
              {shown.map((tag) => (
                <NameRow
                  key={`${tag.id}/${language}`}
                  tag={tag}
                  tags={workspace.catalog.tags}
                  conflictMappings={workspace.catalog.mappings}
                  lang={language}
                  busy={busy}
                  mappings={byCatalogId.get(tag.id) ?? []}
                  libraryName={(id) =>
                    workspace.libraries.find((entry) => entry.library.id === id)?.library.name ?? t("names.library")
                  }
                  open={editing === tag.id}
                  onToggle={() => setEditing(editing === tag.id ? null : tag.id)}
                  onEdit={(edit) => run(() => editTagName(tag.id, edit))}
                  onLocal={(write) =>
                    run(async () => {
                      await write();
                      return inspectTagCatalog();
                    })
                  }
                />
              ))}
            </ul>
          )}
          {lastPage > 0 && (
            <div className="k-preview-pagination">
              <span className="k-description is-spaced" role="status">
                {t("names.range", { start: start + 1, end: start + shown.length, total: matches.length })}
              </span>
              <span className="k-grow" />
              <button type="button" className="k-btn is-sm" disabled={page === 0} onClick={() => turnPage(page - 1)}>
                <span className="k-label">{t("names.previousPage")}</span>
              </button>
              <button
                type="button"
                className="k-btn is-sm"
                disabled={page === lastPage}
                onClick={() => turnPage(page + 1)}
              >
                <span className="k-label">{t("names.nextPage")}</span>
              </button>
            </div>
          )}
        </>
      )}
    </section>
  );
}

function NameRow({
  tag,
  tags,
  conflictMappings,
  lang,
  busy,
  mappings,
  libraryName,
  open,
  onToggle,
  onEdit,
  onLocal,
}: {
  tag: CatalogTag;
  tags: CatalogTag[];
  conflictMappings: LibraryTagMapping[];
  lang: string;
  busy: boolean;
  mappings: LibraryTagMapping[];
  libraryName: (id: string) => string;
  open: boolean;
  onToggle: () => void;
  onEdit: (edit: CatalogNameEdit) => void;
  onLocal: (action: () => Promise<unknown>) => void;
}) {
  const { t } = useTranslation("tagSettings");
  const name = currentName(tag, lang);
  const pending = mappings.some((mapping) => mapping.nameProvenance === "pending");
  const preference = tag.namePreferences.find((entry) => entry.lang === lang);
  const defaultName = tag.defaultNames.find((entry) => entry.lang === lang)?.name;
  const aliases = tag.aliases.filter((entry) => entry.lang === null || entry.lang === lang);
  const [draft, setDraft] = useState(name);
  const [alias, setAlias] = useState("");
  // 名称变了，草稿跟着换；在渲染中比较，这一帧输入框就显示新名称。
  const [draftOf, setDraftOf] = useState(name);
  if (draftOf !== name) {
    setDraftOf(name);
    setDraft(name);
  }
  const desc = [
    namespaceName(tag.namespace),
    preference ? t("names.defaultNameOf", { name: defaultName ?? t("names.noName") }) : t("names.defaultName"),
    aliases.length ? t("names.aliasesOf", { aliases: aliases.map((entry) => entry.name).join(t("separator")) }) : "",
  ]
    .filter(Boolean)
    .join(t("names.descSeparator"));
  return (
    <SettingsRow
      icon={<Tag size={15} trigger="none" strokeWidth={1.75} />}
      title={name}
      hint={desc}
      label={t("names.rowLabel", {
        name,
        state: pending ? t("names.pending") : preference ? t("names.renamed") : t("names.default"),
      })}
      below={
        open && (
          <div className="k-name-editor" data-catalog-name-id={tag.id}>
            <div className="k-set-inline">
              <input
                className="k-input"
                aria-label={t("names.displayName", { name })}
                value={draft}
                disabled={busy}
                onChange={(event) => setDraft(event.target.value)}
              />
              <button
                type="button"
                className="k-btn is-sm is-primary"
                disabled={busy || !lang || !draft.trim()}
                onClick={() => onEdit({ kind: "prefer", name: { lang, name: draft.trim() } })}
              >
                <span className="k-label">{t("names.saveName")}</span>
              </button>
              <button
                type="button"
                className="k-btn is-sm"
                disabled={busy || !preference}
                onClick={() => onEdit({ kind: "reset", lang })}
              >
                <span className="k-label">{t("names.reset")}</span>
              </button>
            </div>
            <NameConflictWarning tag={nameConflict(tags, tag, draft, conflictMappings)} lang={lang} />
            <p className="k-description is-spaced">
              {t("names.langDefault", { name: defaultName ?? t("names.noTranslation") })}
            </p>
            <div className="k-chips" role="list" aria-label={t("names.aliases")}>
              {aliases.map((entry) => (
                <span
                  role="listitem"
                  key={`${entry.lang}/${entry.name}`}
                  className="k-token is-24 is-pill is-surface is-alias"
                >
                  <span className="k-label">{entry.name}</span>
                  <button
                    type="button"
                    className="k-token-action is-18 is-alias-action"
                    disabled={busy}
                    aria-label={t("names.removeAlias", { alias: entry.name })}
                    onClick={() => onEdit({ kind: "removeAlias", alias: entry })}
                    data-kubai-trigger
                  >
                    <XSmall size={11} aria-hidden="true" trigger="parent" strokeWidth={2} />
                  </button>
                </span>
              ))}
            </div>
            <div className="k-set-inline">
              <input
                className="k-input"
                aria-label={t("names.newAlias", { name })}
                placeholder={t("names.newAliasPlaceholder")}
                value={alias}
                disabled={busy}
                onChange={(event) => setAlias(event.target.value)}
              />
              <button
                type="button"
                className="k-btn is-sm"
                disabled={busy || !lang || !alias.trim()}
                onClick={() => {
                  onEdit({ kind: "addAlias", alias: { name: alias.trim(), lang } });
                  setAlias("");
                }}
              >
                <span className="k-label">{t("names.addAlias")}</span>
              </button>
            </div>
            <NameConflictWarning tag={nameConflict(tags, tag, alias, conflictMappings)} lang={lang} />
            {mappings.some((mapping) => mapping.sourceNames?.length) && (
              <ul className="k-list k-tray" aria-label={t("names.sourceNames")}>
                {mappings.flatMap((mapping) =>
                  (mapping.sourceNames ?? []).map((source) => (
                    <li key={`${mapping.libraryId}/${mapping.localTagId}/${source.name}`} className="k-set-inline">
                      <span className="k-parts">
                        <span>{source.name}</span>
                        <span className="k-description is-spaced">
                          {t("names.from", { library: libraryName(mapping.libraryId) })}
                        </span>
                      </span>
                      <Select
                        label={t("names.sourceLang", { name: source.name })}
                        value={source.lang}
                        disabled={busy}
                        onChange={(next) =>
                          onLocal(() => setSourceNameLang(mapping.libraryId, mapping.localTagId, source.name, next))
                        }
                        options={[
                          ...sourceLanguages(),
                          ...(sourceLanguages().some(([code]) => code === source.lang)
                            ? []
                            : [[source.lang, source.lang]]),
                        ].map(([code, label]) => ({ value: code, label }))}
                      />
                    </li>
                  )),
                )}
              </ul>
            )}
            {tag.external.length === 0 && mappings.length > 0 && (
              <MapExternal
                name={name}
                busy={busy}
                onMap={(external) =>
                  onLocal(async () => {
                    for (const mapping of mappings)
                      await mapTagExternal(mapping.libraryId, mapping.localTagId, external);
                  })
                }
              />
            )}
            <Disclosure label={t("details")}>
              <p className="k-parts">
                <span>{i18n.t(`tags:namespaceOption.${tag.namespace}`)}</span>
                <span>{t("names.id", { id: tag.id })}</span>
              </p>
              <p>
                {t("names.external", {
                  names:
                    tag.external.map((entry) => `${entry.vocabulary}:${entry.name}`).join(t("separator")) || t("none"),
                })}
              </p>
            </Disclosure>
          </div>
        )
      }
    >
      {pending ? (
        <StatusPill tone="accent">{t("names.pending")}</StatusPill>
      ) : preference ? (
        <StatusPill tone="mine">{t("names.renamed")}</StatusPill>
      ) : (
        <StatusPill>{t("names.default")}</StatusPill>
      )}
      <Tip label={t("names.renameTitle")}>
        <button
          type="button"
          className="k-icon-btn"
          aria-expanded={open}
          aria-label={t("names.rename", { name })}
          onClick={onToggle}
          data-kubai-trigger
        >
          <PencilLine size={14} aria-hidden="true" trigger="parent" strokeWidth={1.75} />
        </button>
      </Tip>
    </SettingsRow>
  );
}

/** 没有外部对应的标签：输入外部名称补上，与迁入向导的补对应相同。 */
function MapExternal({ name, busy, onMap }: { name: string; busy: boolean; onMap: (external: string) => void }) {
  const { t } = useTranslation("tagSettings");
  const { draft, suggestions, change, select } = useExternalSuggestions();
  return (
    <div className="k-set-inline">
      <Combobox
        label={t("externalLabel", { name })}
        placeholder={t("externalPlaceholder")}
        value={draft}
        disabled={busy}
        autoHighlight={false}
        options={externalOptions(suggestions, draft)}
        onValueChange={change}
        onSelect={(option) => select(option.id)}
      />
      <button
        type="button"
        className="k-btn is-sm"
        disabled={busy || !draft.trim()}
        onClick={() => {
          onMap(draft.trim());
          select("");
        }}
      >
        <span className="k-label">{t("names.map")}</span>
      </button>
    </div>
  );
}
