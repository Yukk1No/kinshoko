import { emit } from "@tauri-apps/api/event";
import { vi } from "vitest";
import { STATE_CHANGED_EVENT, stateTopics, type StateTopic, type StateTopicListener } from "../ipc/stateEvents";

/** 推送一次后端状态变化，载荷与 Rust 的 `state-changed` 相同。 */
export async function pushStateChanged(topics: readonly StateTopic[]) {
  await emit(STATE_CHANGED_EVENT, { topics });
}

/**
 * 数主题总线上的活跃订阅。镜像改成 `topics` 后不再各自挂后端事件，组件测试用这个读数核对
 * 共享订阅与卸载退订；返回的 `restore` 撤掉包装，不影响总线本身。
 */
export function trackTopicSubscriptions() {
  let active = 0;
  const subscribe = stateTopics.subscribe;
  const spy = vi.spyOn(stateTopics, "subscribe").mockImplementation((listener: StateTopicListener, onMissed) => {
    active++;
    const stop = subscribe(listener, onMissed);
    let stopped = false;
    return () => {
      if (stopped) return;
      stopped = true;
      active--;
      stop();
    };
  });
  return {
    active: () => active,
    restore: () => spy.mockRestore(),
  };
}
