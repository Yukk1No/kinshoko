import { useEffect, useRef } from "react";
import { reconvertEagleSmartFolders } from "../state/eagleSmartFolders";
import type { ImportCompletion } from "./importReceipts";

/**
 * 从 Eagle 迁入结束后重新转换那个图库的智能文件夹（docs/design/smart-folders.md 第 7 节的重新迁入）：
 * 转换只由前端触发，后端的迁入不会自己转换。每个任务只转换一次；挡板关着时什么都不做。
 */
export function useEagleReconversion(completions: readonly ImportCompletion[]) {
  const converted = useRef(new Set<string>());
  useEffect(() => {
    for (const completion of completions) {
      if (!completion.report.fromEagle || !completion.libraryId || converted.current.has(completion.taskId)) continue;
      converted.current.add(completion.taskId);
      reconvertEagleSmartFolders(completion.libraryId);
    }
  }, [completions]);
}
