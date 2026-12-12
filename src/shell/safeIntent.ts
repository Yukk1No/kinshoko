import { createContext } from "react";

/**
 * 画师点过几次安全模式开关（由 useSafeMode 记，App 交给图库工作区）。查询视角在关闭时要等后端确认
 * （#183），开关快速点两下又回到原样，所以按旧画面做的事（返回查找、没走完的定位）看点击次数。
 */
export const SafeIntentContext = createContext(0);
