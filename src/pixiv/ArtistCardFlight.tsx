import { useLayoutEffect, useRef } from "react";
import { reducedNow } from "../ui/reducedMotion";
import { shoot, startFlight, takeFocus, useFlight } from "./paperFlight";

type Props = {
  viewKey: string;
  indexKey: string;
  artistId: string | null;
  scopeKey: unknown;
  onCarry: (viewKey: string | null) => void;
};

/** 只在名录与单画师之间交接；途中返回沿原轨迹掉头。 */
export function ArtistCardFlight({ viewKey, indexKey, artistId, scopeKey, onCarry }: Props) {
  const { layer, flight } = useFlight(scopeKey);
  const last = useRef({ viewKey, artistId });
  const flying = useRef<string | null>(null);
  useLayoutEffect(() => {
    const from = last.current;
    last.current = { viewKey, artistId };
    if (from.viewKey === viewKey) return;
    const id = from.viewKey === indexKey ? artistId : viewKey === indexKey ? from.artistId : null;
    if (!id || id !== flying.current) flight.current?.end();
    if (!id) return onCarry(null);
    const host = layer.current!;
    const page = host.parentElement!;
    const find = (cls: string) => page.querySelector<HTMLElement>(`.${cls}[data-user-id="${id}"]`);
    const card = find("pw-dir-card");
    const hero = find("pw-artist-hero");
    takeFocus(artistId ? hero?.querySelector(".pw-artist-hero-name") : card);
    if (!flight.current) {
      const rect = host.getBoundingClientRect();
      const a = shoot(rect, card, ".pw-dir-name");
      const b = shoot(rect, hero, ".pw-artist-hero-name");
      if (!a || !b) return onCarry(null);
      if (reducedNow()) return onCarry(viewKey);
      flying.current = id;
      flight.current = startFlight(host, a, b, null, artistId ? 0 : 1, () => {
        flight.current = null;
      });
    }
    onCarry(viewKey);
    flight.current.go(artistId ? 1 : 0);
  }, [viewKey, artistId, indexKey, onCarry, layer, flight]);
  return <div ref={layer} className="pw-flight" aria-hidden="true" inert />;
}
