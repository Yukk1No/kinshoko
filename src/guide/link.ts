// 教程条和主窗口是两个页面，主窗口还会关掉重来，所以两边只靠事件说话：主窗口报“此刻什么样、画师做了什么”，
// 教程条说“圈哪里、替画师做哪一下”。流程和记进度都在教程条那边（./engine.ts）。
import { emit } from "@tauri-apps/api/event";
import type { GuideStep } from "../bindings/GuideStep";
import { onBackendEvent, type Unlisten } from "../ipc/stateEvents";
import { logFailure } from "../runLog";
import type { GuideSight, GuideTarget, SceneId } from "./flow";

/** 主窗口要照着画的：红圈圈哪里，旁边写什么。 */
export type GuideCue = {
  scene: SceneId;
  ring?: GuideTarget;
  tag?: "closeKeepsPins";
  /** 该点的那一种颜色。 */
  swatch?: string;
  /** 正等着画师按这个键；按错了告诉教程条。 */
  key?: "pin";
};

export type GuideSetting = { kind: "closeToTray" | "autostart"; on: boolean };

export type ToStrip =
  /** 主窗口挂上了（刚打开，或关掉后又打开）；要单独练一步时带着那一步。 */
  | { kind: "here"; practice?: GuideStep }
  | { kind: "sight"; sight: GuideSight }
  /** 该按 P 时按了别的键，或者被输入法拦下。 */
  | { kind: "wrongKey"; key: string }
  | { kind: "ime" }
  /** 示例图没放进去：之后自己导入的不算示例。 */
  | { kind: "samplesFailed" };

export type ToWindow =
  | { kind: "cue"; cue: GuideCue }
  | { kind: "samples" }
  /** 画师在教程条上拨了开关：设置仍由主窗口写，和设置页排同一个队。 */
  | { kind: "setting"; change: GuideSetting }
  | { kind: "pinSelected" }
  | { kind: "back" }
  /** 教程条刚出来，请主窗口报一次。 */
  | { kind: "hello" }
  /** 教程条收走了；`early` 是没做完就收的，主窗口说一声在哪里能再打开。 */
  | { kind: "gone"; early: boolean };

const TO_STRIP = "guide-to-strip";
const TO_WINDOW = "guide-to-window";

const send = (name: string, message: unknown) => emit(name, message).catch((error) => logFailure(name, error));
export const tellStrip = (message: ToStrip) => void send(TO_STRIP, message);
/** 送到以后兑现：教程条要先说完“收走了”再关自己。 */
export const tellWindow = (message: ToWindow) => send(TO_WINDOW, message);

function hear<Message>(name: string, handler: (message: Message) => void, ready?: () => void): Unlisten {
  let gone = false;
  let stop: Unlisten | null = null;
  onBackendEvent<Message>(name, (message) => {
    if (!gone) handler(message);
  }).then(
    (unlisten) => {
      if (gone) unlisten();
      else {
        stop = unlisten;
        ready?.();
      }
    },
    (error) => logFailure(name, error),
  );
  return () => {
    gone = true;
    stop?.();
  };
}
/** `ready`：监听挂好了，这时再开口，对方的回话才不会漏掉。 */
export const onToStrip = (handler: (message: ToStrip) => void, ready?: () => void) => hear(TO_STRIP, handler, ready);
export const onToWindow = (handler: (message: ToWindow) => void, ready?: () => void) => hear(TO_WINDOW, handler, ready);
