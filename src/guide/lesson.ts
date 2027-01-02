// 教程正教关图库时，告诉后端一声：这一次关窗由教程自己说明，不用再弹系统通知
// （src-tauri/src/shell/close_lesson.rs 听的就是这个事件和这两个名字，改一边要改另一边）。
import { emit } from "@tauri-apps/api/event";
import { logFailure } from "../runLog";
import { isQuiet, type Scene } from "./flow";

const EVENT = "guide-to-window";
export type LessonMessage = { kind: "cue"; cue: { scene: Scene["id"] } } | { kind: "gone"; early: boolean };

const send = (message: LessonMessage) => void emit(EVENT, message).catch((error) => logFailure(EVENT, error));

/** 每换一幕叫一次；教程收起时传 null。只在真的有变化时才发。 */
export function createCloseLesson(tell: (message: LessonMessage) => void = send) {
  let last: string | null = null;
  return (scene: Scene | null) => {
    // 窗口正在关、或别的对话框挡着时，这一课还没有变。
    if (scene && isQuiet(scene)) return;
    const now = scene?.id === "stayAsk" || scene?.id === "stayClose" ? scene.id : "gone";
    if (now === last) return;
    last = now;
    tell(now === "gone" ? { kind: "gone", early: false } : { kind: "cue", cue: { scene: now } });
  };
}
