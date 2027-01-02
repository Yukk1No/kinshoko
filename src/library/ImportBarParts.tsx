import type { SaveDestination } from "../bindings/SaveDestination";
import { useId, useState, type Dispatch, type ReactNode, type SetStateAction } from "react";
import {
  ChevronRight,
  CircleAlert,
  CircleCheck,
  CircleSlash,
  FolderOpen,
  Images,
  Library,
  XSmall,
} from "kubai-icons-react/line";
import type { ImportFolder } from "../bindings/ImportFolder";
import type { ImportOptions } from "../bindings/ImportOptions";
import type { ImportOutcome } from "../bindings/ImportOutcome";
import type { ImportReport } from "../bindings/ImportReport";
import type { EagleLibraryCandidate } from "../bindings/EagleLibraryCandidate";
import { describeCommandError } from "../ipc/commandError";
import type { FinishedImport } from "./ImportBar";
import { ChoiceGroup } from "../ui/ChoiceGroup";
import { DialogShell } from "../ui/DialogShell";
import { Disclosure } from "../ui/Disclosure";
import { ObjectSummary } from "../ui/ObjectSummary";
import { ScrollArea } from "../ui/ScrollArea";
import { WarnIcon } from "../ui/WarnIcon";
import type { ToastOptions } from "../ui/Toast";
import { useTranslation } from "react-i18next";
import { i18n } from "../i18n/instance";
import { Tip } from "../ui/Tip";
import { useLingering } from "../ui/useLingering";
import { EmptyState } from "../ui/EmptyState";

export type ImportPlan = { paths: string[]; options: ImportOptions; eagle: boolean; folders?: ImportFolder[] };
type Begin = (paths: string[], fromEagle?: boolean, options?: ImportOptions, fixed?: SaveDestination) => Promise<void>;

function reason(outcome: ImportOutcome): string | null {
  switch (outcome.kind) {
    case "unsupported":
      return i18n.t("importing:result.unsupported");
    case "emptyFile":
      return describeCommandError({ code: "importEmptyFile" });
    case "readFailed":
      return i18n.t("importing:result.readFailed", { error: describeCommandError(outcome.reason) });
    default:
      return null;
  }
}

/** 导入任务的去向。有图放进子文件夹时写明，不说成都在“未归类”或所选文件夹里。 */
export function importOwner(
  task: { libraryName: string; folderName?: string | null },
  report?: ImportReport | null,
): string {
  const t = i18n.getFixedT(null, "importing");
  const folder = report?.subfolders
    ? [task.folderName, t("subfolders")].filter(Boolean).join(" / ")
    : (task.folderName ?? t("unassigned"));
  return t("owner", { library: task.libraryName, folder });
}

type Summary = {
  imported: number;
  merged: number;
  refreshed: number;
  newVersions: number;
  skippedDeleted: string[];
  trashDuplicate: boolean;
  rejected: ImportReport["items"];
  failed: string[];
};

const summaries = new WeakMap<ImportReport, Summary>();

/** 只复用不可变快照的分类数据。失败原因在展开明细时才按当前界面语言翻译。 */
export function summarizeImport(report: ImportReport): Summary {
  const cached = summaries.get(report);
  if (cached) return cached;
  const counts: Summary = {
    imported: 0,
    merged: 0,
    refreshed: 0,
    newVersions: 0,
    skippedDeleted: [],
    trashDuplicate: false,
    rejected: [],
    failed: [],
  };
  let immutable = Object.isFrozen(report) && Object.isFrozen(report.items);
  for (const item of report.items) {
    immutable &&= Object.isFrozen(item) && Object.isFrozen(item.outcome);
    const { kind } = item.outcome;
    switch (kind) {
      case "imported":
      case "merged":
      case "refreshed":
        counts[kind]++;
        break;
      case "newVersion":
        counts.newVersions++;
        break;
      case "skippedDeleted":
        counts.skippedDeleted.push(item.path);
        break;
      case "trashDuplicate":
        counts.trashDuplicate = true;
        break;
      case "readFailed":
      case "emptyFile":
      case "unsupported":
        counts.rejected.push(item);
        if (kind === "readFailed") counts.failed.push(item.path);
        break;
    }
  }
  if (immutable) summaries.set(report, counts);
  return counts;
}

function importResultTitle(report: ImportReport, counts: Summary) {
  if (report.cancelled) return "cancelled";
  if (report.privateSummary || counts.imported + counts.newVersions > 0) return "done";
  if (counts.rejected.length || counts.skippedDeleted.length || counts.trashDuplicate || report.trashDuplicates)
    return "noneImported";
  if (counts.refreshed > 0) return "updated";
  if (counts.merged > 0) return "alreadyInLibrary";
  return "noneImported";
}

/**
 * 导入结束的轻提示（#388）：去向与数字；有要处理的（未导入、删过的图、回收站里的）时带“查看”，打开结果回执卡，
 * 且不自动消失。key 概括内容，用来在数字被收起时原地更新。
 *
 * `folder` 是松手直接放进的文件夹：只新增了图、没有别的要说时，一句话写明张数与去向，并带“撤销”；
 * 有重复、失败或封印项时仍列出明细，“撤销”照样在。
 */
export function importNotice(
  report: ImportReport,
  owner: string | null,
  warnings: readonly string[] = [],
  folder?: string,
): {
  key: string;
  toast: (view: () => void, show?: () => void, undo?: () => void) => Omit<ToastOptions, "onClose">;
} {
  const t = i18n.getFixedT(null, "importing", "result");
  const counts = summarizeImport(report);
  const stats: [string, number, boolean?][] = report.privateSummary
    ? []
    : [
        [t("imported"), counts.imported, true],
        [t("merged"), counts.merged],
        [t("refreshed"), counts.refreshed],
        [t("newVersions"), counts.newVersions],
        [t("eagleMissing"), report.eagleMissing],
      ];
  const shown = stats.filter(([, n, always]) => always || n > 0);
  const result = importResultTitle(report, counts);
  // 任务警告（如标签定义没存进图库）与封印项重复也要能回到回执里处理。
  const review =
    result === "updated" ||
    result === "alreadyInLibrary" ||
    counts.rejected.length > 0 ||
    counts.skippedDeleted.length > 0 ||
    counts.trashDuplicate ||
    report.trashDuplicates ||
    report.sealedDuplicates ||
    warnings.length > 0;
  const landed = counts.imported + counts.merged + counts.refreshed + counts.newVersions > 0;
  // 只有新增：没有取消、要处理的、隐去的，也没有第二个数字。
  const clean = folder !== undefined && !report.cancelled && !report.privateSummary && !review && shown.length === 1;
  const stays = counts.rejected.length > 0 || warnings.length > 0;
  const title = t(result);
  return {
    key: JSON.stringify([title, owner, report.privateSummary, shown, counts.rejected.length, review, warnings, folder]),
    // 没有要处理的、又进来了图：带“打开”，直接去导入的位置看结果。
    toast: (view, show, undo) =>
      clean && counts.imported > 0
        ? {
            title: t("landed", { count: counts.imported, folder }),
            tone: "success",
            action: show && {
              label: t("view"),
              onClick: () => {
                view();
                show();
              },
            },
            undo,
          }
        : {
            title,
            tone: result === "noneImported" ? "alert" : result === "done" || result === "updated" ? "success" : "info",
            timeout: stays ? 0 : undefined,
            description: (
              <>
                {owner && <span className="k-toast-line">{i18n.t("importing:ownerLine", { owner })}</span>}
                <span className="k-toast-stats">
                  {report.privateSummary && <span>{t("private")}</span>}
                  {shown.map(([label, n]) => (
                    <span key={label}>
                      {label} <b>{t("amount", { count: n })}</b>
                    </span>
                  ))}
                  {counts.rejected.length > 0 && (
                    <span className="is-danger">
                      {t("rejected")} <b>{t("amount", { count: counts.rejected.length })}</b>
                    </span>
                  )}
                </span>
                {warnings.map((warning, index) => (
                  <span key={index} className="k-toast-line is-warn">
                    <WarnIcon />
                    {warning}
                  </span>
                ))}
              </>
            ),
            action: review
              ? { label: t("view"), onClick: view }
              : show && !report.cancelled && landed
                ? { label: t("show"), onClick: show }
                : undefined,
            undo: landed || report.privateSummary ? undo : undefined,
          },
  };
}

/** “未导入 N”这一行，点开是这些文件和原因。 */
function RejectedFiles({ items }: { items: ImportReport["items"] }) {
  const { t } = useTranslation("importing", { keyPrefix: "result" });
  const [open, setOpen] = useState(false);
  const list = useId();
  return (
    <>
      <div className="k-task-stats">
        <button
          type="button"
          className="k-task-toggle is-danger"
          aria-expanded={open}
          aria-controls={list}
          onClick={() => setOpen((value) => !value)}
          data-kubai-trigger
        >
          <span>
            {t("rejected")} <b>{t("amount", { count: items.length })}</b>
          </span>
          <ChevronRight size={11} aria-hidden="true" trigger="parent" strokeWidth={2} />
        </button>
      </div>
      <div id={list} className="k-task-more" hidden={!open}>
        {open && (
          <ScrollArea className="k-task-more-area">
            <ul>
              {items.map((item) => (
                <li key={item.path}>
                  <span className="import-report-path">{item.path}</span>
                  <span className="import-report-reason">{reason(item.outcome)}</span>
                </li>
              ))}
            </ul>
          </ScrollArea>
        )}
      </div>
    </>
  );
}

/** 导入结果卡片：新增、已存在与未导入的文件，可只重试读取失败的项。 */
export function ImportResultCard({
  report,
  finished,
  owner,
  taskSwitcher,
  cardNotes,
  busy,
  begin,
  optionsByTask,
  libraryId,
  onOpenTrash,
  onUndo,
  onDismissReport,
}: {
  report: ImportReport;
  finished: FinishedImport | null;
  owner: string | null;
  taskSwitcher?: ReactNode;
  cardNotes?: ReactNode;
  busy: boolean;
  begin: Begin;
  optionsByTask: { current: Map<string, ImportOptions> };
  libraryId: string;
  onOpenTrash?: (libraryId: string) => void;
  onUndo?: (libraryId: string) => void;
  onDismissReport: () => void;
}) {
  const { t } = useTranslation("importing", { keyPrefix: "result" });
  const counts = summarizeImport(report);
  const result = importResultTitle(report, counts);
  // 只有普通文件放进指定文件夹才会登记撤销批次，选了文件夹的不登记。封印项沿用轻提示的粗略判断。
  const target = finished?.destination;
  const canUndo =
    onUndo &&
    target?.folderId &&
    !report.fromEagle &&
    !report.folders &&
    (report.privateSummary || counts.imported + counts.merged > 0);
  const Icon = result === "cancelled" ? CircleSlash : result === "noneImported" ? CircleAlert : CircleCheck;
  return (
    <section className="k-task" aria-label={t("label")}>
      <div className="k-task-top">
        <Icon
          size={16}
          className={result === "noneImported" ? "k-task-icon is-error" : "k-task-icon"}
          aria-hidden="true"
          trigger="none"
          strokeWidth={1.75}
        />
        <b>{t(result)}</b>
        <button
          type="button"
          className="k-icon-btn is-sm"
          aria-label={t("close")}
          onClick={onDismissReport}
          data-kubai-trigger
        >
          <XSmall size={14} aria-hidden="true" trigger="parent" strokeWidth={1.75} />
        </button>
      </div>
      {owner && <p className="k-task-sub">{i18n.t("importing:ownerLine", { owner })}</p>}
      {taskSwitcher}
      {report.privateSummary ? (
        <p className="k-task-sub">{t("private")}</p>
      ) : (
        <p className="k-task-stats">
          <span>
            {t("imported")} <b>{t("amount", { count: counts.imported })}</b>
          </span>
          {(
            [
              ["merged", counts.merged, "mergedHint"],
              ["refreshed", counts.refreshed, "refreshedHint"],
              ["newVersions", counts.newVersions, "newVersionsHint"],
              ["eagleMissing", report.eagleMissing, "eagleMissingHint"],
            ] as const
          ).map(
            ([key, count, hint]) =>
              count > 0 && (
                <Tip key={key} label={t(hint)} side="top">
                  <span>
                    {t(key)} <b>{t("amount", { count })}</b>
                  </span>
                </Tip>
              ),
          )}
        </p>
      )}
      {counts.rejected.length > 0 && <RejectedFiles key={finished?.taskId} items={counts.rejected} />}
      {cardNotes}
      {counts.skippedDeleted.length > 0 && (
        <p className="k-task-sub">
          {t("skippedDeleted")}
          <button
            type="button"
            className="k-link"
            disabled={busy}
            onClick={() => void begin(counts.skippedDeleted, true, undefined, finished?.destination)}
          >
            {t("importAnyway")}
          </button>
        </p>
      )}
      {(counts.trashDuplicate || report.trashDuplicates) && (
        <p className="k-task-sub">
          {t("inTrash")}
          {onOpenTrash && (
            <button type="button" className="k-link" onClick={() => onOpenTrash?.(finished?.libraryId ?? libraryId)}>
              {t("openTrash")}
            </button>
          )}
        </p>
      )}
      {(canUndo || counts.failed.length > 0) && (
        <div className="k-task-acts">
          {canUndo && (
            <button type="button" className="k-btn is-sm is-quiet" onClick={() => onUndo(target.libraryId)}>
              <span className="k-label">{i18n.t("shell:toast.undo")}</span>
            </button>
          )}
          {counts.failed.length > 0 && (
            <button
              type="button"
              className="k-btn is-sm"
              aria-label={t("retryLabel", { count: counts.failed.length })}
              disabled={busy}
              onClick={() =>
                void begin(
                  counts.failed,
                  false,
                  finished ? optionsByTask.current.get(finished.taskId) : undefined,
                  finished?.destination,
                )
              }
            >
              <span className="k-label">{t("retry")}</span>
            </button>
          )}
        </div>
      )}
    </section>
  );
}

/** 导入前的确认对话框：来源、保存位置，Eagle 另问删过的图。 */
export function ImportPlanDialog({
  plan: current,
  setPlan,
  preparing,
  receiptsBusy,
  destinationReady,
  startPlan,
  picker,
}: {
  plan: ImportPlan | null;
  setPlan: Dispatch<SetStateAction<ImportPlan | null>>;
  preparing: boolean;
  receiptsBusy: boolean;
  destinationReady: boolean;
  startPlan: () => Promise<void>;
  picker?: ReactNode;
}) {
  const { t } = useTranslation("importing", { keyPrefix: "plan" });
  // 关闭动画期间内容留着，缩回按钮的是整个对话框而不是空壳。
  const plan = useLingering(current);
  return (
    <DialogShell
      open={current !== null}
      purpose="form"
      busy={preparing}
      autoHeight
      title={plan?.eagle ? t("eagleTitle") : t("title")}
      onOpenChange={(open) => {
        if (!open && !preparing) setPlan(null);
      }}
      // Eagle 导入有三步（选库、确认、标签），三步同宽。
      className={plan?.eagle ? "k-import-dialog is-wide" : "k-import-dialog"}
      footer={
        plan ? (
          <>
            <span className="k-grow" />
            <button type="button" className="k-btn is-quiet" disabled={preparing} onClick={() => setPlan(null)}>
              <span className="k-label">{t("cancel")}</span>
            </button>
            <button
              type="button"
              className="k-btn is-primary"
              disabled={preparing || receiptsBusy || !destinationReady}
              onClick={() => void startPlan()}
            >
              <span className="k-label">{t("start")}</span>
            </button>
          </>
        ) : undefined
      }
    >
      {/* Popup 留在 Root 下，只让内容随状态出现：卸下 Popup 会让关闭动画等不到结束，遮罩留下盖住窗口（#98 本机 r12）。 */}
      {plan && (
        <>
          <ObjectSummary
            compact
            icon={
              plan.eagle ? (
                <Library size={18} trigger="none" strokeWidth={1.75} />
              ) : (
                <Images size={18} trigger="none" strokeWidth={1.75} />
              )
            }
            title={plan.paths.length === 1 ? baseName(plan.paths[0]) : t("paths", { count: plan.paths.length })}
          >
            <Disclosure label={t("from")} className="k-task-more">
              <ScrollArea className="k-task-more-area">
                <ul>
                  {plan.paths.map((path) => (
                    <li key={path}>
                      <span className="import-report-path">{path}</span>
                    </li>
                  ))}
                </ul>
              </ScrollArea>
            </Disclosure>
          </ObjectSummary>
          {picker}
          {plan.eagle && (
            <fieldset className="k-fieldset" disabled={preparing || receiptsBusy}>
              <legend className="k-section-label">{t("deleted")}</legend>
              <ChoiceGroup
                value={plan.options.eagleDeletedContent}
                options={[
                  { value: "skipDeleted", title: t("skipDeleted"), description: t("skipDeletedHint") },
                  { value: "allowThisImport", title: t("allowThisImport"), description: t("allowThisImportHint") },
                ]}
                onChange={(eagleDeletedContent) =>
                  setPlan({ ...plan, options: { ...plan.options, eagleDeletedContent } })
                }
              />
            </fieldset>
          )}
        </>
      )}
    </DialogShell>
  );
}

/** 找到的 Eagle 库，或手动选择。 */
export function EagleLibrariesDialog({
  eagleLibraries: current,
  setEagleLibraries,
  busy,
  begin,
  importFolder,
}: {
  eagleLibraries: EagleLibraryCandidate[] | null;
  setEagleLibraries: Dispatch<SetStateAction<EagleLibraryCandidate[] | null>>;
  busy: boolean;
  begin: Begin;
  importFolder: (fromEagle?: boolean) => Promise<void>;
}) {
  const { t } = useTranslation("importing", { keyPrefix: "eagle" });
  const eagleLibraries = useLingering(current);
  return (
    <DialogShell
      open={current !== null}
      purpose="form"
      autoHeight
      title={t("title")}
      onOpenChange={(open) => {
        if (!open) setEagleLibraries(null);
      }}
      className="k-import-dialog is-wide"
      footer={
        eagleLibraries ? (
          <>
            <button
              type="button"
              className="k-btn"
              disabled={busy}
              onClick={() => {
                setEagleLibraries(null);
                void importFolder(true);
              }}
              data-kubai-trigger
            >
              <FolderOpen size={14} aria-hidden="true" trigger="parent" strokeWidth={1.75} />
              <span className="k-label">{t("manual")}</span>
            </button>
            <span className="k-grow" />
            <button type="button" className="k-btn is-quiet" onClick={() => setEagleLibraries(null)}>
              <span className="k-label">{t("cancel")}</span>
            </button>
          </>
        ) : undefined
      }
    >
      {eagleLibraries &&
        (eagleLibraries.length ? (
          <ul className="k-list k-tray" aria-label={t("found")}>
            {eagleLibraries.map((candidate) => (
              <li key={candidate.path} className="k-list-row">
                <span className="k-list-icon" aria-hidden="true">
                  <Library size={16} trigger="none" strokeWidth={1.75} />
                </span>
                <div className="k-list-text">
                  <div className="k-list-title">{candidate.name}</div>
                  <Tip label={candidate.path} align="start">
                    <p className="k-list-desc k-parts">
                      <span>{t("items", { count: candidate.items })}</span>
                      {candidate.version && <span>{t("version", { version: candidate.version })}</span>}
                      <span>{candidate.path}</span>
                    </p>
                  </Tip>
                </div>
                <div className="k-list-end">
                  <button
                    type="button"
                    className="k-btn is-sm"
                    aria-label={t("importLabel", { name: candidate.name })}
                    disabled={busy}
                    onClick={() => {
                      setEagleLibraries(null);
                      void begin([candidate.path], true);
                    }}
                  >
                    <span className="k-label">{t("import")}</span>
                  </button>
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <EmptyState size="list" role="status" title={t("none")} />
        ))}
    </DialogShell>
  );
}

const baseName = (path: string) => path.split(/[\\/]/).filter(Boolean).at(-1) ?? path;
