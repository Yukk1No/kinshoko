// 教程条这一侧需要原生做的两件事：开关小窗口，和数清画师真的做成了什么（src-tauri/src/onboarding.rs）。
import { commands } from "../bindings/commands";
import { logFailure } from "../runLog";

/** 已经开着时什么也不做；主窗口不在时不开。 */
export const showGuideStrip = () =>
  void commands.onboarding.showGuide().catch((error) => logFailure("showGuide", error));
export const hideGuideStrip = () =>
  void commands.onboarding.hideGuide().catch((error) => logFailure("hideGuide", error));
