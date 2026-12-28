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

const SEEN_CAPTURE_REQUESTS_LIMIT = 128;
const seenCaptureRequests = new Set<string>();
let captureSyncInFlight = 0;
let captureSyncSeq = 0;
let observedSaveMemory: SaveMemory | null = null;
let saveMemoryReloadVersion = 0;

function observeSaveMemory() {
  const snapshot = saveMemoryMirror.snapshot(SAVE_MEMORY_KEY);
  if (snapshot.value !== observedSaveMemory) {
    observedSaveMemory = snapshot.value;
    saveMemoryReloadVersion++;
  }
  return { snapshot, reloadVersion: saveMemoryReloadVersion };
}

function recordCaptureRequest(requestId: string): boolean {
  if (seenCaptureRequests.has(requestId)) return true;
  seenCaptureRequests.add(requestId);
  if (seenCaptureRequests.size > SEEN_CAPTURE_REQUESTS_LIMIT) {
    const oldest = seenCaptureRequests.values().next().value;
    if (oldest !== undefined) seenCaptureRequests.delete(oldest);
  }
  return false;
}

export function useSaveMemory(enabled = true) {
  return useBackendMirror(saveMemoryMirror, SAVE_MEMORY_KEY, enabled);
}

export function invalidateSaveMemory() {
  saveMemoryMirror.invalidate(SAVE_MEMORY_KEY);
}

/** 记忆写入已成功后的最新值；还没读到完整记忆或正在重读时不能拿局部改动冒充，也不作废在途重读，改为重读。 */
export function acceptSaveMemoryUpdate(update: (current: SaveMemory) => SaveMemory) {
  const { snapshot } = observeSaveMemory();
  if (snapshot.value === null || snapshot.refreshing) {
    saveMemoryMirror.invalidate(SAVE_MEMORY_KEY);
    return;
  }
  const next = update(snapshot.value);
  observedSaveMemory = next;
  saveMemoryMirror.accept(SAVE_MEMORY_KEY, next);
}

export type CaptureMemorySyncOptions = {
  /** 重放回执不带 `memory`（如换位置 `AppliedRecord`）时也触发重读，补齐早先已落盘的记忆。 */
  invalidateOnReplayWithoutMemory?: boolean;
};

export type CaptureMemorySync = {
  /**
   * 同步截图收藏/换位置回执中的记忆：仅在无同入口并发、非同一 `requestId` 重放、
   * 且期间镜像未发生外部重读时局部合并 `captureDestination`；其余情况失效重读，回到后端真实状态。
   */
  settle: (memory: SaveMemory | null, options?: CaptureMemorySyncOptions) => void;
  /** 请求未产生可落地的回执（失败、pending 或异常退出）时释放本次在途占位。 */
  cancel: () => void;
};

/** 登记一次可能改写截图保存位置记忆的请求，用于判定并发、重放与外部重读。 */
export function beginCaptureMemorySync(requestId: string): CaptureMemorySync {
  const replayed = recordCaptureRequest(requestId);
  const overlappedAtStart = captureSyncInFlight > 0;
  captureSyncInFlight++;
  const seq = ++captureSyncSeq;
  const { snapshot: startSnapshot, reloadVersion: startReloadVersion } = observeSaveMemory();
  const startedWhileRefreshing = startSnapshot.refreshing;
  let settled = false;

  const release = () => {
    if (settled) return false;
    settled = true;
    captureSyncInFlight = Math.max(0, captureSyncInFlight - 1);
    return true;
  };

  return {
    settle(memory, options) {
      if (!release()) return;
      if (memory === null) {
        if (replayed && options?.invalidateOnReplayWithoutMemory) invalidateSaveMemory();
        return;
      }
      const overlapped = overlappedAtStart || captureSyncSeq !== seq;
      const { snapshot, reloadVersion } = observeSaveMemory();
      if (
        replayed ||
        overlapped ||
        startedWhileRefreshing ||
        snapshot.refreshing ||
        reloadVersion !== startReloadVersion ||
        snapshot.value === null
      ) {
        invalidateSaveMemory();
        return;
      }
      acceptSaveMemoryUpdate((current) => ({ ...current, captureDestination: memory.captureDestination }));
    },
    cancel() {
      release();
    },
  };
}
