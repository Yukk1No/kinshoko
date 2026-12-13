import type { EagleSmartFolderReport } from "../bindings/EagleSmartFolderReport";
import { createBackendMirror } from "../ipc/backendMirror";
import { invokeEagleSmartFolderConversion } from "../ipc/smartFolders";
import { refreshSmartFolders, SMART_FOLDERS_VISIBLE } from "./smartFolders";

export const convertEagleSmartFolders = (libraryId: string) =>
  SMART_FOLDERS_VISIBLE ? invokeEagleSmartFolderConversion(libraryId, SMART_FOLDERS_VISIBLE) : Promise.resolve([]);

/**
 * 一个图库从 Eagle 转换来的智能文件夹与各自没照原样转换的条件（docs/design/smart-folders.md 第 7 节）。
 * 读取就是转换：后端没有单读报告的命令，转换按 Eagle 来源对账，Eagle 没变时不改任何东西。
 * 所以不挂主题，只在启动后第一次订阅时与 Eagle 迁入结束后（`reconvertEagleSmartFolders`）读。
 * 开关关着时什么都不订阅；万一有订阅，`convertEagleSmartFolders` 也不调命令。
 */
export const eagleSmartFolderReportsMirror = createBackendMirror<string, EagleSmartFolderReport[]>({
  read: async (libraryId) => {
    const reports = await convertEagleSmartFolders(libraryId);
    // 转换可能新建或改了智能文件夹：侧栏的列表与张数重读一次。
    if (reports.length > 0) refreshSmartFolders(libraryId);
    return reports;
  },
});

/**
 * Eagle 迁入结束后、或在侧栏改名、删除、撤销删除、挪动智能文件夹后，重新转换这个图库：报告只列还在的智能文件夹，
 * 名称是现在的名称。画师改过的不再跟随 Eagle，所以重新转换不会改回画师的改动。
 */
export function reconvertEagleSmartFolders(libraryId: string) {
  if (SMART_FOLDERS_VISIBLE) eagleSmartFolderReportsMirror.invalidate(libraryId);
}

/** 条件不全：有没照原样转换的条件。 */
export const isIncomplete = (report: EagleSmartFolderReport) => report.issues.length > 0;

const SEEN = "kinshoko.eagleSmartFolders.seenReports";

/** 一份报告的样子：同一个智能文件夹、同样几条没转换的条件（连同 Eagle 里规则本身），就算看过。 */
export const reportSignature = (libraryId: string, report: EagleSmartFolderReport) =>
  JSON.stringify([
    libraryId,
    report.sourceId,
    report.externalId,
    report.issues.map((issue) => [issue.group, issue.rule, issue.loss, issue.reason, issue.raw]),
  ]);

/** 打开过报告时列着的条件不全的智能文件夹。记在本机，重开程序后提示不再为它们出现。 */
export function seenReports(): Set<string> {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(SEEN) ?? "[]");
    return new Set(Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === "string") : []);
  } catch {
    return new Set();
  }
}

/** 记下这些报告已看过。暂时离线的图库的记录留着，接回来时不再提示。 */
export function rememberSeenReports(signatures: readonly string[]) {
  const seen = seenReports();
  const before = seen.size;
  for (const signature of signatures) seen.add(signature);
  if (seen.size === before) return;
  try {
    localStorage.setItem(SEEN, JSON.stringify([...seen]));
  } catch {
    // 忽略失败：存不下时下次启动还会提示一次。
  }
}
