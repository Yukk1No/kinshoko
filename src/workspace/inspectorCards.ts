import type { BrowserCard } from "../wall/Wall";
import { viewedPage } from "../wall/imageSets";
import { isLeafSelection } from "./localLeaves";

type Location = { card: BrowserCard; order: number; stackId?: string };

/** 冻结选择只认摘要，最多定位正在看的页或唯一一张，不建整墙索引。 */
export function frozenPage(loadedCards: readonly BrowserCard[], id: string) {
  for (const card of loadedCards) {
    if (card.id === id) return viewedPage(card);
    const page = card.set?.pages.find((page) => page.id === id);
    if (page) return page;
  }
}

/** 同一批已读卡片首次需要定位时才建索引。封面保留整摞，内页记住关查看器时回到哪一摞。 */
export function inspectorCards(loadedCards: readonly BrowserCard[]) {
  let locations: Map<string, Location> | undefined;
  function index() {
    if (locations) return locations;
    const byId = new Map<string, Location>();
    for (const card of loadedCards) {
      byId.set(card.id, { card, order: byId.size });
      const pages = card.set?.pages;
      if (!pages) continue;
      for (let i = 1; i < pages.length; i++) {
        const page = pages[i];
        byId.set(page.id, { card: page, order: byId.size, stackId: card.id });
      }
    }
    locations = byId;
    return byId;
  }

  function ordered(selection: ReadonlySet<string>) {
    const matches: Location[] = [];
    if (!selection.size) return matches;
    const byId = index();
    // 少量选择只排命中的卡片。选择密集时直接沿索引的墙序读，免去排序。
    if (selection.size * Math.log2(selection.size) < byId.size) {
      for (const id of selection) {
        const location = byId.get(id);
        if (location) matches.push(location);
      }
      matches.sort((a, b) => a.order - b.order);
    } else {
      for (const [id, location] of byId) if (selection.has(id)) matches.push(location);
    }
    return matches;
  }

  function project(selection: ReadonlySet<string>) {
    const leaves = isLeafSelection(selection);
    const picked = [];
    const cards: BrowserCard[] = [];
    for (const { card, stackId } of ordered(selection)) {
      if (!leaves && stackId && selection.has(stackId)) continue;
      const pages = leaves ? [viewedPage(card)] : (card.set?.pages ?? [card]);
      picked.push({ id: card.id, cards: pages });
      for (const page of pages) cards.push(page);
    }
    return { cards, picked };
  }

  return { locate: (id: string) => index().get(id), project };
}
