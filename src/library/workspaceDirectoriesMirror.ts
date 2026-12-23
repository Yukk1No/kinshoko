import type { SaveMemory } from "../bindings/SaveMemory";
import type { WorkspaceDirectories } from "../bindings/WorkspaceDirectories";
import type { WorkspaceDirectory } from "../bindings/WorkspaceDirectory";
import { useBackendMirror } from "../ipc/useBackendMirror";
import {
  REGISTERED_LIBRARIES_KEY,
  registeredLibrariesMirror,
  SAVE_MEMORY_KEY,
  saveMemoryMirror,
  workspaceDirectoriesKey,
  workspaceDirectoriesMirror,
} from "../state/library";

export { type WorkspaceDirectoriesKey, workspaceDirectoriesKey } from "../state/library";

export function providersInRegistrationOrder({ providers, registrationOrder }: WorkspaceDirectories) {
  const rank = (provider: WorkspaceDirectory) => registrationOrder.indexOf(provider.registration.library.id);
  return [...providers].sort((a, b) => rank(a) - rank(b));
}

/** `refetch` 是重读信号，见 `useBackendMirror`。 */
export function useWorkspaceDirectories(safe: boolean, enabled = true, refetch?: readonly unknown[]) {
  return useBackendMirror(workspaceDirectoriesMirror, workspaceDirectoriesKey(safe), enabled, refetch);
}

export function invalidateWorkspaceDirectories(safe?: boolean) {
  workspaceDirectoriesMirror.invalidate(safe === undefined ? undefined : workspaceDirectoriesKey(safe));
}

export function useRegisteredLibraries(enabled = true) {
  return useBackendMirror(registeredLibrariesMirror, REGISTERED_LIBRARIES_KEY, enabled);
}

export function invalidateRegisteredLibraries() {
  registeredLibrariesMirror.invalidate(REGISTERED_LIBRARIES_KEY);
}

export function useSaveMemory(enabled = true) {
  return useBackendMirror(saveMemoryMirror, SAVE_MEMORY_KEY, enabled);
}

/** 记忆写入已成功后的最新值；还没读到完整记忆时不能拿局部改动冒充，改为重读。 */
export function acceptSaveMemoryUpdate(update: (current: SaveMemory) => SaveMemory) {
  const current = saveMemoryMirror.snapshot(SAVE_MEMORY_KEY).value;
  if (current === null) saveMemoryMirror.invalidate(SAVE_MEMORY_KEY);
  else saveMemoryMirror.accept(SAVE_MEMORY_KEY, update(current));
}
