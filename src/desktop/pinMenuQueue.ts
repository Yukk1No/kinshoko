import type { PinMenuAction } from "../ipc";

/** 做完菜单仍开着的几项：顶部凹槽里的翻转、旋转与透明度。与 Rust `desktop/pins/menu_actions.rs` 的 `keeps_menu_open` 一致。 */
export const keepsMenuOpen = (action: PinMenuAction) => /^(?:flipH|flipV|rotateCw|rotateCcw|opacity:\d+)$/.test(action);

const isOpacity = (action: PinMenuAction | undefined) => action?.startsWith("opacity:") ?? false;

/** 收起菜单前最多等前面的动作这么久：万一有一项迟迟没有结果，盖住显示器的菜单窗口也要收起。 */
const FINISH_WAIT = 500;

/**
 * 一次菜单里连着做的动作按先后一个一个交给应用壳：命令是异步的，同时发出去时后发的可能先做，
 * 透明度会停在中间的一档。还没轮到的透明度只留最后一档。
 */
export class PinMenuQueue {
  private busy = false;
  private waiting: PinMenuAction[] = [];
  private done: (() => void) | null = null;

  /** `send` 做一项；它自己处理失败。 */
  constructor(private send: (action: PinMenuAction) => Promise<unknown>) {}

  push(action: PinMenuAction) {
    if (isOpacity(action) && isOpacity(this.waiting.at(-1))) this.waiting.pop();
    this.waiting.push(action);
    this.next();
  }

  /** 前面的都做完后调用一次 `done`（收起菜单，或做一项会收起菜单的动作）；没有在做的就立刻调用。 */
  finish(done: () => void) {
    this.done = done;
    if (!this.busy) this.next();
    else
      setTimeout(() => {
        this.waiting = [];
        this.settle();
      }, FINISH_WAIT);
  }

  private next() {
    if (this.busy) return;
    const action = this.waiting.shift();
    if (!action) {
      this.settle();
      return;
    }
    this.busy = true;
    const after = () => {
      this.busy = false;
      this.next();
    };
    this.send(action).then(after, after);
  }

  private settle() {
    const { done } = this;
    this.done = null;
    done?.();
  }
}
