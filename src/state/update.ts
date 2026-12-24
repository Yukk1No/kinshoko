import type { UpdateProgress } from "../bindings/UpdateProgress";
import type { UpdateStatus } from "../bindings/UpdateStatus";
import { onUpdateProgress, updateStatus } from "../ipc";
import { createBackendMirror } from "../ipc/backendMirror";
import { stateTopics } from "../ipc/stateEvents";

// 应用更新的后端镜像（#147 S12-b 从 Update.tsx 集中到这里）。

export const UPDATE_STATUS_KEY = "update-status";
export const UPDATE_PROGRESS_KEY = "update-progress";

/**
 * 更新状态的后端镜像（#761）：设置页与主窗口通知共享上次检查结果。
 * 换通道不携带状态；后端已先把旧结果作废，镜像按 `update-channel` 主题失效后重读。
 */
export const updateStatusMirror = createBackendMirror<typeof UPDATE_STATUS_KEY, UpdateStatus>({
  read: () => updateStatus(),
  topics: ["update-channel"],
});

/**
 * 后端通知换了更新通道时调用 `changed`。镜像正在重读不等于换了通道：状态监听断开后恢复也会补读一次（#1344），
 * 这时调用 `missed`，断开期间有没有换过通道要看补读到的结果。
 */
export function onUpdateChannelChanged(changed: () => void, missed: () => void) {
  return stateTopics.subscribe((topics) => {
    if (topics.includes("update-channel")) changed();
  }, missed);
}

export type UpdateProgressValue = { current: UpdateProgress | null };

/** 下载进度镜像：只有正在安装时订阅；事件携带这一刻的完整进度。 */
export const updateProgressMirror = createBackendMirror<typeof UPDATE_PROGRESS_KEY, UpdateProgressValue>({
  read: async () => ({ current: null }),
  listen: (_invalidate, accept) => onUpdateProgress((progress) => accept(UPDATE_PROGRESS_KEY, { current: progress })),
});
