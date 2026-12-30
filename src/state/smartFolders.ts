import { i18n } from "../i18n";
import type { CommonTag } from "../bindings/CommonTag";
import type { ConditionTree } from "../bindings/ConditionTree";
import type { SmartFolder } from "../bindings/SmartFolder";
import type { SmartFolderCount } from "../bindings/SmartFolderCount";
import type { WorkspaceCard } from "../bindings/WorkspaceCard";
import type { WorkspaceScope } from "../bindings/WorkspaceScope";
import { isCursorExpired, workspaceBrowse } from "../ipc";
import { createBackendMirror } from "../ipc/backendMirror";
import { smartFolderCommonTags, smartFolderCounts, smartFolders } from "../ipc/smartFolders";
import type { StateTopic } from "../ipc/stateEvents";
import { isLensChanged } from "../ipc/tagsAndSearch";

/**
 * 智能文件夹的开关（docs/design/smart-folders.md 第 9 节），S7 起打开。侧栏分组、新建与编辑入口、
 * 转换报告与导出预览里的说明都挂在它上面；关上时界面回到没有智能文件夹的样子，也不读、不转换。
 * 关着的样子由 `src/App.smart-folders.gate.test.tsx` 用 `vi.mock` 守着。
 */
export const SMART_FOLDERS_VISIBLE = true;

// Each mirror decodes exactly the tuple its key function accepts, including invalidation-only fields.
function queryMirror<K extends unknown[], T>(
  read: (...parts: K) => Promise<T>,
  topics: (first: K[0]) => readonly StateTopic[],
  topicThrottleMs = 1000,
) {
  const decode = (key: string): K => JSON.parse(key);
  const mirror = createBackendMirror<string, T>({
    read: (key) => read(...decode(key)),
    topics: (key) => topics(decode(key)[0]),
    topicThrottleMs,
    stale: (error) => isCursorExpired(error) || isLensChanged(error),
  });
  return [(...parts: K) => JSON.stringify(parts), mirror] as const;
}

// Only expanded libraries subscribe. Keep fast import and tagging notifications in one read per interval.
export const [smartFolderCountsKey, smartFolderCountsMirror] = queryMirror<
  [libraryId: string, safe: boolean, generation: number, lang: string],
  SmartFolderCount[]
>(
  (id, safe) => smartFolderCounts(id, safe),
  (id) => ["workspace", "language", "library-safe-mode", `library:${id}`],
);

/** 一个图库的智能文件夹（名称、上级、顺序与保存的条件）。只有展开着的图库订阅。 */
export const smartFoldersMirror = createBackendMirror<string, SmartFolder[]>({
  read: (libraryId) => smartFolders(libraryId),
  // 任务进度也带图库主题；列表只跟随目录、图片与条件引用的数据变化。
  topics: (libraryId) => [
    "workspace",
    `library-list:${libraryId}`,
    `library-images:${libraryId}`,
    `vocabulary:${libraryId}`,
  ],
  stale: isCursorExpired,
});

/** 对话框的预览放几张小图。 */
const PREVIEW_CARDS = 12;
const COMMON_TAGS = 6;

const placeTopics = (scope: WorkspaceScope): readonly StateTopic[] => [
  "workspace",
  "library-safe-mode",
  ...("libraryId" in scope ? [`library:${scope.libraryId}` as const] : []),
];

export type SmartFolderPreview = { total: number; cards: WorkspaceCard[] };

export const smartFolderPreviewKey = (
  scope: WorkspaceScope,
  conditions: ConditionTree,
  safe: boolean,
  generation: number,
) => previewKey(scope, conditions, safe, generation, i18n.language);

/** 新建与编辑对话框的预览：这个范围里现在符合条件的张数和最新的几张，和图片墙同一个查询。 */
const [previewKey, previewMirror] = queryMirror<
  [WorkspaceScope, ConditionTree, boolean, number, string],
  SmartFolderPreview
>(async (scope, conditions, safeMode) => {
  const { total, cards } = await workspaceBrowse(
    { scope, conditions, cursor: null, limit: PREVIEW_CARDS, knownPlaceholders: [], stackSets: false },
    safeMode,
  );
  return { total, cards };
}, placeTopics);
export { previewMirror as smartFolderPreviewMirror };

/** 还没写条件时给画师挑的常见标签；张数和图按 `exact`（精确查找）算，和点了以后查到的一致。 */
export const [commonTagsKey, commonTagsMirror] = queryMirror<
  [scope: WorkspaceScope, lang: string, exact: boolean, safe: boolean, generation: number],
  CommonTag[]
>(
  (scope, lang, exact, safe) => smartFolderCommonTags(scope, lang, COMMON_TAGS, exact, safe),
  (scope) => ["language", ...placeTopics(scope)],
  3000,
);

/** 写成功后重读这个图库的智能文件夹与张数：改名、移动等写入不一定发出变化事件。 */
export function refreshSmartFolders(libraryId: string) {
  smartFoldersMirror.invalidate(libraryId);
  for (const mirror of [smartFolderCountsMirror, previewMirror, commonTagsMirror]) mirror.invalidate();
}
