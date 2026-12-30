import { expect, it } from "vitest";
import { decodeWorkspaceBrowsePack } from "./workspaceBrowsePack";

// Same bytes as the Rust encoder fixture. Includes a repeated image ID and an optional placeholder.
function frame(stacked = false) {
  const header = new TextEncoder().encode(
    JSON.stringify([
      { revision: "r", libraries: [] },
      stacked ? "next" : null,
      1,
      stacked ? 2 : null,
      ["sha", "庫", "row", "p", "名"],
      [[1, 4]],
      stacked ? null : { ready: 7, pending: 2, version: 3 },
    ]),
  );
  const bytes = [75, 66, 80, 1];
  const word = (n: number) => bytes.push(n & 255, (n >>> 8) & 255, (n >>> 16) & 255, n >>> 24);
  word(header.length);
  bytes.push(...header);
  word(1);
  // Card flags, identity, size, display library and image, placeholder, sources.
  bytes.push(stacked ? 7 : 3);
  for (const n of [0, 17, 24, 1, 2, 3, 1]) word(n);
  bytes.push(1);
  for (const n of [0, 2]) word(n);
  if (stacked) {
    word(2); // set key
    word(2); // inner cards
    for (const id of [0, 4]) {
      bytes.push(0);
      for (const n of [id, 17, 24, 1, 2, 2]) word(n);
      bytes.push(1);
      word(0);
      word(2);
      bytes.push(6); // deleted, unavailable, does not match
      word(0);
      word(4);
      const error = new TextEncoder().encode(JSON.stringify({ code: "system", detail: "offline" }));
      word(error.length);
      bytes.push(...error);
    }
  }
  return new Uint8Array(bytes);
}

it("decodes little-endian indices, Unicode, repeated sources and omitted fields", () => {
  expect(decodeWorkspaceBrowsePack(frame().buffer)).toStrictEqual({
    status: { revision: "r", libraries: [] },
    nextCursor: null,
    total: 1,
    palettes: { ready: 7, pending: 2, version: 3 },
    cards: [
      {
        id: "sha",
        width: 17,
        height: 24,
        libraryId: "庫",
        imageId: "row",
        placeholder: "p",
        adult: true,
        sources: [
          { libraryId: "庫", libraryName: "名", imageId: "row", matches: true, deleted: false, unavailable: null },
        ],
      },
    ],
  });
});

it("rejects incomplete or unrecognized packets", () => {
  expect(() => decodeWorkspaceBrowsePack(frame().slice(0, -1).buffer)).toThrow();
  expect(() => decodeWorkspaceBrowsePack(new ArrayBuffer(8))).toThrow();
});

it("preserves stack order, offline failures, independent source flags and the cursor", () => {
  const page = decodeWorkspaceBrowsePack(frame(true).buffer);
  expect([page.total, page.images, page.nextCursor]).toEqual([1, 2, "next"]);
  expect(page).not.toHaveProperty("palettes");
  const set = page.cards[0].set!;
  expect(set.key).toBe("row");
  expect(set.pages.map((card) => card.id)).toEqual(["sha", "名"]);
  expect(set.pages[0]).not.toHaveProperty("placeholder");
  expect(set.pages[0]).not.toHaveProperty("set");
  expect(set.pages[0].sources[1]).toStrictEqual({
    libraryId: "庫",
    libraryName: "名",
    imageId: "名",
    matches: false,
    deleted: true,
    unavailable: { code: "system", detail: "offline" },
  });
});
