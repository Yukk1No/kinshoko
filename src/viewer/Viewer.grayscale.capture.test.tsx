import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { mockConvertFileSrc } from "@tauri-apps/api/mocks";
import { fakeBackend } from "../test/backend";
import { useCaptureSources } from "../desktop/captureSources";
import type { CaptureReferenceFrame } from "../bindings/CaptureReferenceFrame";
import { Viewer } from "./Viewer";

const events = vi.hoisted(() => new Map<string, (event: { payload: unknown }) => void>());
vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(async (name, callback) => {
    events.set(name, callback);
    return () => events.delete(name);
  }),
}));

const reports: CaptureReferenceFrame[] = [];
beforeEach(() => {
  reports.length = 0;
  Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get: () => 1000 });
  Object.defineProperty(HTMLElement.prototype, "clientHeight", { configurable: true, get: () => 800 });
  Object.defineProperty(window, "devicePixelRatio", { configurable: true, value: 1 });
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 1000, 800));
  mockConvertFileSrc("windows");
  fakeBackend.typed({
    image: () => new Promise(() => {}),
    report_capture_references: (args) => {
      reports.push(args.frame);
      return null;
    },
  });
});
afterEach(() => vi.restoreAllMocks());

const card = { id: "a", width: 800, height: 600, thumbnail: "", adult: false };

/** 查看器盖住的图片墙：查看器交出空清单时，它不能顶上来。 */
function Below() {
  useCaptureSources(() => [{ imageId: "wall" } as CaptureReferenceFrame["references"][number]], 0);
  return null;
}

async function capture() {
  const before = reports.length;
  await act(async () => events.get("capture-reference-request")!({ payload: { request: `r${before}` } }));
  await waitFor(() => expect(reports).toHaveLength(before + 1));
  return reports[before];
}

async function loaded() {
  const image = screen.getByAltText("正在查看的参考图");
  Object.defineProperties(image, {
    complete: { configurable: true, value: true },
    naturalWidth: { configurable: true, value: 800 },
    naturalHeight: { configurable: true, value: 600 },
    decode: { configurable: true, value: () => Promise.resolve() },
  });
  await act(async () => {
    fireEvent.load(image);
  });
}

it("黑白时截图拿不到原图来源，关掉后恢复；切换前后的两帧对不上", async () => {
  const tree = (id: string) => (
    <>
      <Below />
      <Viewer libraryId="L1" card={{ ...card, id }} onClose={() => {}} />
    </>
  );
  const { rerender } = render(tree("a"));
  await waitFor(() => expect(events.has("capture-reference-request")).toBe(true));
  await loaded();
  const view = screen.getByRole("region", { name: "原图查看器" });
  const color = await capture();
  expect(color.references).toMatchObject([{ libraryId: "L1", imageId: "a" }]);

  fireEvent.keyDown(view, { key: "g" });
  const gray = await capture();
  expect(gray.references).toEqual([]);
  // 原生端要求截图前后两帧一致：切换之前报过的那一帧不能和之后的对上。
  expect(gray.generation).toBeGreaterThan(color.generation);

  fireEvent.keyDown(view, { key: "g" });
  const restored = await capture();
  expect(restored.references).toMatchObject([{ imageId: "a" }]);
  expect(restored.generation).toBeGreaterThan(gray.generation);

  // 换图回到彩色，资格跟着新图恢复，不带着上一张的黑白。
  fireEvent.keyDown(view, { key: "g" });
  rerender(tree("b"));
  await loaded();
  expect((await capture()).references).toMatchObject([{ imageId: "b" }]);
});
