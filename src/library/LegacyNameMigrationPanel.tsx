import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { formatNumber } from "../i18n/format";
import { Tag } from "kubai-icons-react/line";
import type { LegacyNameGroup } from "../bindings/LegacyNameGroup";
import type { LegacyNameMigrationWorkspace } from "../bindings/LegacyNameMigrationWorkspace";
import type { LegacyNameResolution } from "../bindings/LegacyNameResolution";
import { describeCommandError, errorText } from "../ipc/commandError";
import { confirmLegacyNames, onSafeModeSetting, planLegacyNames } from "../ipc";
import { languageName } from "../tags/languages";
import { ChoiceGroup } from "../ui/ChoiceGroup";
import { DialogSwap } from "../ui/DialogHeight";
import { DialogShell } from "../ui/DialogShell";
import { ObjectSummary } from "../ui/ObjectSummary";
import { SettingsSubpage } from "../ui/SettingsList";
import { Tip } from "../ui/Tip";

import { acceptLegacyNamesPlan, invalidateTagCatalog, useLegacyNamesPreview } from "../state/tagCatalog";
import { EmptyState } from "../ui/EmptyState";

export { LegacyNameEntry, LegacyNameMigrationNotice } from "./LegacyNameNotice";
const PREVIEW_PAGE = 20;

const key = (group: LegacyNameGroup) => `${group.catalogId}/${group.lang}`;
function choice(group: LegacyNameGroup, value: string): LegacyNameResolution {
  if (value === "default") return { kind: "followDefault" };
  if (value === "preference") return { kind: "keepPreference" };
  const source = group.sources[Number(value.slice(7))];
  return { kind: "keepLegacy", libraryId: source.libraryId, localTagId: source.localTagId };
}
/** 不同旧库对同一个标签有不同叫法。 */
const differentOldNames = (group: LegacyNameGroup) =>
  new Set(group.sources.map((source) => source.legacyName)).size > 1;
/** “剩下的都用默认”只处理：还没选、没有已定的叫法、旧叫法只有一种。冲突项必须逐个决定。 */
const followsDefaultInBulk = (group: LegacyNameGroup, selected: Record<string, string>) =>
  !selected[key(group)] && group.existingPreference === null && !differentOldNames(group);

/**
 * 确认旧名称的草稿与读写，单独的对话框和设置里的二级页共用；`active` 时读一遍计划，转为否时清空。
 * 卸下（关掉设置、切到别的分页）等于放弃：还没回来的结果作废，草稿不留。
 */
function useLegacyNames(active: boolean) {
  const [view, setView] = useState<LegacyNameMigrationWorkspace | null>(null);
  const [selected, setSelected] = useState<Record<string, string>>({});
  const [page, setPage] = useState(0);
  const [previewPage, setPreviewPage] = useState(0);
  // 读取可以随时丢下；写入期间不能离开，也不能再写一次。
  const [phase, setPhase] = useState<"idle" | "reading" | "writing">("idle");
  const busy = phase !== "idle";
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const generation = useRef(0);
  function reset() {
    generation.current++;
    setView(null);
    setSelected({});
    setPage(0);
    setError(null);
    setSaved(false);
    setPhase("idle");
  }
  // biome-ignore lint/correctness/useExhaustiveDependencies(reset): 监听只装一次；reset 每次渲染都是新函数，只调 setState 与 ref
  useEffect(() => {
    const stop = onSafeModeSetting(() => reset());
    return () => {
      generation.current++;
      // 忽略失败：收尾时取消监听；之后的事件不再处理。
      void stop.then((unlisten) => unlisten()).catch(() => {});
    };
  }, []);
  async function run(action: () => Promise<LegacyNameMigrationWorkspace>, confirming = false) {
    const request = ++generation.current;
    setPhase(confirming ? "writing" : "reading");
    setError(null);
    setSaved(false);
    try {
      const next = await action();
      if (request !== generation.current) return;
      setView(next);
      setSaved(confirming);
      setSelected({});
      setPage(0);
      if (confirming) {
        acceptLegacyNamesPlan(next);
        invalidateTagCatalog();
      }
    } catch (reason) {
      if (request === generation.current) setError(errorText(reason));
    } finally {
      if (request === generation.current) setPhase("idle");
    }
  }
  // biome-ignore lint/correctness/useExhaustiveDependencies: 只在打开或关上时读取或清空；run 与 reset 每次渲染都是新函数
  useEffect(() => {
    if (active) void run(planLegacyNames);
    else reset();
  }, [active]);

  const groups = view?.plan.groups ?? [];
  const reviewing = groups.length > 0 && page >= groups.length;
  const group = reviewing ? undefined : groups[page];
  const libraryNames = new Map(view?.libraries.map((entry) => [entry.library.id, entry.library.name]));
  const libraryName = (id: string) => libraryNames.get(id) ?? id;
  const chosen = groups.filter((entry) => selected[key(entry)]).length;
  const complete = groups.length > 0 && chosen === groups.length;
  const decisions = complete
    ? groups.map((entry) => ({
        catalogId: entry.catalogId,
        lang: entry.lang,
        resolution: choice(entry, selected[key(entry)]),
      }))
    : [];
  const previewResult = useLegacyNamesPreview(view?.plan.revision ?? 0, decisions, active && view !== null && complete);
  const preview = previewResult.value;
  const previewBusy = active && view !== null && complete && previewResult.refreshing;
  const validPreview = preview !== null && preview.revision === view?.plan.revision;
  // biome-ignore lint/correctness/useExhaustiveDependencies: 计划或选择变化就是另一份预览，页码回到第一页；回调只重置局部页码
  useEffect(() => {
    setPreviewPage(0);
  }, [view, selected]);
  useEffect(() => {
    if (previewResult.error !== null) setError(errorText(previewResult.error));
  }, [previewResult.error]);
  const bulk = groups.filter((entry) => followsDefaultInBulk(entry, selected));
  const firstUnchosen = (from: Record<string, string>) => groups.findIndex((entry) => !from[key(entry)]);
  function bulkFollow() {
    const next = { ...selected };
    for (const entry of bulk) next[key(entry)] = "default";
    setSelected(next);
    const left = firstUnchosen(next);
    setPage(left >= 0 ? left : groups.length);
  }
  /** 下一个；最后一项之后，还有没选的就回到第一个没选的，全部选完才进入确认。 */
  function forward() {
    if (page < groups.length - 1) {
      setPage(page + 1);
      return;
    }
    const left = firstUnchosen(selected);
    setPage(left >= 0 ? left : groups.length);
  }

  const confirm = () => {
    if (view && validPreview) void run(() => confirmLegacyNames(view.plan.revision, decisions), true);
  };
  return {
    view,
    groups,
    group,
    libraryName,
    reviewing,
    page,
    setPage,
    selected,
    select: (picked: string) => group && setSelected({ ...selected, [key(group)]: picked }),
    chosen,
    bulk,
    bulkFollow,
    forward,
    outcomes: validPreview ? preview.outcomes : null,
    previewBusy,
    previewPage,
    setPreviewPage,
    confirm,
    busy,
    writing: phase === "writing",
    error,
    saved,
  };
}
type LegacyNames = ReturnType<typeof useLegacyNames>;

/** 底栏：左端是“剩下的都用默认”，右端是上一个、下一个，最后一步换成确认。 */
function LegacyNameActions({ draft, onDone }: { draft: LegacyNames; onDone: () => void }) {
  const { t } = useTranslation("legacyNames");
  const { groups, reviewing, page, setPage, bulk, busy, saved } = draft;
  return (
    <>
      {groups.length > 0 && !reviewing && !saved && (
        // 名称沿用既定说法；悬停或聚焦时说明只含哪些项，读屏从 aria-description 读到同一句。
        <Tip label={t("bulkHint")}>
          <button
            type="button"
            className="k-btn is-quiet"
            aria-description={t("bulkHint")}
            disabled={busy || bulk.length === 0}
            onClick={draft.bulkFollow}
          >
            <span className="k-label">{t("bulk", { count: bulk.length })}</span>
          </button>
        </Tip>
      )}
      <span className="k-grow" />
      {groups.length === 0 || saved ? (
        <button type="button" className="k-btn is-primary" disabled={busy} onClick={onDone}>
          <span className="k-label">{t("done")}</span>
        </button>
      ) : (
        <>
          <button
            type="button"
            className="k-btn is-quiet"
            disabled={busy || page === 0}
            onClick={() => setPage(page - 1)}
          >
            <span className="k-label">{t("previous")}</span>
          </button>
          {reviewing ? (
            <button
              type="button"
              className="k-btn is-primary"
              disabled={busy || !draft.outcomes}
              onClick={draft.confirm}
            >
              <span className="k-label">{t("confirm")}</span>
            </button>
          ) : (
            <button type="button" className="k-btn is-primary" disabled={busy} onClick={draft.forward}>
              <span className="k-label">{t("next")}</span>
            </button>
          )}
        </>
      )}
    </>
  );
}

/** 正文：读取与离线的说明、进度，一次一个标签的选择，全部选完后是最终显示的预览。 */
function LegacyNameSteps({ draft }: { draft: LegacyNames }) {
  const { t } = useTranslation("legacyNames");
  const { view, groups, group, libraryName, reviewing, page, selected, chosen, busy, error, saved } = draft;
  const { outcomes, previewBusy, previewPage, setPreviewPage } = draft;
  const options = group
    ? [
        // 选项名用 #78 规定的“跟随默认”与“保留为全局偏好”，具体名称紧跟其后。
        {
          value: "default",
          title: group.defaultName
            ? t("option.followDefaultNamed", { name: group.defaultName })
            : t("option.followDefault"),
          description: group.existingPreference
            ? t("option.withdrawsPreference", { name: group.existingPreference })
            : group.defaultName
              ? t("option.followsUpdates")
              : t("option.noDefault"),
        },
        ...group.sources.map((source, index) => ({
          value: `legacy:${index}`,
          title: t("option.keepAsPreference", { name: source.legacyName }),
          description: t("option.savedFrom", { library: libraryName(source.libraryId) }),
        })),
        ...(group.existingPreference !== null
          ? [
              {
                value: "preference",
                title: t("option.keepAsPreference", { name: group.existingPreference }),
                description: t("option.keepPrevious"),
              },
            ]
          : []),
      ]
    : [];
  const shown = group ? (group.defaultName ?? group.sources[0]?.legacyName ?? group.catalogId) : "";
  // 预览表的标签列写标签名（默认名，没有时用旧名），不写内部编号。
  const tagLabel = (catalogId: string) => {
    const entry = groups.find((candidate) => candidate.catalogId === catalogId);
    return entry?.defaultName ?? entry?.sources[0]?.legacyName ?? t("unnamed");
  };

  return (
    <>
      {busy && (
        <p className="k-description is-spaced" role="status">
          {t("busy")}
        </p>
      )}
      {error && (
        <p className="k-error-text is-boxed" role="alert">
          {error}
        </p>
      )}
      {view?.libraries
        .filter((entry) => entry.unavailable)
        .map((entry) => (
          <p key={entry.library.id} className="k-description is-spaced" role="status">
            {t("libraryOffline", {
              library: entry.library.name,
              reason: describeCommandError(entry.unavailable!),
            })}
          </p>
        ))}
      {saved && <p role="status">{t("saved")}</p>}
      {view && groups.length === 0 && <EmptyState size="list" spaced title={t("none")} />}
      {groups.length > 0 && (
        <>
          <div className="k-steps-row">
            <div className="k-steps" aria-hidden="true">
              {groups.length <= 12 ? (
                groups.map((entry, index) => (
                  <i
                    key={key(entry)}
                    className={index === page ? "is-current" : selected[key(entry)] ? "is-done" : ""}
                  />
                ))
              ) : (
                <i className="is-done" style={{ flex: "none", width: `${(chosen / groups.length) * 100}%` }} />
              )}
            </div>
            <span className="k-steps-count k-parts tabular">
              <span>{reviewing ? t("reviewStep") : t("step", { current: page + 1, total: groups.length })}</span>
              <span role="status">{t("chosen", { chosen })}</span>
            </span>
          </div>
        </>
      )}
      {(group || reviewing) && (
        <DialogSwap step={reviewing ? groups.length : page}>
          {group && (
            <>
              <ObjectSummary
                icon={<Tag size={18} trigger="none" strokeWidth={1.75} />}
                title={shown}
                facts={t("usedIn", {
                  count: group.affectedLibraries.length,
                  libraries: group.affectedLibraries.map(libraryName).join(t("librarySeparator")),
                })}
                warning={
                  group.existingPreference !== null &&
                  group.sources.some((source) => source.legacyName !== group.existingPreference)
                    ? t("differsFromPreference", { name: group.existingPreference })
                    : undefined
                }
              />
              <ChoiceGroup
                label={t("choiceLabel")}
                value={selected[key(group)] ?? null}
                options={options}
                disabled={busy}
                onChange={draft.select}
              />
            </>
          )}
          {reviewing && (
            <>
              {previewBusy && (
                <p className="k-description" role="status">
                  {t("checking")}
                </p>
              )}
              {outcomes && (
                <>
                  <table className="k-preview-table" aria-label={t("preview.label")}>
                    <thead>
                      <tr>
                        <th>{t("preview.tag")}</th>
                        <th>{t("preview.display")}</th>
                        <th>{t("preview.preference")}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {outcomes.slice(previewPage * PREVIEW_PAGE, (previewPage + 1) * PREVIEW_PAGE).map((outcome) => (
                        <tr key={`${outcome.catalogId}/${outcome.lang}`}>
                          <td>
                            {t("preview.tagInLanguage", {
                              tag: tagLabel(outcome.catalogId),
                              language: languageName(outcome.lang),
                            })}
                          </td>
                          <td>{outcome.displayName}</td>
                          <td>{outcome.preferenceName ?? t("preview.noPreference")}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {outcomes.length > PREVIEW_PAGE && (
                    <div className="k-preview-pagination">
                      <span className="k-description is-spaced">
                        {formatNumber(previewPage * PREVIEW_PAGE + 1)}–
                        {formatNumber(Math.min((previewPage + 1) * PREVIEW_PAGE, outcomes.length))} /{" "}
                        {formatNumber(outcomes.length)}
                      </span>
                      <span className="k-grow" />
                      <button
                        type="button"
                        className="k-btn is-sm"
                        disabled={previewPage === 0}
                        onClick={() => setPreviewPage(previewPage - 1)}
                      >
                        <span className="k-label">{t("preview.previousPage")}</span>
                      </button>
                      <button
                        type="button"
                        className="k-btn is-sm"
                        disabled={(previewPage + 1) * PREVIEW_PAGE >= outcomes.length}
                        onClick={() => setPreviewPage(previewPage + 1)}
                      >
                        <span className="k-label">{t("preview.nextPage")}</span>
                      </button>
                    </div>
                  )}
                </>
              )}
            </>
          )}
        </DialogSwap>
      )}
    </>
  );
}

/**
 * 确认旧名称（原“旧资料库名称迁移”，#98）：一次一个标签，进度条 + 上一个 / 下一个。
 * 每个统一标签和语言只选一条全局规则：用默认名、保留某个旧库的旧名或保留已定的叫法；另一个名字留作别名。
 * 全部选完后先由核心预览最终显示，确认后一次写入；取消或关闭会放弃本次草稿，不写入任何东西。
 * 从主窗口的通知打开时是这个对话框；从设置打开时是右栏里的 `LegacyNamePage`，不在设置窗上再叠一个。
 */
export function LegacyNameWizard({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const { t } = useTranslation("legacyNames");
  const draft = useLegacyNames(open);
  return (
    <DialogShell
      open={open}
      onOpenChange={onOpenChange}
      purpose="form"
      showClose
      closeLabel={t("close")}
      busy={draft.busy}
      autoHeight
      title={t("title")}
      className="k-wizard legacy-name-migration"
      footer={<LegacyNameActions draft={draft} onDone={() => onOpenChange(false)} />}
    >
      <LegacyNameSteps draft={draft} />
    </DialogShell>
  );
}

/** 设置 › 标签 里的同一份向导：占住右栏，左上角返回标签页；写入期间不能返回、不能切页（`onBusyChange`）。 */
export function LegacyNamePage({
  onBack,
  onBusyChange,
}: {
  onBack: () => void;
  onBusyChange?: (busy: boolean) => void;
}) {
  const { t } = useTranslation("legacyNames");
  const draft = useLegacyNames(true);
  const { writing, page } = draft;
  const report = useRef(onBusyChange);
  report.current = onBusyChange;
  useEffect(() => {
    if (!writing) return;
    report.current?.(true);
    return () => report.current?.(false);
  }, [writing]);
  // 每一步从头看起；对话框里由 DialogSwap 管，这里滚的是右栏。
  const top = useRef<HTMLDivElement>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies(page): 换步骤时才回到顶部
  useLayoutEffect(() => {
    const viewport = top.current?.closest("[data-k-scroll-viewport]");
    if (viewport) viewport.scrollTop = 0;
  }, [page]);
  return (
    <SettingsSubpage
      title={t("title")}
      back={t("backToTags")}
      busy={writing}
      onBack={onBack}
      className="legacy-name-migration"
      footer={<LegacyNameActions draft={draft} onDone={onBack} />}
    >
      <div ref={top} hidden />
      <LegacyNameSteps draft={draft} />
    </SettingsSubpage>
  );
}
