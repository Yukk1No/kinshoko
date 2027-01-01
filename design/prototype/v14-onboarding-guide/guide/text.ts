import type { StepId } from "../world/store";

export const NAMES: Record<StepId, string> = { add: "放图", find: "找图", pin: "钉图", shot: "截图", stay: "关了再开" };
/** 书签标志的外形，12 × 17。 */
export const BOOKMARK = "M1.5 1h9a.5.5 0 0 1 .5.5v13.6a.4.4 0 0 1-.66.3L6 12l-4.34 3.4a.4.4 0 0 1-.66-.3V1.5a.5.5 0 0 1 .5-.5z";
