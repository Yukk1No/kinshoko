// ImportBar 的 props 与动作类型：提出来让 ImportBar 留在体积预算内；这里只有类型，没有运行时代码。
import type { Ref, ReactNode } from "react";
import type { ImportProgress } from "../bindings/ImportProgress";
import type { ImportReport } from "../bindings/ImportReport";
import type { SaveDestination } from "../bindings/SaveDestination";
import type { DropFolder } from "./fileDrag";
import type { ImportCompletion } from "./importReceipts";

export type RunningImport = {
  taskId: string | null;
  progress: ImportProgress;
  finalizing?: boolean;
  libraryId?: string;
  destination?: SaveDestination;
  libraryName?: string;
  folderName?: string;
};
/** 已结束的导入任务与它的报告。 */
export type FinishedImport = {
  taskId: string;
  report: ImportReport;
  libraryId?: string;
  destination?: SaveDestination;
  libraryName?: string;
  folderName?: string;
};

export type Props = {
  enabled: boolean;
  previewContextKey?: string;
  /** 回收站内不能发起新导入，已有任务的回执和重试照常（ADR-0016）。 */
  inTrash?: boolean;
  libraryId: string;
  libraryName: string;
  destination?: SaveDestination | null;
  destinationReady?: boolean;
  /** 正在看的普通文件夹；看的不是普通文件夹时为空。拖到图片墙上松手就直接放进它。 */
  viewedFolder?: DropFolder | null;
  /** 正在看的文件夹还加了查找条件：放进去的图不一定看得到。 */
  filtered?: boolean;
  /** 一行文件夹所在的图库与路径，拖动提示用。 */
  folderAt?: (destination: SaveDestination) => DropFolder | null;
  /** 包括未选中的后台任务和正在收尾的任务。 */
  receiptsBusy?: boolean;
  running: RunningImport | null;
  finished: FinishedImport | null;
  completions?: readonly ImportCompletion[];
  onStarted: (taskId: string, destination?: SaveDestination) => void;
  onRetryDestination?: (destination: SaveDestination) => void;
  /** 不带任务 id 时关掉选中的回执。 */
  onDismissReport: (taskId?: string) => void;
  /** 到现有、受安全模式筛选的回收站，由画师决定恢复。 */
  onOpenTrash?: (libraryId: string) => void;
  /** 到导入的位置看结果（结束提示的“打开”）。 */
  onShowDestination?: (destination: SaveDestination) => void;
  /** 导入入口是顶栏“导入”按钮的菜单，各项经 `actionsRef` 调用这里的流程。 */
  actionsRef?: Ref<ImportActions>;
  /** 能否开始新的导入（与入口按钮的可用状态一致），以及是否正在查找 Eagle 资料库。 */
  onBusyChange?: (busy: boolean, lookingForEagle: boolean) => void;
  /** 导入确认对话框里的保存位置选择（图库 + 文件夹）。 */
  picker?: ReactNode;
  /** 进度卡与结果卡里的任务切换（同时有多个任务回执时）。 */
  taskSwitcher?: ReactNode;
  /** 卡片里的附加说明（任务警告、正在发布标签定义）。 */
  cardNotes?: ReactNode;
  /** 所选任务的警告（如标签定义没存进图库），结束的轻提示据此带“查看”。 */
  warnings?: readonly string[];
  /** 让导入菜单选中某个任务，以便打开它的回执。 */
  onSelectTask?: (taskId: string) => void;
  /** 卡片上的保存位置，例如“角色参考 / 人物 / 发型”。 */
  ownerLabel?: string | null;
};

/** 导入入口（图片文件、整个文件夹、Eagle，以及已准备好的文件，如暂存的剪贴板图片）与找回任务卡片。 */
export type ImportActions = {
  files: () => void;
  folder: () => void;
  eagle: () => void;
  paths: (paths: string[]) => void;
  sharePackage: () => void;
  showTasks: () => void;
};
