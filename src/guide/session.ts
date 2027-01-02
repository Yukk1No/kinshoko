import type { GuideItem } from "../bindings/GuideItem";
import {
  advance,
  answer,
  beginSession,
  goOn,
  type GuideSettings,
  type GuideSignals,
  NO_SIGHT,
  type Plan,
  type Session,
  type Sight,
  skip,
} from "./flow";

// 教程条这一边的状态：信号、主窗口的样子、这次要做什么。每来一条消息都重新推一遍流程。

export type GuideState = {
  signals: GuideSignals | null;
  sight: Sight;
  plan: Plan | null;
  steps: readonly GuideItem[] | null;
  session: Session | null;
};
export const START: GuideState = { signals: null, sight: NO_SIGHT, plan: null, steps: null, session: null };

export type GuideEvent =
  | { kind: "signals"; signals: GuideSignals }
  | { kind: "sight"; sight: Sight }
  | { kind: "steps"; steps: readonly GuideItem[] }
  | { kind: "begin"; plan: Plan }
  | { kind: "skip" }
  | { kind: "next" }
  | { kind: "answer"; settings: GuideSettings };

export function reduceGuide(state: GuideState, event: GuideEvent): GuideState {
  let next = state;
  switch (event.kind) {
    case "signals":
      next = { ...state, signals: event.signals };
      // 主窗口关了，它最后报的样子就不算数了。
      if (!event.signals.mainOpen) next.sight = NO_SIGHT;
      break;
    case "sight":
      next = { ...state, sight: event.sight };
      break;
    case "steps":
      next = { ...state, steps: event.steps };
      break;
    case "begin":
      // 主窗口重新打开时会再说一次“接着做”；正做着就不从头来。
      if (event.plan.mode === "resume" && state.session?.todo.length) return state;
      next = { ...state, plan: event.plan, session: null };
      break;
    case "skip":
      if (state.session) next = { ...state, session: skip(state.session, state.sight) };
      break;
    case "next":
      if (state.session) next = { ...state, session: goOn(state.session) };
      break;
    case "answer":
      if (state.session) next = { ...state, session: answer(state.session, event.settings) };
      break;
  }
  const { signals, steps, plan, sight } = next;
  if (!signals || !steps || !plan) return next;
  const session = advance(next.session ?? beginSession(plan, steps, signals), signals, sight);
  return session === next.session ? next : { ...next, session };
}
