import { commands } from "../bindings/commands";
import type { TaggingSnapshot } from "../bindings/TaggingSnapshot";
import type { TaggingStatus } from "../bindings/TaggingStatus";
import { onTaggingStatus } from "../ipc";
import { createBackendMirror, type BackendMirror } from "../ipc/backendMirror";
import { logFailure } from "../runLog";

type KnownDevice = Pick<Extract<TaggingStatus, { state: "running" }>, "device" | "gpu">;
type TaggingMemory = {
  device: KnownDevice | null;
  model: string | null;
  remaining: number | null;
};
type TaggingMirrorValue = { status: TaggingSnapshot; memory: TaggingMemory };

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

/** 快照的版本（#175）：后端每次可见变化加一；还没有轮次信息的快照算 0。 */
export const revisionOf = (snapshot: TaggingSnapshot) => snapshot.feedback?.revision ?? 0;

/**
 * 打标状态的后端镜像（#761）。事件携带完整状态；镜像值同时带着由它推导出的记忆，
 * 因此先发出的旧读取回来后不能盖掉推送，也不能把记忆倒回上一次状态之前。
 * 先登记事件监听再读（#175）：读到的快照之后的变化一定有事件；版本比已接受的低的事件或读取不要。
 */
export const taggingStatusMirror = (() => {
  let self: BackendMirror<typeof TAGGING_STATUS_KEY, TaggingMirrorValue>;
  /** 事件监听登记完（成功或失败）。 */
  let registered: Promise<unknown> = Promise.resolve();
  const held = () => self.snapshot(TAGGING_STATUS_KEY).value;
  const valueFor = (next: TaggingSnapshot): TaggingMirrorValue => {
    const kept = held();
    if (kept && revisionOf(next) < revisionOf(kept.status)) return kept;
    return { status: next, memory: rememberedMemory(kept?.memory ?? emptyTaggingMemory, next) };
  };
  self = createBackendMirror<typeof TAGGING_STATUS_KEY, TaggingMirrorValue>({
    read: async () => {
      await registered;
      return valueFor(await commands.tagging.taggingStatus());
    },
    listen: (_invalidate, accept) => {
      const started = onTaggingStatus((status) => {
        const value = valueFor(status);
        if (value !== held()) accept(TAGGING_STATUS_KEY, value);
      });
      // 登记失败时照样读一次，只是之后的变化收不到：记进运行日志。
      registered = started.catch((e) => logFailure("tagging-status listen", e));
      return started;
    },
  });
  return self;
})();
