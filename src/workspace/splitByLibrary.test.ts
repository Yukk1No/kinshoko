import { expect, it } from "vitest";
import type { WorkspaceCard } from "../bindings/WorkspaceCard";
import { splitByLibrary } from "./splitByLibrary";

const card = (id: string, ...libraries: string[]): WorkspaceCard => ({
  id,
  width: 1,
  height: 1,
  adult: false,
  libraryId: libraries[0],
  imageId: id,
  sources: libraries.map((libraryId) => ({
    libraryId,
    libraryName: `库${libraryId}`,
    imageId: id,
    unavailable: null,
    matches: true,
    deleted: false,
  })),
});
const one = (item: WorkspaceCard) => ({ id: item.id, cards: [item] });

it("按图库分开，顺序是第一次出现的顺序", () => {
  const { shares, several } = splitByLibrary([one(card("a", "2")), one(card("b", "1")), one(card("c", "2"))]);
  expect(shares.map((share) => [share.libraryName, share.ids])).toEqual([
    ["库2", ["a", "c"]],
    ["库1", ["b"]],
  ]);
  expect(several).toBe(0);
});

it("几个图库都有的图不算进任何一个", () => {
  const { shares, several } = splitByLibrary([one(card("a", "1")), one(card("m", "1", "2"))]);
  expect(shares.map((share) => share.ids)).toEqual([["a"]]);
  expect(several).toBe(1);
});

it("整摞留下时仍选那一摞，张数按里面的页算", () => {
  const { shares } = splitByLibrary([{ id: "cover", cards: [card("cover", "1"), card("p1", "1")] }]);
  expect(shares[0].ids).toEqual(["cover"]);
  expect(shares[0].cards).toHaveLength(2);
});
