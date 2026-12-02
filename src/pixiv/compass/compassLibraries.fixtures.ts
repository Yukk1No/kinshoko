import type { WorkspaceDirectory } from "../../bindings/WorkspaceDirectory";

// 罗盘 Dock 测试用的图库名单。单独成文件：`vi.mock` 的工厂只引入它，不经过组件，免得循环引入。

/** 一个登记过的图库；`offline` 时不可用。 */
export function library(id: string, name: string, root: string, offline = false): WorkspaceDirectory {
  return {
    registration: {
      library: { id, name, root },
      unavailable: offline ? { code: "libraryNotOpen" } : null,
    },
    sidebar: offline ? null : { folders: [] },
    unassigned: 0,
    descendants: {},
  } as unknown as WorkspaceDirectory;
}

/** 图库名单（`useSaveDestination` 的假回答），用例可以改。 */
export const libraries = { list: [] as WorkspaceDirectory[], ready: true };
export const saveDestinationMock = () => ({
  useSaveDestination: () => ({ providers: libraries.list, ready: libraries.ready }),
});
