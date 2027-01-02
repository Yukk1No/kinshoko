// 教程条这一侧需要原生做的两件事：开关小窗口，和数清画师真的做成了什么。
// 原生那边在 feat/v14-guide-window 做；合进来之前，这里用同名事件占着位置，取证页的替身接它们。
// 合并时只改这个文件：`showGuideStrip`/`hideGuideStrip` 换成命令，`watchGuideSignals` 换成读快照加 state-changed。
import { emit } from "@tauri-apps/api/event";
import { onBackendEvent, type Unlisten } from "../ipc/stateEvents";
import { logFailure } from "../runLog";
import type { GuideSignals } from "./flow";

const WINDOW_EVENT = "guide-window";
const SIGNALS_EVENT = "guide-signals";
const ASK_EVENT = "guide-signals-read";

const say = (name: string, payload?: unknown) => {
  void emit(name, payload).catch((error) => logFailure(name, error));
};
export const showGuideStrip = () => say(WINDOW_EVENT, { open: true });
export const hideGuideStrip = () => say(WINDOW_EVENT, { open: false });

/** 先给一次现在的快照，之后每次变化再给。 */
export function watchGuideSignals(handler: (signals: GuideSignals) => void): Unlisten {
  let gone = false;
  let stop: Unlisten | null = null;
  onBackendEvent<GuideSignals>(SIGNALS_EVENT, (signals) => {
    if (!gone) handler(signals);
  }).then(
    (unlisten) => {
      if (gone) unlisten();
      else {
        stop = unlisten;
        say(ASK_EVENT);
      }
    },
    (error) => logFailure(SIGNALS_EVENT, error),
  );
  return () => {
    gone = true;
    stop?.();
  };
}
