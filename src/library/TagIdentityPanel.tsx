import { useEffect, useRef, useState } from "react";
import { Library, Tag } from "kubai-icons-react/line";
import type { CatalogTag } from "../bindings/CatalogTag";
import type { LibraryTagMapping } from "../bindings/LibraryTagMapping";
import type { TagCatalogWorkspace } from "../bindings/TagCatalogWorkspace";
import type { TagNamespace } from "../bindings/TagNamespace";
import { describeCommandError, errorText } from "../ipc/commandError";
import { correctTagMapping, onSafeModeSetting, publishTagDefinitions } from "../ipc";

import { libraryPathHint } from "./library-path";
import { acceptTagCatalog, invalidateTagCatalog, useTagCatalog } from "../state/tagCatalog";
import { PickerField } from "../ui/PickerField";
import type { PickerItem } from "../ui/PickerPopover";
import { useToast } from "../ui/Toast";
import { useUiLang } from "../i18n";
import { i18n } from "../i18n/instance";
import { useTranslation } from "react-i18next";
import { Tip } from "../ui/Tip";
import { EmptyState } from "../ui/EmptyState";
import { Disclosure } from "../ui/Disclosure";

const namespaceName = (namespace: TagNamespace) => i18n.t(`tags:namespaceOption.${namespace}`);
const nameOf = (tag: CatalogTag, lang: string) =>
  tag.names.find((n) => n.lang === lang)?.name ??
  tag.names[0]?.name ??
  tag.external[0]?.name.replaceAll("_", " ") ??
  i18n.t("tags:unnamed");
const localName = (mapping: LibraryTagMapping, lang: string) =>
  mapping.legacy.names.find((n) => n.lang === lang)?.name ??
  mapping.legacy.names[0]?.name ??
  mapping.legacy.external[0]?.replaceAll("_", " ") ??
  i18n.t("tags:unnamed");

/** Settings fieldset and explicit row actions follow the approved reference-browser SettingsDialog. */
export function TagIdentityPanel() {
  const { t } = useTranslation("tagSettings");
  const [inspected, setInspected] = useState(false);
  const catalog = useTagCatalog(inspected);
  const [error, setError] = useState<string | null>(null);
  const toast = useToast();
  const [actionBusy, setActionBusy] = useState(false);
  const generation = useRef(0);
  useEffect(() => {
    const unlisten = onSafeModeSetting(() => {
      generation.current++;
      setInspected(false);
      setError(null);
      setActionBusy(false);
    });
    return () => {
      generation.current++;
      // 忽略失败：收尾时取消监听；之后的事件不再处理。
      void unlisten.then((stop) => stop()).catch(() => {});
    };
  }, []);
  const run = async (action: () => Promise<TagCatalogWorkspace>, success?: string) => {
    const request = ++generation.current;
    setActionBusy(true);
    setError(null);
    try {
      const next = await action();
      if (request === generation.current) {
        acceptTagCatalog(next);
        if (success) toast.show({ title: success, tone: "success" });
      }
    } catch (reason) {
      if (request === generation.current) setError(errorText(reason));
    } finally {
      if (request === generation.current) setActionBusy(false);
    }
  };
  const inspect = () => {
    setError(null);
    setInspected(true);
    // 已经订阅过时手动让镜像重读；第一次点击时订阅本身会开始读，没在订阅时这句自然落空。
    invalidateTagCatalog();
  };
  const workspace = inspected ? catalog.value : null;
  const busy = actionBusy || (inspected && catalog.refreshing);
  const mirrorError = inspected && !catalog.refreshing && catalog.error !== null ? errorText(catalog.error) : null;
  // 自动重读不改写本地操作错误：未解决的发布失败要留到画师显式重试。
  const shownError = error ?? mirrorError;
  return (
    <section className="tag-identity" aria-label={t("identity.label")}>
      {shownError && (
        <p className="k-error-text is-boxed" role="alert">
          {shownError}
        </p>
      )}
      <button type="button" className="k-btn is-sm" disabled={busy} onClick={inspect}>
        <span className="k-label">{t("identity.inspect")}</span>
      </button>
      {busy && (
        <p className="k-description is-spaced" role="status">
          {t("identity.loading")}
        </p>
      )}
      {workspace && (
        <>
          <ul className="k-list k-tray tag-identity-libraries">
            {workspace.libraries.map(({ library, unavailable }) => (
              <li key={"definitions-" + library.id} className="k-list-row">
                <span className="k-list-icon" aria-hidden="true">
                  <Library size={16} trigger="none" strokeWidth={1.75} />
                </span>
                <div className="k-list-text">
                  <div className="k-list-title">{library.name}</div>
                  <Tip label={library.root} align="start">
                    <div className="k-list-desc">
                      {libraryPathHint(
                        library.root,
                        workspace.libraries.map((entry) => entry.library.root),
                      )}
                    </div>
                  </Tip>
                </div>
                <div className="k-list-end">
                  <button
                    type="button"
                    className="k-btn is-sm"
                    aria-label={t("identity.publishLabel", { name: library.name })}
                    disabled={busy || Boolean(unavailable)}
                    onClick={() => void run(() => publishTagDefinitions(library.id), t("identity.published"))}
                  >
                    <span className="k-label">{t("identity.publish")}</span>
                  </button>
                </div>
              </li>
            ))}
          </ul>
          {workspace.libraries
            .filter((entry) => entry.unavailable)
            .map(({ library, unavailable }) => (
              <p key={library.id} className="k-description is-spaced" role="status">
                {t("libraryUnavailable", { name: library.name, reason: describeCommandError(unavailable!) })}
              </p>
            ))}
          {workspace.catalog.mappings.length === 0 ? (
            <EmptyState size="list" spaced title={t("noTags")} />
          ) : (
            <table className="settings-shortcuts">
              <thead>
                <tr>
                  <th>{t("identity.columnLibrary")}</th>
                  <th>{t("identity.columnTarget")}</th>
                  <th>{t("identity.columnCorrect")}</th>
                </tr>
              </thead>
              <tbody>
                {workspace.catalog.mappings.map((mapping) => (
                  <MappingRow
                    key={`${mapping.libraryId}/${mapping.localTagId}`}
                    mapping={mapping}
                    workspace={workspace}
                    busy={busy}
                    onSave={(catalogId) =>
                      void run(() =>
                        correctTagMapping(
                          mapping.libraryId,
                          mapping.localTagId,
                          catalogId === "separate" ? { kind: "separate" } : { kind: "use", catalogId },
                        ),
                      )
                    }
                  />
                ))}
              </tbody>
            </table>
          )}
        </>
      )}
    </section>
  );
}

function MappingRow({
  mapping,
  workspace,
  busy,
  onSave,
}: {
  mapping: LibraryTagMapping;
  workspace: TagCatalogWorkspace;
  busy: boolean;
  onSave: (id: string) => void;
}) {
  const lang = useUiLang();
  const { t } = useTranslation("tagSettings");
  const [target, setTarget] = useState(mapping.catalogId);
  // 对应变了才跟着重置选择。不用 effect：挂载时的 effect 晚于首次渲染执行，会盖掉在那之前做的选择。
  const [shown, setShown] = useState(mapping.catalogId);
  if (shown !== mapping.catalogId) {
    setShown(mapping.catalogId);
    setTarget(mapping.catalogId);
  }
  const library = workspace.libraries.find((entry) => entry.library.id === mapping.libraryId)?.library;
  const shared = workspace.catalog.tags.find((tag) => tag.id === mapping.catalogId);
  const candidates = workspace.catalog.tags.filter((tag) => tag.namespace === mapping.legacy.namespace);
  // 同名候选按出现顺序编号区分，不显示内部编号。
  const seen = new Map<string, number>();
  const choices = candidates.map((tag, index): PickerItem => {
    const name = nameOf(tag, lang),
      n = (seen.get(name) ?? 0) + 1;
    seen.set(name, n);
    const same = candidates.filter((other) => nameOf(other, lang) === name).length > 1;
    const external = tag.external.map((entry) => entry.name);
    return {
      id: tag.id,
      label: t(same ? "identity.choiceNumbered" : "identity.choice", {
        name,
        namespace: namespaceName(tag.namespace),
        n,
      }),
      // 同名的标签另写一行外部名称，查找时名称、别名和外部名称都算。
      detail: same ? external.join(t("separator")) || undefined : undefined,
      keywords: [...tag.names, ...tag.aliases]
        .map((entry) => entry.name)
        .concat(
          external,
          external.map((entry) => entry.replaceAll("_", " ")),
        ),
      divider: index === candidates.length - 1,
    };
  });
  const items: PickerItem[] = [...choices, { id: "separate", label: t("identity.separate") }];
  return (
    <tr data-library-id={mapping.libraryId} data-local-tag-id={mapping.localTagId}>
      <th scope="row">
        <span className="k-parts">
          <span>{library?.name ?? t("libraryClosed")}</span>
          <span>{localName(mapping, lang)}</span>
          <small>{namespaceName(mapping.legacy.namespace)}</small>
        </span>
        <p className="k-description is-spaced">
          {mapping.nameProvenance === "pending"
            ? t("identity.pendingName")
            : t("identity.aliases", {
                aliases: mapping.legacy.aliases.map((a) => a.name).join(t("separator")) || t("none"),
              })}
        </p>
        <Disclosure label={t("details")}>
          <p>{t("identity.localId", { id: mapping.localTagId })}</p>
          <p>
            {t("names.external", {
              names: mapping.legacy.external.map((name) => `danbooru:${name}`).join(t("separator")) || t("none"),
            })}
          </p>
        </Disclosure>
      </th>
      <td>
        <span className="k-parts">
          <span>{shared ? nameOf(shared, lang) : i18n.t("tags:unnamed")}</span>
          <small>{t(`identity.basis.${mapping.basis}`)}</small>
        </span>
        <Disclosure label={t("details")}>
          <p>{t("identity.catalogId", { id: mapping.catalogId })}</p>
          <p>
            {t("names.external", {
              names: shared?.external.map((e) => `${e.vocabulary}:${e.name}`).join(t("separator")) || t("none"),
            })}
          </p>
        </Disclosure>
      </td>
      <td>
        <div className="tag-identity-correct">
          <PickerField
            label={t("identity.correctLabel", {
              library: library?.name ?? t("libraryClosed"),
              name: localName(mapping, lang),
            })}
            icon={<Tag size={16} aria-hidden="true" trigger="none" strokeWidth={1.75} />}
            shown={items.find((item) => item.id === target)?.label ?? i18n.t("tags:unnamed")}
            items={items}
            value={target}
            disabled={busy}
            onChoose={setTarget}
            searchLabel={t("identity.find")}
            empty={t("identity.notFound")}
          />
          <button
            type="button"
            className="k-btn is-sm"
            disabled={busy || target === mapping.catalogId}
            onClick={() => onSave(target)}
          >
            <span className="k-label">{t("identity.save")}</span>
          </button>
        </div>
      </td>
    </tr>
  );
}
