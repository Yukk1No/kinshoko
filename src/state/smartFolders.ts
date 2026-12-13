import type { SmartFolderCount } from "../bindings/SmartFolderCount";
import { isCursorExpired } from "../ipc";
import { createBackendMirror } from "../ipc/backendMirror";
import { smartFolderCounts } from "../ipc/smartFolders";
import { isLensChanged } from "../ipc/tagsAndSearch";

export const smartFolderCountsKey = (libraryId: string, safeMode: boolean, safeGeneration: number, lang: string) =>
  JSON.stringify([libraryId, safeMode, safeGeneration, lang]);

// Only expanded libraries subscribe. Keep fast import and tagging notifications in one read per interval.
export const smartFolderCountsMirror = createBackendMirror<string, SmartFolderCount[]>({
  read: (key) => {
    const [libraryId, safeMode] = JSON.parse(key) as [string, boolean];
    return smartFolderCounts(libraryId, safeMode);
  },
  topics: (key) => {
    const [libraryId] = JSON.parse(key) as [string];
    return ["workspace", "language", "library-safe-mode", `library:${libraryId}`];
  },
  topicThrottleMs: 1000,
  stale: (error) => isCursorExpired(error) || isLensChanged(error),
});

/**
 * 智能文件夹在 S7 合入前对画师不可见（docs/design/smart-folders.md 第 9 节）：
 * 侧栏分组、新建入口、转换报告与导出预览里的说明都挡在这个开关后。
 */
export const SMART_FOLDERS_VISIBLE = false;
