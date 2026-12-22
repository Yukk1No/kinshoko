import type { SelectionOverview } from "../bindings/SelectionOverview";
import { useUiLang } from "../i18n";
import { useBackendMirror, useMirrorErrorReport } from "../ipc/useBackendMirror";
import { selectionOverviewKey, selectionOverviewMirror } from "../state/library";

/** 选中几张图时的标签、文件夹和分级汇总；只选一张时不读。`reload` 在写入后调用。 */
export function useSelectionOverview(
  libraryId: string,
  ids: string[],
  refetch: readonly unknown[],
  onError: (error: unknown) => void,
): { value: SelectionOverview | null; reload: () => void } {
  const lang = useUiLang();
  const key = selectionOverviewKey(libraryId, ids, lang);
  const { value, error } = useBackendMirror(selectionOverviewMirror, key, ids.length > 1, refetch);
  useMirrorErrorReport(error, onError);
  return { value, reload: () => selectionOverviewMirror.invalidate(key) };
}
