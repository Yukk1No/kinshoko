// 看图取色：移动时只有小牌，点一下停住展开成色样纸；C 复制、Enter 找同色；Esc 一层层退，图和缩放都不动。
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { mockConvertFileSrc } from "@tauri-apps/api/mocks";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ImageDetail } from "../bindings/ImageDetail";
import { ColorFindContext } from "../colors/colorFind";
import { colorReplies, countOf } from "../colors/colors.fixtures";
import { NO_COLORS } from "../colors/colorSearch";
import { fakeBackend } from "../test/backend";
import { workspaceCard } from "../test/workspacePage";
import { Viewer } from "./Viewer";

vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async () => () => {}) }));

const detail = (id: string): ImageDetail => ({
  id,
  originalName: `${id}.png`,
  width: 800,
  height: 600,
  folders: [],
  note: { manual: null, sources: [] },
  collectedAt: 0,
  sourceLinks: [],
  deletedAt: null,
  rating: { imageId: id, suggested: null, manual: null, effective: null },
  versions: { previous: null, newer: [] },
  taggingFailure: null,
});
const card = { id: "a", width: 800, height: 600, thumbnail: "", adult: false };
const HEX = "#EC9FA9";

let written: string[];
let backend: ReturnType<typeof fakeBackend>;
let reads: { removeAttribute: (name: string) => void; onload: (() => void) | null; onerror: (() => void) | null }[];
beforeEach(() => {
  mockConvertFileSrc("windows");
  written = [];
  reads = [];
  vi.stubGlobal("navigator", {
    ...navigator,
    clipboard: { writeText: async (text: string) => void written.push(text) },
  });
  vi.stubGlobal(
    "Image",
    class {
      src = "";
      removeAttribute = vi.fn();
      crossOrigin = "";
      naturalWidth = 800;
      naturalHeight = 600;
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      constructor() {
        reads.push(this);
      }
    },
  );
  Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get: () => 1000 });
  Object.defineProperty(HTMLElement.prototype, "clientHeight", { configurable: true, get: () => 800 });
  Object.defineProperty(window, "devicePixelRatio", { configurable: true, value: 1 });
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 1000, 800));
  HTMLElement.prototype.setPointerCapture = () => {};
  // 图上到处是同一种粉。大块的颜料不在这里画。
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(((_: string, options?: object) =>
    options
      ? {
          clearRect: () => {},
          drawImage: () => {},
          getImageData: () => ({
            data: new Uint8ClampedArray(Array.from({ length: 9 }, () => [236, 159, 169, 255]).flat()),
          }),
        }
      : null) as never);
  backend = fakeBackend({
    ...colorReplies,
    color_preview: (args: Parameters<typeof colorReplies.color_preview>[0]) => ({
      ...colorReplies.color_preview(args),
      cards: Array.from({ length: 5 }, (_, i) => workspaceCard({ id: `s${i}`, width: 90, height: 120 })),
    }),
    image: (args) => detail(args.imageId as string),
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const view = () => screen.getByRole("region", { name: "原图查看器" });
const stage = () => view().querySelector<HTMLElement>(".viewer-stage")!;
const picture = () => screen.getByAltText("正在查看的参考图");
const press = (key: string) => fireEvent.keyDown(view(), { key });
const live = () => document.querySelector(".drop-live");
const paper = () => screen.queryByRole("group", { name: "取到的颜色" });
const spot = { clientX: 560, clientY: 380, button: 0, pointerId: 1 };
const click = () => {
  fireEvent.pointerDown(stage(), spot);
  fireEvent.pointerUp(stage(), spot);
};
const settle = () => act(() => new Promise<void>((done) => setTimeout(done, 90)));

const onClose = vi.fn();
const onFindColor = vi.fn();
async function open({ held = true } = {}) {
  onClose.mockReset();
  onFindColor.mockReset();
  render(
    <ColorFindContext
      value={{
        search: NO_COLORS,
        toggle: () => {},
        source: {
          here: {
            scope: { kind: "all" },
            conditions: { conditions: [] },
            cursor: null,
            limit: 1,
            knownPlaceholders: [],
            stackSets: false,
          },
          safe: false,
          version: 4,
          ready: true,
          adopt: () => {},
          onError: () => {},
        },
        narrowed: false,
        findEverywhere: () => {},
      }}
    >
      <Viewer libraryId="L1" card={card} onClose={onClose} onFindColor={onFindColor} />
    </ColorFindContext>,
  );
  press("e");
  await act(async () => reads.at(-1)!.onload?.());
  fireEvent.pointerMove(stage(), spot);
  await settle();
  if (held) {
    click();
    await settle();
  }
}
const same = countOf({ all: [[236, 159, 169]], any: [], tolerance: "medium" });

describe("看图取色", () => {
  it("移动时只有小牌，写着色号和几张同色；点一下才展开色样纸", async () => {
    await open({ held: false });
    expect(live()!.textContent).toContain(HEX);
    expect(live()!.textContent).toContain(`${same} 张同色`);
    expect(paper()).toBeNull();
    click();
    await settle();
    expect(live()).toBeNull();
    const sheet = within(paper()!);
    expect(sheet.getByText(HEX)).toBeTruthy();
    expect(sheet.getByText(`库里有 ${same} 张同色图`)).toBeTruthy();
    expect(paper()!.querySelectorAll(".drop-thumbs img")).toHaveLength(5);
    // 停住以后指针再动，取到的颜色不变
    fireEvent.pointerMove(stage(), { ...spot, clientX: 20, clientY: 20 });
    expect(paper()).not.toBeNull();
  });

  it("拖动画面不算取色", async () => {
    await open({ held: false });
    fireEvent.pointerDown(stage(), spot);
    fireEvent.pointerUp(stage(), { ...spot, clientX: spot.clientX + 60 });
    expect(paper()).toBeNull();
  });

  it("C 复制色号：还在看图，色样纸留着，也没有开始找", async () => {
    await open();
    press("c");
    await waitFor(() => expect(written).toEqual([HEX]));
    expect(await within(paper()!).findByText("已复制")).toBeTruthy();
    expect(onFindColor).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("Esc 一层层退：先收色样纸，再放下吸管，最后才离开；画面大小不变", async () => {
    await open();
    const size = picture().parentElement!.getAttribute("style");
    press("Escape");
    expect(paper()).toBeNull();
    expect(view().classList.contains("is-dropping")).toBe(true);
    press("Escape");
    expect(view().classList.contains("is-dropping")).toBe(false);
    expect(picture().parentElement!.getAttribute("style")).toBe(size);
    expect(onClose).not.toHaveBeenCalled();
    press("Escape");
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("Enter 找同色，用的就是纸上那个色号；不动剪贴板", async () => {
    await open();
    press("Enter");
    expect(onFindColor).toHaveBeenCalledExactlyOnceWith(HEX.toLowerCase());
    expect(written).toEqual([]);
    const asked = backend.calls("color_preview").at(-1)!.args;
    expect(asked).toMatchObject({
      color: [236, 159, 169],
      limit: 5,
      query: { scope: { kind: "all" }, paletteVersion: 4 },
    });
  });

  it("读不了这张图时说明原因，吸管放下，图还开着", async () => {
    await open({ held: false });
    press("Escape");
    press("e");
    await act(async () => reads.at(-1)!.onerror?.());
    expect(await screen.findByText("无法读取这张图的颜色")).toBeTruthy();
    expect(view().classList.contains("is-dropping")).toBe(false);
    expect(onClose).not.toHaveBeenCalled();
  });

  it("没有地方找同色时，没有取色这个工具", async () => {
    render(<Viewer libraryId="L1" card={card} onClose={() => {}} />);
    press("e");
    expect(reads).toHaveLength(0);
    expect(screen.queryByRole("button", { name: "取色" })).toBeNull();
  });
});

it("discards the offscreen source when closed and waits for a new load on reopen", async () => {
  await open({ held: false });
  const image = reads.at(-1)!;
  press("e");
  expect(image.removeAttribute).toHaveBeenCalledWith("src");
  expect(image.onload).toBeNull();
  press("e");
  fireEvent.pointerMove(stage(), spot);
  expect(live()).toBeNull();
  await act(async () => reads.at(-1)!.onload?.());
  expect(live()).not.toBeNull();
});
