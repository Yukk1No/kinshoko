import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { tokenMs } from "../ui/motion";

export const HOLD_LIMIT_MS = 1000;

type Source = { key: string; group?: string };
type Options = { cancel?: boolean; defer?: boolean; group?: string; calm?: boolean };
type Handoff<T> = {
  current: string;
  resetKey: unknown;
  previous: T | null;
  phase: "hold" | "fade" | "away";
};

// Keep the last visible source across intermediate destinations. Each destination
// owns its deadline and callbacks, so a late image cannot release a newer hold.
export function useHeldView<T extends Source>(
  current: string,
  resetKey: unknown,
  source: T | null,
  ready: boolean,
  { cancel, defer, group, calm }: Options,
) {
  const latest = useRef<T | null>(null);
  useLayoutEffect(() => {
    latest.current = source;
  }, [source]);
  const [state, set] = useState<Handoff<T>>({ current, resetKey, previous: null, phase: "away" });
  const { previous, phase } = state;
  if (current !== state.current || resetKey !== state.resetKey || (cancel && previous)) {
    const old = phase === "hold" ? previous : latest.current;
    const keep = !cancel && resetKey === state.resetKey && old && old.key !== current;
    set({ current, resetKey, previous: keep ? old : null, phase: keep ? "hold" : "away" });
  } else if (phase === "hold" && ready && !defer) set({ ...state, phase: "fade" });

  const retain = phase === "fade" && !!previous?.group && previous.group === group;
  const advance = useCallback(
    (phase: Handoff<T>["phase"], previous = state.previous) =>
      set((s) => (s === state ? { ...s, phase, previous } : s)),
    [state],
  );
  useLayoutEffect(() => {
    if (phase === "away") return;
    const delay = phase === "hold" ? HOLD_LIMIT_MS : tokenMs(calm ? "--t-calm" : "--t-fast");
    const finish = () => (phase === "hold" ? advance("fade") : advance("away", retain ? previous : null));
    const timer = window.setTimeout(finish, delay);
    return () => clearTimeout(timer);
  }, [advance, phase, previous, calm, retain]);

  return {
    previous,
    held: phase === "away" ? null : previous,
    fading: phase === "fade",
    wait: phase === "hold" && ready && defer,
    fade: () => advance("fade"),
    discard: () => advance("away", null),
  };
}
