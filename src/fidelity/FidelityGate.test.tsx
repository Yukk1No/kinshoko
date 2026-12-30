import { afterEach, expect, it, vi } from "vitest";
import { render, waitFor } from "@testing-library/react";
import type { GateItem } from "../bindings/GateItem";
import { fakeBackend } from "../test/backend";
import { FidelityGate } from "./FidelityGate";

const item: GateItem = {
  imageId: "sample",
  sha256: "sha256",
  width: 2,
  height: 2,
  display: "original",
  fileName: "sample.png",
  group: "group",
  note: "note",
  gated: true,
  patches: [],
};

const createObjectURL = Object.getOwnPropertyDescriptor(URL, "createObjectURL");
const revokeObjectURL = Object.getOwnPropertyDescriptor(URL, "revokeObjectURL");

function restoreUrlStatic(name: "createObjectURL" | "revokeObjectURL", descriptor?: PropertyDescriptor) {
  if (descriptor) Object.defineProperty(URL, name, descriptor);
  else delete (URL as unknown as Record<string, unknown>)[name];
}

afterEach(() => {
  restoreUrlStatic("createObjectURL", createObjectURL);
  restoreUrlStatic("revokeObjectURL", revokeObjectURL);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function setup(mode: "context" | "draw" | "thumbnail" | "late" | "unmount" | "success") {
  const pending = Promise.withResolvers<void>();
  const closes = [vi.fn(), vi.fn()];
  let nextUrl = 0;
  const create = vi.fn(() => `blob:gate-${++nextUrl}`);
  const revoke = vi.fn();
  Object.defineProperty(URL, "createObjectURL", { configurable: true, writable: true, value: create });
  Object.defineProperty(URL, "revokeObjectURL", { configurable: true, writable: true, value: revoke });
  vi.stubGlobal(
    "createImageBitmap",
    vi.fn(async (blob: Blob) => {
      const thumbnail = blob.size === 1;
      if (!thumbnail && (mode === "late" || mode === "unmount")) await pending.promise;
      if (thumbnail && (mode === "thumbnail" || mode === "late")) throw new Error("bad thumbnail");
      return { width: 2, height: 2, close: closes[Number(thumbnail)] };
    }),
  );
  const context = {
    drawImage: () => {
      if (mode === "draw") throw new Error("draw failed");
    },
    getImageData: vi.fn((_x: number, _y: number, width: number, height: number) => ({
      width,
      height,
      data: new Uint8ClampedArray(width * height * 4),
    })),
    getContextAttributes: vi.fn(() => ({ colorSpace: "display-p3" })),
  };
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(() =>
    mode === "context" ? null : (context as never),
  );
  const fake = fakeBackend.typed({
    gate_plan: { items: [item], environment: {}, library: "D:/samples", autoSave: false },
    gate_image: (args) => ((args.what as string) === "thumbnail" ? [0] : [1, 2, 3, 4]),
    gate_pins: { adapter: "gpu", display: "display", items: [], error: null },
  });

  const view = render(<FidelityGate />);
  const complete = () => waitFor(() => expect(fake.calls("gate_pins")).toHaveLength(1));
  return { view, create, revoke, closes, pending, complete };
}

it.each(["context", "draw"] as const)("closes each bitmap once on %s failure", async (mode) => {
  const { complete, closes, create } = setup(mode);
  await complete();
  for (const close of closes) expect(close).toHaveBeenCalledTimes(1);
  expect(create).not.toHaveBeenCalled();
});

it("revokes a failed sample before unmount (#716)", async () => {
  const { view, complete, create, revoke } = setup("thumbnail");
  await complete();
  expect(create).toHaveBeenCalledTimes(1);
  // 整页在滚动区里滚（design/ui-system/scroll-area.md）。
  expect(document.querySelector(".k-scroll.gate-area > main.gate[data-k-scroll-viewport]")).not.toBeNull();
  expect(revoke).toHaveBeenCalledWith("blob:gate-1");
  view.unmount();
  expect(revoke).toHaveBeenCalledTimes(1);
});

it("revokes a sibling URL arriving after the sample failed", async () => {
  const { view, complete, pending, revoke, closes } = setup("late");
  await complete();
  pending.resolve();
  await waitFor(() => expect(revoke).toHaveBeenCalledWith("blob:gate-1"));
  view.unmount();
  expect(revoke).toHaveBeenCalledTimes(1);
  expect(closes[0]).toHaveBeenCalledTimes(1);
});

it.each(["unmount", "success"] as const)("releases both URLs exactly once on %s", async (mode) => {
  const { view, complete, create, pending, revoke, closes } = setup(mode);
  if (mode === "success") await complete();
  else await waitFor(() => expect(create).toHaveBeenCalledTimes(1));
  expect(revoke).not.toHaveBeenCalled();
  view.unmount();
  expect(revoke).toHaveBeenCalledWith("blob:gate-1");
  pending.resolve();
  await waitFor(() => expect(revoke.mock.calls.flat()).toEqual(["blob:gate-1", "blob:gate-2"]));
  for (const close of closes) expect(close).toHaveBeenCalledTimes(1);
});
