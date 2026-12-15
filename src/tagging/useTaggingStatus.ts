import type { TaggingSnapshot } from "../bindings/TaggingSnapshot";
import { useBackendMirror } from "../ipc/useBackendMirror";
import { TAGGING_STATUS_KEY as KEY, emptyTaggingMemory, taggingStatusMirror as statusMirror } from "../state/tagging";

export function forgetTaggingDevice() {
  const current = statusMirror.snapshot(KEY).value;
  if (!current) return;
  statusMirror.accept(KEY, {
    ...current,
    memory: { ...current.memory, device: null },
  });
}

export function useTaggingMemory() {
  return useBackendMirror(statusMirror, KEY).value?.memory ?? emptyTaggingMemory;
}

/**
 * 自动标签的状态。后端全设备一个打标调度，覆盖所有资料库（ADR-0008 修订，#414）：状态是各库合计，
 * 不跟着哪个资料库走。快照还带着这一轮的进度与最近一次结果（`feedback`，#175）。还没读到时为 null。
 */
export function useTaggingStatus(): TaggingSnapshot | null {
  return useBackendMirror(statusMirror, KEY).value?.status ?? null;
}
