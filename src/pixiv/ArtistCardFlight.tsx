import { useCallback, useEffect, useLayoutEffect, useRef } from "react";
import { reducedNow } from "../ui/reducedMotion";
import { type Flight, measure, type Side, startFlight, takeFocus } from "./paperFlight";

const HERO_NAME = ".pw-artist-hero-name";

/**
 * 画师名录的卡片与画师页卷首名片是同一张纸：点卡片，它拉宽成名片，名字跟过去；返回时缩回那张卡片。
 * 飞的这张盖在两面墙上面，点不到；真的卡片与名片这时透明地待在原位，照常能点。
 * 只在卡片和名片都看得见时飞；其余时候照各处之间的切换来（HeldViews）。
 */
export function ArtistCardFlight({
  viewKey,
  indexKey,
  artistId,
  scopeKey,
  onCarry,
}: {
  viewKey: string;
  /** 名录那一处的 key；另一头是 `indexKey + artistId`。 */
  indexKey: string;
  /** 正在看的画师；在名录里时为空。 */
  artistId: string | null;
  /** 一变（开关安全模式）当场收掉：飞着的这张照的是原来的样子。 */
  scopeKey: unknown;
  /** 有卡片接着时给这一处的 key，旧的一面不必等新的有内容，当场退场；没有时为空。 */
  onCarry: (viewKey: string | null) => void;
}) {
  const layer = useRef<HTMLDivElement>(null);
  const flight = useRef<Flight | null>(null);
  const flying = useRef<string | null>(null);
  const last = useRef({ viewKey, artistId });
  const land = useCallback(() => {
    flight.current?.end();
    flight.current = null;
  }, []);

  useLayoutEffect(() => {
    const from = last.current;
    last.current = { viewKey, artistId };
    if (from.viewKey === viewKey) return;
    const opening = from.viewKey === indexKey && artistId !== null && viewKey === indexKey + artistId;
    const closing = viewKey === indexKey && from.artistId !== null && from.viewKey === indexKey + from.artistId;
    const id = opening ? artistId : closing ? from.artistId : null;
    const host = layer.current;
    if (id === null || !host) {
      land();
      return onCarry(null);
    }
    const page = host.parentElement!;
    takeFocus(opening ? heroOf(page, id)?.querySelector<HTMLElement>(HERO_NAME) : cardOf(page, id));
    if (!flight.current || flying.current !== id) {
      land();
      flying.current = id;
      flight.current = cardFlight(host, id, opening ? 0 : 1);
    }
    onCarry(flight.current ? viewKey : null);
    if (!flight.current) return;
    flight.current.go(opening ? 1 : 0, () => {
      flight.current = null;
    });
  }, [viewKey, artistId, indexKey, land, onCarry]);

  // biome-ignore lint/correctness/useExhaustiveDependencies(scopeKey): 一变就收掉
  useEffect(() => land, [scopeKey, land]);

  return <div ref={layer} className="pw-flight" aria-hidden="true" inert />;
}

const cardOf = (page: HTMLElement, id: string) => page.querySelector<HTMLElement>(`.pw-dir-card[data-user-id="${id}"]`);
const heroOf = (page: HTMLElement, id: string) =>
  page.querySelector<HTMLElement>(`.pw-artist-hero[data-user-id="${id}"]`);

/** 0 在卡片，1 在名片。 */
function cardFlight(host: HTMLElement, id: string, start: 0 | 1): Flight | null {
  const page = host.parentElement!;
  const card: Side = { find: () => cardOf(page, id), label: ".pw-dir-name" };
  const hero: Side = { find: () => heroOf(page, id), label: HERO_NAME };
  // 减弱动效：不移动，旧的一面短短淡掉（pixiv.css）。
  if (reducedNow()) {
    const seen = [card, hero].every((side) => measure(side, host.getBoundingClientRect()));
    return seen ? { go: (_, landed) => landed(), end: () => {}, shot: () => ({ end: null!, face: null }) } : null;
  }
  const name = () => (hero.find() ?? card.find())?.querySelector(".k-name")?.textContent ?? "";
  return startFlight(host, card, hero, name, start);
}
