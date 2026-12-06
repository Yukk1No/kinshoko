import type { TaggingStatus } from "../bindings/TaggingStatus";
import { onTaggingStatus, taggingStatus } from "../ipc";
import { createBackendMirror, type BackendMirror } from "../ipc/backendMirror";

type KnownDevice = Pick<Extract<TaggingStatus, { state: "running" }>, "device" | "gpu">;
type TaggingMemory = {
  device: KnownDevice | null;
  model: string | null;
  remaining: number | null;
};
type TaggingMirrorValue = { status: TaggingStatus; memory: TaggingMemory };

export const TAGGING_STATUS_KEY = "tagging-status";
export const emptyTaggingMemory: TaggingMemory = {
  device: null,
  model: null,
  remaining: null,
};

/** 状态里没有打标进度时，仍记住最近一次知道的设备、模型与剩余张数；状态明确作废时清空。 */
function rememberedMemory(memory: TaggingMemory, next: TaggingStatus): TaggingMemory {
  if (next.state === "running" || next.state === "idle") {
    return {
      device: { device: next.device, gpu: next.gpu },
      model: next.model,
      remaining: next.state === "running" ? next.remaining : null,
    };
  }
  if (next.state === "starting" && next.device) {
    return {
      ...memory,
      device: {
        device: next.device,
        gpu: next.device === "directMl" && memory.device?.device === "directMl" ? memory.device.gpu : null,
      },
    };
  }
  if (next.state === "preparing" && next.model !== memory.model) return { ...memory, device: null };
  if (!["paused", "yieldedToFullScreen", "starting", "preparing"].includes(next.state)) return emptyTaggingMemory;
  return memory;
}

/**
 * 打标状态的后端镜像（#761）。事件携带完整状态；镜像值同时带着由它推导出的记忆，
 * 因此先发出的旧读取回来后不能盖掉推送，也不能把记忆倒回上一次状态之前。
 */
export const taggingStatusMirror = (() => {
  let self: BackendMirror<typeof TAGGING_STATUS_KEY, TaggingMirrorValue>;
  const valueFor = (next: TaggingStatus): TaggingMirrorValue => ({
    status: next,
    memory: rememberedMemory(self.snapshot(TAGGING_STATUS_KEY).value?.memory ?? emptyTaggingMemory, next),
  });
  self = createBackendMirror<typeof TAGGING_STATUS_KEY, TaggingMirrorValue>({
    read: async () => valueFor(await taggingStatus()),
    listen: (_invalidate, accept) => onTaggingStatus((status) => accept(TAGGING_STATUS_KEY, valueFor(status))),
  });
  return self;
})();
