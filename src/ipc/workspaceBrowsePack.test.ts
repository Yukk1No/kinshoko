import { expect, it } from "vitest";
import { decodeWorkspaceBrowsePack } from "./workspaceBrowsePack";

// Same bytes as the Rust encoder fixture. Includes a repeated image ID and an optional placeholder.
function frame() {
  const header = new TextEncoder().encode(JSON.stringify([
    { revision: "r", libraries: [] }, null, 1, null, ["sha", "庫", "row", "p", "名"], [[1, 4]],
  ]));
  const bytes = [75, 66, 80, 1];
  const word = (n: number) => bytes.push(n & 255, (n >>> 8) & 255, (n >>> 16) & 255, n >>> 24);
  word(header.length);
  bytes.push(...header);
  word(1);
  // Card flags, identity, size, display library and image, placeholder, sources.
  bytes.push(3);
  for (const n of [0, 17, 24, 1, 2, 3, 1]) word(n);
  bytes.push(1);
  for (const n of [0, 2]) word(n);
  return new Uint8Array(bytes);
}

it("decodes little-endian indices, Unicode, repeated sources and omitted fields", () => {
  expect(decodeWorkspaceBrowsePack(frame().buffer)).toStrictEqual({
    status: { revision: "r", libraries: [] }, nextCursor: null, total: 1,
    cards: [{ id: "sha", width: 17, height: 24, libraryId: "庫", imageId: "row",
      placeholder: "p", adult: true, sources: [{ libraryId: "庫", libraryName: "名",
        imageId: "row", matches: true, deleted: false, unavailable: null }] }],
  });
});

it("rejects incomplete or unrecognized packets", () => {
  expect(() => decodeWorkspaceBrowsePack(frame().slice(0, -1).buffer)).toThrow();
  expect(() => decodeWorkspaceBrowsePack(new ArrayBuffer(8))).toThrow();
});
