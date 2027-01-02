import type { SubscriptionStatus } from "../bindings/SubscriptionStatus";
import { useBackendMirror } from "../ipc/useBackendMirror";
import { SUBSCRIPTION_STATUS_KEY as KEY, subscriptionStatusMirror as statusMirror } from "../state/subscriptions";

/** 写入流程自己已经拿到后端返回的完整状态时，把它交进同一镜像。 */
export function acceptSubscriptionStatus(status: SubscriptionStatus) {
  statusMirror.accept(KEY, status);
}

/**
 * 订阅状态（#368），跟着后端推送更新。`null`：订阅记录打不开，
 * 或还没读到；这时图标轨不显示入口、设置里没有订阅分页。
 * 返回的写入函数只接受已经完成的后端改动交回的完整状态，让各挂载点看到同一份真相。
 */
export function useSubscriptionStatus(): [SubscriptionStatus | null, (status: SubscriptionStatus) => void, boolean] {
  const { value, loading } = useBackendMirror(statusMirror, KEY);
  return [value, acceptSubscriptionStatus, loading];
}
