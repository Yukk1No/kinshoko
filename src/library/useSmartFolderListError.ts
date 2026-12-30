import type { SmartFolder } from "../bindings/SmartFolder";
import type { MirrorSnapshot } from "../ipc/backendMirror";
import { useMirrorErrorReport } from "../ipc/useBackendMirror";

// History and a remounting sidebar can observe the same failed read.
// Share its receipt without retaining snapshots after the mirror releases them.
const reported = new WeakSet<MirrorSnapshot<SmartFolder[]>>();

export function useSmartFolderListError(
  list: MirrorSnapshot<SmartFolder[]> | undefined,
  onError: (error: unknown) => void,
) {
  useMirrorErrorReport(list?.error ?? null, (error) => {
    if (!list || reported.has(list)) return;
    reported.add(list);
    onError(error);
  });
}
