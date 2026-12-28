import { type Ref, useImperativeHandle, useLayoutEffect, useRef } from "react";
import { tokenMs } from "../ui/motion";
import { reducedNow } from "../ui/reducedMotion";
import { type Shot, shoot, startFlight, takeFocus, useFlight } from "./paperFlight";

export type SearchFlightHandle = { submit: () => void; close: (byKeyboard: boolean) => void };
type Props = { word: string | null; viewKey: string; searching: boolean; ref: Ref<SearchFlightHandle> };
const CAPSULE = ".pw-top-left > .pw-result-capsule";
const DOCK = '.pw-dock [data-dock-id="search"] > button';

export function SearchFlight({ word, viewKey, searching, ref }: Props) {
  const { layer, flight } = useFlight();
  const leaving = useRef<{ shot: Shot | null; word: string; focus: boolean } | null>(null);
  const shown = useRef(viewKey);
  useImperativeHandle(ref, () => {
    const leave = (selector: string, label: string, focus: boolean) => {
      const host = layer.current!;
      const rect = host.getBoundingClientRect();
      const el = host.parentElement!.querySelector<HTMLElement>(selector);
      const shot = reducedNow() ? null : (flight.current?.shot(rect) ?? shoot(rect, el, label, word ?? undefined));
      leaving.current = { shot, word: word ?? "", focus };
    };
    return {
      submit: () => leave(".pw-dock-search", "input", true),
      close: (keyboard) => leave(CAPSULE, ".pw-top-text", keyboard),
    };
  }, [layer, flight, word]);

  // 同词再查也会有新的起点。鼠标关闭时不抢焦点，避免 Dock 提示停留。
  useLayoutEffect(() => {
    const from = leaving.current;
    leaving.current = null;
    if (from || searching || shown.current !== viewKey) flight.current?.end();
    shown.current = viewKey;
    if (!from) return;
    const host = layer.current!;
    const target = host.parentElement!.querySelector<HTMLElement>(word === null ? DOCK : CAPSULE);
    if (from.focus) takeFocus(target);
    if (reducedNow()) {
      if (word !== null) target?.animate?.({ opacity: [0, 1] }, tokenMs("--t-calm"));
      return;
    }
    if (!from.shot) return;
    const to = shoot(host.getBoundingClientRect(), target, word ? ".pw-top-text" : undefined, word ?? undefined);
    if (!to) return;
    flight.current = startFlight(host, from.shot, to, word ?? from.word, 0, () => {
      flight.current = null;
    });
    flight.current.go(1);
  });
  return <div ref={layer} className="pw-flight is-over-dock" aria-hidden="true" inert />;
}
