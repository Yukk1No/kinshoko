import { expect, it } from "vitest";
import { workspaceCard } from "../test/workspacePage";
import { memberWindow, sourceEdits, wallSpan } from "./selectionSpan";

const image = (id: string) => workspaceCard({ id, width: 1, height: 1 });
it("reads no hidden pages of a collapsed stack and only the requested window of an open tray", () => {
  const first = image("cover");
  let reads = 0;
  const pages = new Proxy(Array<typeof first>(100_000), {
    get(array, key, receiver) {
      if (typeof key === "string" && /^\d+$/.test(key)) {
        ++reads;
        return image(key);
      }
      return Reflect.get(array, key, receiver);
    },
  });
  const cards = [image("before"), { ...first, set: { key: "stack", pages } }, image("after")];
  expect(memberWindow(cards, null, 0)).toEqual(["before", "cover", "after"]);
  expect(reads).toBe(0);
  const window = memberWindow(cards, "stack", 99_995);
  expect(window).toEqual(["99994", "99995", "99996", "99997", "99998", "99999", "after"]);
  expect(reads).toBe(6);
  const part = wallSpan(cards, cards, null, 1, 1);
  expect([part.anchor, part.target, part.partial]).toEqual([1, 1, false]);
  const edits = sourceEdits(part.leaves(), false);
  expect(edits.next().value).toMatchObject({
    kind: "sources",
    excluded: Array.from({ length: 500 }, (_, i) => String(i)),
  });
  expect(reads).toBe(506);
});
