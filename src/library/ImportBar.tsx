import { SealedImportPreview } from "./SealedImportPreview";
import type { SaveDestination } from "../bindings/SaveDestination";
import { useEffect, useEffectEvent, useImperativeHandle, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { formatNumber, percentOf } from "../i18n/format";
import { useToast } from "../ui/Toast";
import { FileDragTracker } from "./fileDrag";
import { ScrollArea } from "../ui/ScrollArea";
import { Download } from "kubai-icons-react/line";
import { SealLock } from "../ui/SealLock";
import type { ImportFolder } from "../bindings/ImportFolder";
import type { ImportOptions } from "../bindings/ImportOptions";
import type { EagleLibraryCandidate } from "../bindings/EagleLibraryCandidate";
import { EagleTagStep } from "./EagleTagStep";
import type { EagleLocationChoice } from "../bindings/EagleLocationChoice";
import type { EagleRelocation } from "../bindings/EagleRelocation";
import {
  cancelImport,
  confirmEagleLocation,
  discoverEagleLibraries,
  importBackups,
  importContainsEagle,
  onFileDrop,
  pickFiles,
  pickFolder,
  startImport,
  type DropPrefill,
  type FileDrop,
} from "../ipc";
import {
  EagleLibrariesDialog,
  ImportPlanDialog,
  ImportResultCard,
  importOwner,
  type ImportPlan,
} from "./ImportBarParts";
import { BackupCards, RelocationCard } from "./ImportCards";
import type { Props } from "./importBarTypes";
export type { FinishedImport, ImportActions, RunningImport } from "./importBarTypes";
import { chooseSharePackage, openPackages } from "../backup/kinshokoFile";
import { useImportNotices } from "./useImportNotices";
import { useImportUndo } from "./useImportUndo";
import { useImportRecovery } from "./useImportRecovery";
import { errorText } from "../ipc/commandError";

/**
 * 导入（#98）：选择文件或文件夹，或把它们拖进主窗口；先在对话框里选图库和文件夹（Eagle 另问删过的图）。
 * 拖着图片松手时指明了普通文件夹（正在看的或侧栏里指着的），就直接放进去，不再问。
 * 进度是右下角的卡片，可取消或后台进行。结束、出错、上次中断与封印项重复走轻提示（#388）；结束的提示带“查看”，
 * 打开结果回执卡：列出没有进来的文件并可只重试读取失败的项。
 */
export function ImportBar({
  previewContextKey,
  inTrash = false,
  enabled,
  libraryId,
  libraryName,
  destination,
  destinationReady = true,
  viewedFolder = null,
  filtered = false,
  folderAt,
  running,
  receiptsBusy = running !== null,
  finished,
  completions,
  onStarted,
  onRetryDestination,
  onDismissReport,
  onOpenTrash,
  onShowDestination,
  actionsRef,
  onBusyChange,
  picker,
  taskSwitcher,
  cardNotes,
  ownerLabel,
  warnings,
  onSelectTask,
}: Props) {
  const { t } = useTranslation("importing");
  /** “后台进行”收起的进度卡（按任务 id）；新任务或从导入菜单“查看导入任务”时重新显示。 */
  const [background, setBackground] = useState<string | null>(null);
  const report = finished?.report ?? null;
  const contextKey = previewContextKey ?? libraryId;
  const [preview, setPreview] = useState<{ taskId: string; contextKey: string } | null>(null);
  // 换了任务、预览范围或可用状态就收起预览；在渲染中比较，这一帧就不显示旧的预览。
  const previewScope = JSON.stringify([finished?.taskId, contextKey, enabled]);
  const [previewFor, setPreviewFor] = useState(previewScope);
  if (previewFor !== previewScope) {
    setPreviewFor(previewScope);
    setPreview(null);
  }
  /** 正拖着能接收的文件；件数可能读不到。 */
  const [hovering, setHovering] = useState<{ count?: number } | null>(null);
  const { recovery, dismiss: dismissRecovery } = useImportRecovery();
  const [eagleLibraries, setEagleLibraries] = useState<EagleLibraryCandidate[] | null>(null);
  const [lookingForEagle, setLookingForEagle] = useState(false);
  const toast = useToast();
  const [preparing, setPreparing] = useState(false);
  const [plan, setPlan] = useState<ImportPlan | null>(null);
  const optionsByTask = useRef(new Map<string, ImportOptions>());
  const occupied = receiptsBusy || plan !== null;
  const busy = occupied || preparing;
  const allowNew = enabled && !inTrash && !occupied;
  if (hovering && (!allowNew || preparing)) setHovering(null);
  /**
   * 从 Eagle 迁入的任务 id；它结束后进入“标签的外部对应”一步。结束事件可能先于启动命令的
   * 响应到达，所以按 task id 把来源与终态对上，哪个先到都只打开一次（#77 UI-E）。
   */
  const [eagleTasks, setEagleTasks] = useState<ReadonlySet<string>>(() => new Set());
  /** 松手后没有再问就开始的任务 id：它们结束时的提示能撤销。 */
  const [directTasks, setDirectTasks] = useState<ReadonlySet<string>>(() => new Set());
  const stepShown = useRef(new Set<string>());
  const [tagStep, setTagStep] = useState(false);
  // 已确认过的搬家提议，不再重复询问。
  const [confirmed, setConfirmed] = useState<string[]>([]);
  // 选中的路径里认出的备份：不当散图导入，等画师选恢复到哪里。
  const [backups, setBackups] = useState<string[]>([]);
  // 异步选取和预检都读已提交的界面状态。回执重试只要求工作区仍在且可用（ADR-0016）。
  const latest = useRef<{ enabled: boolean; allowNew: boolean } | null>(null);
  useLayoutEffect(() => {
    latest.current = { enabled, allowNew };
    return () => {
      latest.current = null;
    };
  }, [enabled, allowNew]);
  // 两份路径可能在下次渲染前一起返回，拿到路径时立即占用预检。
  const inspecting = useRef<object | null>(null);
  const canContinue = () => latest.current?.allowNew === true;
  const canRequest = () => canContinue() && inspecting.current === null;
  const reportInspectionError = (error: unknown) => toast.error(t("failed.inspect", { error: errorText(error) }));

  const start = async (
    paths: string[],
    fromEagle = false,
    options?: ImportOptions,
    fixed?: SaveDestination,
    direct = false,
    folders?: ImportFolder[],
  ) => {
    if (!latest.current?.enabled || !paths.length) return;
    try {
      setTagStep(false);
      const taskId = await startImport(
        fixed?.libraryId ?? libraryId,
        paths,
        options,
        fixed ?? destination ?? undefined,
        folders,
      );
      if (!latest.current) return;
      if (options) optionsByTask.current.set(taskId, options);
      if (fromEagle) setEagleTasks((tasks) => new Set(tasks).add(taskId));
      if (direct) setDirectTasks((tasks) => new Set(tasks).add(taskId));
      onStarted(taskId, fixed ?? destination ?? { libraryId, folderId: null });
      setPlan(null);
      setEagleLibraries(null);
    } catch (error) {
      if (latest.current) toast.error(t("failed.start", { error: errorText(error) }));
    }
  };
  // 手选、拖入、恢复中断与失败重试都经过同一只读预检；取消选择不会启动任务或写入来源。
  // folders：重试时原来那次所选的文件夹。direct：松手时已指明文件夹。来源里有 Eagle 库或备份时仍要画师决定，照常打开对话框。
  const begin = async (
    origin: "new" | "retry",
    paths: string[],
    fromEagle = false,
    options?: ImportOptions,
    fixed?: SaveDestination,
    direct = false,
    folders?: ImportFolder[],
  ) => {
    if (!paths.length || !(origin === "new" ? canRequest() : latest.current?.enabled)) return;
    // 中断提示的“重新导入”可以接手。旧预检返回后不能覆盖计划，也不能替它解除忙态。
    const request = {};
    inspecting.current = request;
    const allowed = () =>
      inspecting.current === request && (origin === "new" ? canContinue() : latest.current?.enabled === true);
    setPreparing(true);
    try {
      const found = fromEagle ? [] : await importBackups(paths);
      if (!allowed()) return;
      // Kinshoko 文件（备份文件、图库文件）按根清单打开各自的对话框，不当散图导入；
      // 旧格式的备份文件夹与压缩包仍用询问卡。
      const oldBackups = await openPackages(found, reportInspectionError, allowed);
      if (!allowed()) return;
      if (oldBackups.length) setBackups((shown) => [...shown, ...oldBackups.filter((path) => !shown.includes(path))]);
      const images = paths.filter((path) => !found.includes(path));
      if (!images.length) return;
      const isEagle = fromEagle || (await importContainsEagle(images));
      if (!allowed()) return;
      if (direct && !isEagle && !found.length) {
        await start(images, false, { eagleDeletedContent: "skipDeleted" }, fixed, true);
      } else if (isEagle || destination !== undefined) {
        if (fixed) onRetryDestination?.(fixed);
        setPlan({ paths: images, options: options ?? { eagleDeletedContent: "skipDeleted" }, eagle: isEagle, folders });
      } else {
        await start(images, false, options, fixed, false, folders);
      }
    } catch (error) {
      if (allowed()) reportInspectionError(error);
    } finally {
      if (inspecting.current === request) {
        inspecting.current = null;
        if (latest.current) setPreparing(false);
      }
    }
  };
  const startPlan = async () => {
    if (!plan || receiptsBusy || preparing || !destinationReady) return;
    setPreparing(true);
    await start(plan.paths, plan.eagle, plan.options, destination ?? undefined, false, plan.folders);
    if (latest.current) setPreparing(false);
  };
  /** 打开系统的选择窗口。打不开时报告；等待期间切走了就不报。 */
  const choose = async (pick: () => Promise<string[]>, fromEagle = false) => {
    let paths: string[];
    try {
      paths = await pick();
    } catch (error) {
      if (canRequest()) reportInspectionError(error);
      return;
    }
    await begin("new", paths, fromEagle);
  };
  const importFiles = () => choose(pickFiles);
  const importFolder = (fromEagle = false) =>
    choose(async () => {
      const folder = await pickFolder();
      return folder ? [folder] : [];
    }, fromEagle);

  useImperativeHandle(actionsRef, () => ({
    files: () => {
      if (canRequest()) void importFiles();
    },
    folder: () => {
      if (canRequest()) void importFolder();
    },
    eagle: () => {
      if (canRequest() && !lookingForEagle) void findEagle();
    },
    sharePackage: () => {
      if (!canRequest()) return;
      void chooseSharePackage(canRequest).catch((error) => {
        if (canRequest()) reportInspectionError(error);
      });
    },
    paths: (paths) => {
      void begin("new", paths);
    },
    showTasks: () => {
      setBackground(null);
      setReceipt(true);
    },
  }));
  useEffect(() => {
    onBusyChange?.(busy, lookingForEagle);
  }, [busy, lookingForEagle, onBusyChange]);

  const finishedTask = finished?.taskId ?? null;
  const detectedEagle = finished?.report.fromEagle ?? false;
  useEffect(() => {
    if (
      finishedTask === null ||
      (!detectedEagle && !eagleTasks.has(finishedTask)) ||
      stepShown.current.has(finishedTask)
    )
      return;
    stepShown.current.add(finishedTask);
    setTagStep(true);
  }, [finishedTask, detectedEagle, eagleTasks]);
  const findEagle = async () => {
    setLookingForEagle(true);
    try {
      const found = await discoverEagleLibraries();
      if (canRequest()) setEagleLibraries(found);
    } catch (error) {
      if (canRequest()) toast.error(t("failed.findEagle", { error: errorText(error) }));
    } finally {
      if (latest.current) setLookingForEagle(false);
    }
  };

  // 回收站只接收拖放提示。进出回收站或切页要作废旧回信，切换普通文件夹则保留。
  const inView = (target: SaveDestination) =>
    viewedFolder?.libraryId === target.libraryId && viewedFolder.folderId === target.folderId;
  const dropPrefill = useEffectEvent((): DropPrefill | undefined =>
    destinationReady && destination ? { destination, direct: inView(destination) } : undefined,
  );
  // 连拖两批，第一批已打开导入计划时，第二批的回信只提示忙，不接收路径。
  const onBlockedReply = useEffectEvent(() => {
    if (plan && !inTrash) toast.show({ title: t("drop.busy") });
  });
  const handleDrop = useEffectEvent((drop: FileDrop) => {
    if (!latest.current?.enabled) return;
    switch (drop.kind) {
      case "error":
        setHovering(null);
        toast.error(t("failed.drop", { error: errorText(drop.error) }));
        break;
      case "enter":
        setHovering(canRequest() ? { count: drop.count } : null);
        break;
      case "drop":
        setHovering(null);
        if (inTrash) toast.show({ title: t("drop.inTrash") });
        // 正在导入时拖进来的不排队：说一声，免得松手后什么都没发生。
        else if (!canRequest()) toast.show({ title: t("drop.busy") });
        else void begin("new", drop.paths, false, undefined, drop.destination, drop.direct);
        break;
      case "leave":
        setHovering(null);
        break;
    }
  });
  useLayoutEffect(() => {
    if (!enabled) return;
    const owner = new AbortController();
    void onFileDrop(handleDrop, owner, inTrash ? undefined : dropPrefill, onBlockedReply);
    return () => owner.abort();
  }, [enabled, inTrash]);

  const { done = 0, total = 0 } = running?.progress ?? {};
  const relocations = (report?.eagleRelocations ?? []).filter((r) => !confirmed.includes(r.to));
  const confirm = async (relocation: EagleRelocation, choice: EagleLocationChoice) => {
    try {
      await confirmEagleLocation(finished?.libraryId ?? libraryId, relocation.to, choice);
      if (!latest.current) return;
      setConfirmed((done) => [...done, relocation.to]);
      await begin(
        "retry",
        [relocation.to],
        true,
        finished ? optionsByTask.current.get(finished.taskId) : undefined,
        finished?.destination,
      );
    } catch (error) {
      if (latest.current) toast.error(t("failed.confirmEagle", { error: errorText(error) }));
    }
  };
  const dismissBackup = (path: string) => setBackups((shown) => shown.filter((p) => p !== path));
  const reimport = (paths: string[], library: string) =>
    begin(
      "retry",
      paths,
      false,
      { eagleDeletedContent: "skipDeleted", recoveryRetry: true },
      {
        libraryId: library,
        folderId: null,
      },
    );

  const minimized = running !== null && background === (running.taskId ?? "");
  const owner =
    ownerLabel ??
    (finished?.libraryName
      ? importOwner({ libraryName: finished.libraryName, folderName: finished.folderName }, finished.report)
      : running?.libraryName
        ? importOwner({ libraryName: running.libraryName, folderName: running.folderName })
        : null);
  // 扫描阶段总数还是 0，进度条停在 0；数到的比总数多时也不超过 100%。
  const percent = percentOf(done, total);
  const sealed = report?.sealedDuplicates && finished;

  const { undo, unavailable } = useImportUndo(onDismissReport);
  const { receiptOpen, setReceipt, closeReceipt } = useImportNotices({
    finished,
    completions,
    owner,
    warnings,
    onSelectTask,
    onShowDestination,
    directTasks,
    // 图就落在眼前时不用再去看；加了查找条件或停在别的页时不一定看得到。
    inView: (target) => enabled && !filtered && inView(target),
    undo,
    recovery,
    dismissRecovery,
    reimport: (paths, library) => void reimport(paths, library),
    sealedTask: sealed ? sealed.taskId : null,
    showSealed: (taskId) => setPreview({ taskId, contextKey }),
  });

  const cards = (
    <>
      <BackupCards paths={backups} onDone={dismissBackup} />
      {relocations.map((relocation) => (
        <RelocationCard
          key={relocation.to}
          relocation={relocation}
          busy={busy}
          onConfirm={(choice) => void confirm(relocation, choice)}
        />
      ))}
      {running && !minimized && (
        <section className="k-task" aria-label={t("progress.label")}>
          <div className="k-task-top">
            <Download size={16} className="k-task-icon" aria-hidden="true" trigger="none" strokeWidth={1.75} />
            <b>{t("progress.title")}</b>
            <span className="k-task-count tabular">
              {formatNumber(done)} / {formatNumber(total)}
            </span>
          </div>
          {owner && <p className="k-task-sub">{t("ownerLine", { owner })}</p>}
          {taskSwitcher}
          <progress
            className="k-task-progress"
            max={Math.max(total, 1)}
            value={Math.min(done, Math.max(total, 1))}
            aria-label={t("progress.label")}
            aria-valuemin={0}
            aria-valuemax={total}
            aria-valuenow={Math.min(done, total)}
            style={{ ["--p" as string]: `${percent}%` }}
          />
          {cardNotes}
          <div className="k-task-acts">
            <button
              type="button"
              className="k-btn is-sm"
              aria-label={t("progress.cancelLabel")}
              disabled={!running.taskId || running.finalizing}
              onClick={() =>
                running.taskId &&
                cancelImport(running.libraryId ?? libraryId, running.taskId).catch(
                  (e) => latest.current && toast.error(t("failed.cancel", { error: errorText(e) })),
                )
              }
            >
              <span className="k-label">{t("progress.cancel")}</span>
            </button>
            <button type="button" className="k-btn is-sm is-quiet" onClick={() => setBackground(running.taskId ?? "")}>
              <span className="k-label">{t("progress.background")}</span>
            </button>
          </div>
        </section>
      )}
      {report && receiptOpen && (
        <ImportResultCard
          report={report}
          finished={finished}
          owner={owner}
          taskSwitcher={taskSwitcher}
          cardNotes={cardNotes}
          busy={busy}
          begin={(paths, eagle, options, fixed) =>
            // 失败的文件回到原来的子文件夹。
            begin("retry", paths, eagle, options, fixed, false, report.folders)
          }
          optionsByTask={optionsByTask}
          libraryId={libraryId}
          onOpenTrash={onOpenTrash}
          onUndo={
            finished &&
            !unavailable.has(finished.taskId) &&
            !completions?.some((entry) => entry.taskId === finished.taskId && !entry.settled)
              ? (ownerId) => {
                  // 从菜单打开时原提示可能还在。收起它，保留卡片直到撤销全部成功。
                  closeReceipt(finished.taskId);
                  setReceipt(true);
                  undo(ownerId, finished.taskId);
                }
              : undefined
          }
          onDismissReport={() => {
            closeReceipt(finished?.taskId);
            onDismissReport();
          }}
        />
      )}
      {sealed && receiptOpen && (
        <section className="k-task is-row sealed-import-prompt" aria-label={t("sealed.label")}>
          {/* #78 规定的原文：不点名内容类别，不给数量。 */}
          <SealLock size={10} />
          <span className="k-grow">{t("sealed.prompt")}</span>
          <button
            type="button"
            className="k-btn is-sm"
            aria-label={t("sealed.expandLabel")}
            onClick={() => setPreview({ taskId: sealed.taskId, contextKey })}
          >
            <span className="k-label">{t("sealed.expand")}</span>
          </button>
        </section>
      )}
    </>
  );

  return (
    <div className="import-bar">
      {/* 右下角的进度与结果卡片挂在 body 上。 */}
      {createPortal(
        <ScrollArea lane="menu" className="k-task-cards">
          <div className="k-task-cards-list">{cards}</div>
        </ScrollArea>,
        document.body,
      )}
      <ImportPlanDialog
        plan={plan}
        setPlan={setPlan}
        preparing={preparing}
        receiptsBusy={receiptsBusy}
        destinationReady={destinationReady}
        startPlan={startPlan}
        picker={picker}
      />
      <EagleLibrariesDialog
        eagleLibraries={eagleLibraries}
        setEagleLibraries={setEagleLibraries}
        busy={busy}
        begin={(paths, eagle) => begin("new", paths, eagle)}
        importFolder={importFolder}
      />
      {hovering && (
        <FileDragTracker
          count={hovering.count}
          viewed={viewedFolder}
          library={destinationReady && destination ? libraryName : null}
          folderAt={folderAt}
        />
      )}
      {finished && preview?.taskId === finished.taskId && preview.contextKey === contextKey && enabled && (
        <SealedImportPreview
          key={finished.taskId}
          libraryId={finished.libraryId ?? libraryId}
          taskId={finished.taskId}
          onClose={() => setPreview(null)}
        />
      )}
      <EagleTagStep open={tagStep} libraryId={finished?.libraryId ?? libraryId} onClose={() => setTagStep(false)} />
    </div>
  );
}
