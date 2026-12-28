import { STATE_CHANGED_EVENT } from "../ipc/stateEvents";

type Invoke = (command: string, args?: { event?: string }, options?: unknown) => Promise<unknown>;

/**
 * 让 `state-changed` 的监听第一次注册被后端拒绝；重试的那次停住，等 `allow` 放行后才挂上，用例不必等重试间隔。
 * `always` 时放行前每次都拒绝；`early` 时重试的那次立即登记、开始收事件，只有 Promise 等到放行才回来。经过真实的 `listen`，所以和产品里一样先登记回调再被拒绝。
 * 在 `fakeBackend` 之后、挂载界面之前调用；`fakeBackend` 每次重装 `invoke`，用完不必还原。
 */
export function rejectStateListen({ always = false, early = false } = {}) {
  const internals = (window as unknown as { __TAURI_INTERNALS__: { invoke: Invoke } }).__TAURI_INTERNALS__;
  const invoke = internals.invoke;
  let allowed = false;
  let allow!: () => void;
  const gate = new Promise<void>((resolve) => {
    allow = () => {
      allowed = true;
      resolve();
    };
  });
  let attempts = 0;
  internals.invoke = (command, args, options) => {
    if (command !== "plugin:event|listen" || args?.event !== STATE_CHANGED_EVENT) return invoke(command, args, options);
    attempts++;
    if (allowed) return invoke(command, args, options);
    if (always || attempts === 1) return Promise.reject(new Error("listen rejected"));
    if (early) {
      const registered = invoke(command, args, options);
      return gate.then(() => registered);
    }
    return gate.then(() => invoke(command, args, options));
  };
  return { allow: () => allow(), attempts: () => attempts };
}
