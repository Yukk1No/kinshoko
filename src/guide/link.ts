import { emit } from "@tauri-apps/api/event";
import { onBackendEvent } from "../ipc/stateEvents";
import { logFailure } from "../runLog";
import type { GuideSignals, Mark, Plan, SceneId, Sight } from "./flow";

// 教程条是独立小窗口，和主窗口只靠这几条消息说话；主窗口关了又开、教程条重建，都能接上：谁后来谁先打招呼。
// 原生端的约定也只在这个文件里：收到 `guide-open` 就建（或显示）教程条，把记下的信号用 `guide-signals` 整份发来。

/** 主窗口要在哪里画红铅笔；`null` 是不画。 */
export type Point = { mark: Mark; scene: SceneId } | null;

export type ToMain =
  | { kind: "hello" }
  | { kind: "point"; point: Point }
  | { kind: "samples" }
  /** 教程条关了；`unfinished` 是还有没做完的步骤。 */
  | { kind: "left"; unfinished: boolean };
export type ToStrip = { kind: "hello" } | { kind: "begin"; plan: Plan } | { kind: "sight"; sight: Sight };

const TO_MAIN = "guide-to-main";
const TO_STRIP = "guide-to-strip";
const SIGNALS = "guide-signals";
const OPEN = "guide-open";

function post(name: string, payload?: unknown) {
  // 对面的窗口可能正在关，说不上话只记一条。
  void emit(name, payload).catch((error) => logFailure(name, error));
}

export const tellMain = (message: ToMain) => post(TO_MAIN, message);
export const tellStrip = (message: ToStrip) => post(TO_STRIP, message);
/** 请原生端把教程条建出来，已经在就显示。 */
export const openStrip = () => post(OPEN);

type Unlisten = () => void;
function hear<Payload>(name: string, handler: (payload: Payload) => void): Unlisten {
  const attached = onBackendEvent<Payload>(name, handler);
  attached.catch((error) => logFailure(name, error));
  // 忽略失败：没挂上就没有可退订的。
  return () => void attached.then((stop) => stop()).catch(() => {});
}

export const onToMain = (handler: (message: ToMain) => void) => hear(TO_MAIN, handler);
export const onToStrip = (handler: (message: ToStrip) => void) => hear(TO_STRIP, handler);
export const onGuideSignals = (handler: (signals: GuideSignals) => void) => hear(SIGNALS, handler);
