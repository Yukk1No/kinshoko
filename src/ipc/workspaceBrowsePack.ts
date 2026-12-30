import type { WorkspaceCard } from "../bindings/WorkspaceCard";
import type { WorkspacePage } from "../bindings/WorkspacePage";
import type { WorkspaceSource } from "../bindings/WorkspaceSource";

// The Windows Release measurement injects this exact decoder into the WebView.
export function decodeWorkspaceBrowsePack(buffer: ArrayBuffer): WorkspacePage {
  const bytes = new Uint8Array(buffer);
  const view = new DataView(buffer);
  const utf8 = new TextDecoder("utf-8", { fatal: true });
  let at = 0;
  function word() {
    const result = view.getUint32(at, true);
    at += 4;
    return result;
  }
  function json(): unknown {
    const len = word();
    const start = at;
    at += len;
    if (at > bytes.length) throw new Error("Incomplete browse frame");
    return JSON.parse(utf8.decode(bytes.subarray(start, at)));
  }
  if (word() !== 0x0150424b) throw new Error("Unknown browse frame");
  const [status, nextCursor, total, images, strings, libraries, palettes] = json() as [
    WorkspacePage["status"],
    string | null,
    number,
    number | null,
    string[],
    [number, number][],
    WorkspacePage["palettes"] | null,
  ];
  function text(index: number) {
    const value = strings[index];
    if (value === undefined) throw new Error("Invalid browse string index");
    return value;
  }
  function cards(): WorkspaceCard[] {
    const result: WorkspaceCard[] = [];
    const count = word();
    for (let i = 0; i < count; i++) {
      const flags = view.getUint8(at++);
      const id = text(word());
      const width = word();
      const height = word();
      const libraryId = text(word());
      const imageId = text(word());
      const placeholder = flags & 2 ? text(word()) : undefined;
      const sources: WorkspaceSource[] = [];
      const sourceCount = word();
      for (let j = 0; j < sourceCount; j++) {
        const state = view.getUint8(at++);
        const [libId, name] = libraries[word()];
        sources.push({
          libraryId: text(libId),
          libraryName: text(name),
          imageId: text(word()),
          unavailable: state & 4 ? (json() as WorkspaceSource["unavailable"]) : null,
          matches: Boolean(state & 1),
          deleted: Boolean(state & 2),
        });
      }
      const card: WorkspaceCard = { id, width, height, adult: Boolean(flags & 1), libraryId, imageId, sources };
      if (placeholder !== undefined) card.placeholder = placeholder;
      if (flags & 4) card.set = { key: text(word()), pages: cards() };
      result.push(card);
    }
    return result;
  }
  const page: WorkspacePage = { cards: cards(), nextCursor, total, status };
  if (images !== null) page.images = images;
  if (palettes) page.palettes = palettes;
  if (at !== bytes.length) throw new Error("Unexpected browse frame suffix");
  return page;
}
