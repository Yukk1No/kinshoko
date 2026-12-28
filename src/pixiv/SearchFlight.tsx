import { type Ref, useEffect, useImperativeHandle, useLayoutEffect, useRef } from "react";
import { tokenMs } from "../ui/motion";
import { reducedNow } from "../ui/reducedMotion";
import { type Flight, type Shot, type Side, shoot, startFlight, takeFocus } from "./paperFlight";

export type SearchFlightHandle = {
  /** 就要按搜索框里的词去查了：照下搜索框，结果条出来时从那里起飞。 */
  submit: () => void;
  /** 就要关掉结果了：照下结果条，缩回 Dock 上的搜索。只有用键盘关的才把焦点交给它：鼠标关的会让它的提示一直开着。 */
  close: (byKeyboard: boolean) => void;
};

const FIELD: Side = { find: () => null, label: "input" };
const CAPSULE = ".pw-top-left > .pw-result-capsule";
const DOCK_ITEM = '.pw-dock [data-dock-id="search"] > button';

/**
 * 搜索框与左上的结果条是同一样东西：按回车，它带着词移到左上角收成结果条；关掉结果时缩回 Dock 上的搜索。
 * 不是从搜索框来、也不是关掉结果（例如直接去了别处）时不飞。
 */
export function SearchFlight({
  word,
  viewKey,
  searching,
  ref,
}: {
  word: string | null;
  viewKey: string;
  searching: boolean;
  ref: Ref<SearchFlightHandle>;
}) {
  const layer = useRef<HTMLDivElement>(null);
  const flight = useRef<Flight | null>(null);
  const leaving = useRef<{ shot: Shot | null; word: string; focus: boolean } | null>(null);
  const shown = useRef({ word, viewKey });

  useImperativeHandle(ref, () => {
    const page = () => layer.current?.parentElement;
    const leave = (side: Side, text: string, focus: boolean) => {
      if (!layer.current) return;
      const shot = reducedNow() ? null : (flight.current?.shot() ?? shoot(side, layer.current));
      leaving.current = { shot, word: text, focus };
    };
    return {
      submit() {
        const field = page()?.querySelector<HTMLElement>(".pw-dock-search") ?? null;
        leave({ ...FIELD, find: () => field }, "", true);
      },
      close(byKeyboard) {
        const text = shown.current.word ?? "";
        leave(
          { find: () => page()?.querySelector(CAPSULE) ?? null, label: ".pw-top-text", word: text },
          text,
          byKeyboard,
        );
      },
    };
  }, []);

  // 每次渲染都看：同一个词再查一次也算。
  useLayoutEffect(() => {
    const from = leaving.current;
    leaving.current = null;
    const changed = shown.current.viewKey !== viewKey;
    shown.current = { word, viewKey };
    const host = layer.current;
    // 关结果后词已清空，飞回途中换去处或重新编辑也要收掉旧纸片。
    if (from || changed || searching) {
      flight.current?.end();
      flight.current = null;
    }
    if (!from || !host) return;
    const page = host.parentElement!;
    const text = word ?? from.word;
    const to: Side =
      word === null
        ? { find: () => page.querySelector(DOCK_ITEM), label: null, open: true }
        : { find: () => page.querySelector(CAPSULE), label: ".pw-top-text", word };
    if (from.focus) takeFocus(to.find());
    if (reducedNow()) {
      // 减弱动效：不移动，结果条短短淡入。
      if (word !== null) to.find()?.animate?.({ opacity: [0, 1] }, tokenMs("--t-calm"));
      return;
    }
    if (!from.shot) return;
    const start: Side = { ...FIELD, shot: from.shot };
    flight.current = startFlight(host, start, to, text, 0);
    flight.current?.go(1, () => {
      flight.current = null;
    });
  });

  useEffect(() => () => flight.current?.end(), []);

  return <div ref={layer} className="pw-flight is-over-dock" aria-hidden="true" inert />;
}
