import { isTrashScope } from "../library/trashScope";
import { useCallback, useImperativeHandle, useRef, useState, type ComponentProps, type Ref } from "react";
import { ImportBar, type ImportActions } from "./ImportBar";
import { ImportButton } from "../ui/ImportButton";
import type { WorkspaceScope } from "../bindings/WorkspaceScope";
import { stageClipboardImport } from "../ipc";
import { destinationAvailable, folderChoices, SaveDestinationPicker, useSaveDestination } from "./SaveDestination";
import { importPrefill } from "./savePrefill";
import type { SaveDestination } from "../bindings/SaveDestination";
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
 * 顶栏的导入分体按钮（#98）：左半直接选图片文件，箭头里选文件夹或 Eagle；选好后在对话框里确认图库和文件夹，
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
  "libraryId" | "libraryName" | "running" | "finished" | "completions" | "onStarted" | "onDismissReport"
> & {
  scope?: WorkspaceScope;
  control?: Ref<ImportControl>;
}) {
  const receipts = useImportReceipts();
  const { tasks, task, running, finished, completions, problem } = receipts;
  useEagleReconversion(completions);
  const { t } = useTranslation("importing");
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
  const active = running !== null;
  const library = context.providers.find((provider) => provider.registration.library.id === destination?.libraryId)
    ?.registration.library;
  const via = (action: "files" | "folder") => () => {
    actions.current?.[action]();
  };
  const eagle = () => {
    actions.current?.eagle();
  };
  const sharePackage = () => {
    actions.current?.sharePackage();
  };
  // 图片墙空白处右键的“导入 ▸”、Ctrl O 与这里的导入按钮走同一入口；按钮不可用（导入进行中）时也不开始。
  // 回收站里不能发起新的导入（ADR-0016）；任务回执、重试和重新导入不经过这里，照常可用。
  const inTrash = isTrashScope(p.scope);
  const blocked = busy.busy || active || inTrash;
  const clipboard = async () => {
    if (inTrash) return;
    if (blocked) throw { code: "message", message: t("busyClipboard") };
    const path = await stageClipboardImport();
    actions.current?.paths([path]);
  };
  useImperativeHandle(control, () => ({
    files: () => {
      if (!blocked) via("files")();
    },
    folder: () => {
      if (!blocked) via("folder")();
    },
    eagle: () => {
      if (!blocked) eagle();
    },
    sharePackage: () => {
      if (!blocked) sharePackage();
    },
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
        canStart={!inTrash}
        onFiles={via("files")}
        onFolder={via("folder")}
        onEagle={eagle}
        onSharePackage={sharePackage}
        onShowTasks={tasks.length > 0 || active || finished ? () => actions.current?.showTasks() : undefined}
      />
      <ImportBar
        {...p}
        actionsRef={actions}
        onBusyChange={onBusyChange}
        dropBlocked={inTrash}
        previewContextKey={context.providers.map((provider) => provider.registration.library.id).join("/")}
        libraryId={destination?.libraryId ?? ""}
        libraryName={library?.name ?? t("noLibraryChosen")}
        destination={destination}
        destinationReady={context.ready && destinationAvailable(destination, context.providers)}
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
