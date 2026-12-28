import { isTrashScope } from "../library/trashScope";
import { useCallback, useImperativeHandle, useRef, useState, type ComponentProps, type Ref } from "react";
import { ImportBar, type ImportActions } from "./ImportBar";
import { usePersistentToast } from "../ui/Toast";
import { ImportButton } from "../ui/ImportButton";
import type { WorkspaceScope } from "../bindings/WorkspaceScope";
import { stageClipboardImport } from "../ipc";
import { destinationAvailable, folderChoices, SaveDestinationPicker, useSaveDestination } from "./SaveDestination";
import { importPrefill } from "./savePrefill";
import type { SaveDestination } from "../bindings/SaveDestination";
import type { DropFolder } from "./fileDrag";
import { folderPath } from "./WorkspacePaneRows";
import { Select } from "../ui/Select";
import { WarnIcon } from "../ui/WarnIcon";
import { useTranslation } from "react-i18next";
import { describeCommandError } from "../ipc/commandError";
import { useBackendMirror } from "../ipc/useBackendMirror";
import { smartFoldersMirror } from "../state/smartFolders";
import { useImportReceipts } from "./useImportReceipts";
import { importPhase } from "./importReceipts";
import { useEagleReconversion } from "./useEagleReconversion";

/**
 * 顶栏的导入按钮（#98）：点开菜单选图片、文件夹、Eagle 或图库文件；选好后在对话框里确认图库和文件夹，
 * 进度与结果回执是右下角的卡片。任务回执带着自己的保存目标，跨浏览范围的变化保留。
 */
/**
 * 从别处（图片墙右键菜单）开始导入的入口。clipboard：把剪贴板里的图片暂存成文件，再走同一导入流程
 * （保存位置照常选择）；剪贴板没有图片或正在导入时 reject 中文原因（#105）。
 */
export type ImportControl = {
  files: () => void;
  folder: () => void;
  eagle: () => void;
  sharePackage: () => void;
  clipboard: () => Promise<void>;
};

export function ImportMenu({
  control,
  ...p
}: Omit<
  ComponentProps<typeof ImportBar>,
  | "libraryId"
  | "libraryName"
  | "receiptsBusy"
  | "running"
  | "finished"
  | "completions"
  | "onStarted"
  | "onDismissReport"
  | "viewedFolder"
  | "folderAt"
> & {
  scope?: WorkspaceScope;
  control?: Ref<ImportControl>;
}) {
  const receipts = useImportReceipts();
  const { tasks, task, running, finished, completions, readProblem, problem } = receipts;
  useEagleReconversion(completions);
  const { t } = useTranslation("importing");
  usePersistentToast(readProblem ? { title: t("tasks"), description: readProblem, tone: "error" } : null);
  const context = useSaveDestination();
  const actions = useRef<ImportActions>(null);
  const [busy, setBusy] = useState({ busy: false, eagle: false });
  // 这一次导入在对话框里选的位置；没动过时跟着预填（ADR-0016）。只有画师亲手选的才写进记忆，
  // 动作本身指出的位置和失败重试带回的目标只用这一次。
  const [picked, setPicked] = useState<SaveDestination | null | undefined>(undefined);
  const handPicked = useRef(false);
  // 在智能文件夹里导入：预填查找范围落到的普通文件夹。还没读到时不预填（不能开始），免得先放进未归类；
  // 读不到时按未归类，原因由侧栏报。画师已经选了位置就不等它。
  const smart = p.scope?.kind === "smartFolder" ? p.scope : null;
  const smartFolders = useBackendMirror(smartFoldersMirror, smart?.libraryId ?? "", smart !== null);
  const locating = smart !== null && smartFolders.value === null && smartFolders.error === null;
  const prefill = locating
    ? null
    : importPrefill(
        p.scope,
        context.memory.importDestination,
        context.providers,
        smartFolders.error === null ? smartFolders.value?.find((row) => row.id === smart?.id)?.scopeBase : undefined,
      );
  const destination = picked !== undefined ? picked : prefill;
  const onBusyChange = useCallback((busy: boolean, eagle: boolean) => {
    setBusy((previous) => (previous.busy === busy && previous.eagle === eagle ? previous : { busy, eagle }));
    if (!busy) {
      setPicked(undefined);
      handPicked.current = false;
    }
  }, []);
  // 结束事件可能先于启动响应或轮询到达。只排除已收到终态的占位记录，
  // 不能因为选中了旧回执就忽略其他任务，后端标明正在收尾的也仍然占用。
  const [ended, setEnded] = useState<ReadonlySet<string>>(() => new Set());
  const completion = completions.find((entry) => !entry.settled);
  if (receipts.busy && completion && !ended.has(completion.taskId)) setEnded(new Set(ended).add(completion.taskId));
  if (!receipts.busy && ended.size) setEnded(new Set());
  // 没有任何回执时，进度事件可能是预检期间收到的第一条任务消息。
  const active = receipts.busy
    ? ended.size === 0 || tasks.some((entry) => entry.finishing || (!entry.report && !ended.has(entry.taskId)))
    : !task && running !== null;
  const library = context.providers.find((provider) => provider.registration.library.id === destination?.libraryId)
    ?.registration.library;
  const folderAt = (at: SaveDestination): DropFolder | null => {
    const provider = context.providers.find((provider) => provider.registration.library.id === at.libraryId);
    const path = at.folderId === null ? null : folderPath(provider?.sidebar?.folders ?? [], at.folderId);
    if (!provider || !path || at.folderId === null) return null;
    return { libraryId: at.libraryId, folderId: at.folderId, library: provider.registration.library.name, path };
  };
  // 正在看的普通文件夹。智能文件夹只是查找条件，不算明确的位置，照常再问。
  const viewed =
    p.scope?.kind === "library" && (p.scope.scope.kind === "folder" || p.scope.scope.kind === "folderTree")
      ? folderAt({ libraryId: p.scope.libraryId, folderId: p.scope.scope.id })
      : null;
  // 菜单、图片墙和快捷键共用导入栏的入口，由它在路径返回和预检期间复核能否发起新导入。
  const via = (action: "files" | "folder" | "eagle" | "sharePackage") => () => {
    actions.current?.[action]();
  };
  const inTrash = isTrashScope(p.scope);
  const canStart = p.enabled && !inTrash;
  const clipboard = async () => {
    if (!canStart) return;
    if (busy.busy || active) throw { code: "message", message: t("busyClipboard") };
    const path = await stageClipboardImport();
    actions.current?.paths([path]);
  };
  useImperativeHandle(control, () => ({
    files: via("files"),
    folder: via("folder"),
    eagle: via("eagle"),
    sharePackage: via("sharePackage"),
    clipboard,
  }));
  const warnings = task?.warnings.map(describeCommandError);
  const notes = (
    <>
      {problem && (
        <p className="k-task-sub is-danger" role="alert">
          {problem}
        </p>
      )}
      {running?.finalizing && (
        <p className="k-task-sub" role="status">
          {t("finishing")}
        </p>
      )}
      {warnings?.map((warning, index) => (
        <p className="k-task-sub is-warn" role="alert" key={index}>
          <WarnIcon />
          {warning}
        </p>
      ))}
    </>
  );
  const switcher =
    tasks.length > 1 ? (
      <div className="k-task-switch">
        {t("tasks")}
        <Select
          label={t("tasks")}
          value={task?.taskId ?? ""}
          onChange={receipts.select}
          options={tasks.map((entry) => ({
            value: entry.taskId,
            label: t("taskOption", {
              owner: t("owner", { library: entry.libraryName, folder: entry.folderName ?? t("unassigned") }),
              state: t(importPhase(entry) === "finished" ? "taskFinished" : "taskRunning"),
            }),
          }))}
        />
      </div>
    ) : null;
  return (
    <div className="import-menu">
      <ImportButton
        busy={busy.busy || active}
        eagleBusy={busy.eagle}
        canStart={canStart}
        onFiles={via("files")}
        onFolder={via("folder")}
        onEagle={via("eagle")}
        onSharePackage={via("sharePackage")}
        onShowTasks={tasks.length > 0 || running || finished ? () => actions.current?.showTasks() : undefined}
      />
      <ImportBar
        {...p}
        actionsRef={actions}
        onBusyChange={onBusyChange}
        inTrash={inTrash}
        previewContextKey={context.providers.map((provider) => provider.registration.library.id).join("/")}
        libraryId={destination?.libraryId ?? ""}
        libraryName={library?.name ?? t("noLibraryChosen")}
        destination={destination}
        destinationReady={context.ready && destinationAvailable(destination, context.providers)}
        viewedFolder={context.ready ? viewed : null}
        folderAt={folderAt}
        receiptsBusy={active}
        running={running}
        finished={finished}
        completions={completions}
        picker={
          <SaveDestinationPicker
            value={destination}
            onChange={(value) => {
              handPicked.current = true;
              setPicked(value);
            }}
            putInLibrary
          />
        }
        taskSwitcher={switcher}
        cardNotes={notes}
        onSelectTask={receipts.select}
        ownerLabel={task ? t("owner", { library: task.libraryName, folder: task.folderName ?? t("unassigned") }) : null}
        onStarted={(id, fixed) => {
          if (!fixed) {
            receipts.started(id, null);
            return;
          }
          if (handPicked.current) {
            handPicked.current = false;
            context.rememberImport(fixed);
          }
          const provider = context.providers.find((p) => p.registration.library.id === fixed.libraryId);
          // 乐观回执：任务开始就带着它的保存目标列出，轮询读到后端的回执后由它取代。
          receipts.started(id, {
            taskId: id,
            destination: fixed,
            libraryName: provider?.registration.library.name ?? fixed.libraryId,
            folderName:
              fixed.folderId === null
                ? null
                : (folderChoices(provider?.sidebar?.folders ?? []).find((f) => f.id === fixed.folderId)?.path ??
                  t("folderUnavailable")),
            progress: { done: 0, total: 0 },
            report: null,
            finishing: false,
            warnings: [],
          });
        }}
        onRetryDestination={(value) => {
          handPicked.current = false;
          setPicked(value);
        }}
        onDismissReport={receipts.dismiss}
      />
    </div>
  );
}
