import type { TypedReplies } from "../test/backend";
import type { WorkspaceCard } from "../bindings/WorkspaceCard";
import type { SelectionSummary } from "../bindings/SelectionSummary";

export function frozenFixture(read: () => WorkspaceCard[] | Promise<WorkspaceCard[]>) {
  let serial = 0;
  const selections = new Map<string, WorkspaceCard[]>();
  const span = (rows: WorkspaceCard[], first: number, last: number) =>
    rows.slice(Math.min(first, last), Math.max(first, last) + 1).flatMap((c) => c.set?.pages ?? [c]);
  const leaves = async () => (await read()).flatMap((c) => c.set?.pages ?? [c]);
  const store = (cards: WorkspaceCard[]) => {
    const handle = String(++serial);
    selections.set(handle, cards);
    return summary(handle);
  };
  const summary = (handle: string): SelectionSummary => {
    const cards = selections.get(handle)!;
    const counts = new Map<string, number>();
    for (const c of cards) counts.set(c.libraryId, (counts.get(c.libraryId) ?? 0) + 1);
    const libraries = [...counts].map(([libraryId, count]) => ({ libraryId, count, unavailable: false }));
    const multiSourceCount = cards.filter((c) => c.sources.length > 1).length;
    return {
      handle,
      revision: String(serial),
      count: cards.length,
      libraries,
      multiSourceCount,
      soleLibrary: libraries.length === 1 && !multiSourceCount ? libraries[0].libraryId : null,
      hiddenBySafeMode: 0,
      stackedPages: 0,
    };
  };
  return {
    workspace_selection_freeze: async ({ seed }) => {
      const cards = await leaves();
      return store(
        seed.kind === "ids"
          ? cards.filter((c) => seed.ids.includes(c.id))
          : seed.kind === "range"
            ? span(await read(), seed.anchor, seed.target)
            : cards,
      );
    },
    workspace_selection_mutate: async ({ handle, mutation }) => {
      const current = selections.get(handle)!;
      const cards = await leaves();
      if (mutation.kind === "reproject") {
        const present = new Set(cards.map((c) => c.id));
        selections.delete(handle);
        return store(current.filter((c) => present.has(c.id)));
      }
      if (mutation.kind === "range") {
        const changed = span(await read(), mutation.anchor, mutation.target);
        const next = new Map((mutation.edit === "replace" ? [] : current).map((c) => [c.id, c]));
        for (const card of changed) {
          if (mutation.edit === "exclude") next.delete(card.id);
          else next.set(card.id, card);
        }
        selections.set(handle, [...next.values()]);
      }
      if (mutation.kind === "sources") {
        const next = new Map(current.map((c) => [c.id, c]));
        for (const id of mutation.excluded) next.delete(id);
        for (const target of mutation.included) {
          const card = cards.find((c) => c.id === target.contentId);
          if (card) next.set(card.id, card);
        }
        selections.set(handle, [...next.values()]);
      }
      serial++;
      return summary(handle);
    },
    workspace_selection_summary: ({ handle, ids }) => {
      const members = new Set(selections.get(handle)!.map((c) => c.id));
      return { summary: summary(handle), ids: (ids ?? []).map((id) => members.has(id)), rows: [] };
    },
    workspace_selection_action_chunk: ({ handle, limit, cursor, onChunk, libraryId }) => {
      const cards = selections.get(handle)!;
      const start = Number(cursor);
      const targets = [];
      let skipped = 0;
      let index = start;
      while (index < cards.length && targets.length < limit) {
        const card = cards[index++];
        const source = card.sources.find((s) => s.libraryId === (libraryId ?? card.libraryId) && !s.unavailable);
        if (source) targets.push({ contentId: card.id, imageId: source.imageId, libraryId: source.libraryId });
        else skipped++;
      }
      onChunk.onmessage({ targets, skipped, next: index < cards.length ? String(index) : null });
      return null;
    },
    workspace_selection_release: ({ handle }) => {
      selections.delete(handle);
      return null;
    },
  } satisfies TypedReplies;
}
