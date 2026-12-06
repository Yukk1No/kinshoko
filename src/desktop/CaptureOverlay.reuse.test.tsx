import { emit } from "@tauri-apps/api/event";
import { mockConvertFileSrc } from "@tauri-apps/api/mocks";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { expect, it } from "vitest";
import type { FrozenScreen } from "../bindings/FrozenScreen";
import { fakeBackend } from "../test/backend";
import { CaptureOverlay } from "./CaptureOverlay";

it("clears the previous frame and gesture while the next session is still loading", async () => {
  const previous = { image: "screen/old", width: 800, height: 600 };
  const backend = fakeBackend.typed({ frozen_screen: previous, capture_readout: null, capture_ready: null });
  mockConvertFileSrc("windows");
  const { container } = render(<CaptureOverlay />);
  const image = await screen.findByAltText("");
  const surface = image.parentElement!;
  fireEvent.pointerDown(surface, { pointerId: 1, button: 0, clientX: 10, clientY: 10 });
  fireEvent.pointerMove(surface, { pointerId: 1, clientX: 80, clientY: 60 });
  expect(container.querySelector(".capture-selection")).toBeTruthy();

  const slow = Promise.withResolvers<FrozenScreen | null>();
  backend.on("frozen_screen", () => slow.promise);
  await act(() => emit("capture-session"));
  expect(container.childElementCount).toBe(0);

  backend.on("frozen_screen", { ...previous, image: "screen/new" });
  await act(() => emit("capture-session"));
  await act(async () => slow.resolve(previous));
  const next = await screen.findByAltText("");
  expect(next.getAttribute("src")).toContain("screen/new");
  fireEvent.pointerUp(next.parentElement!, { pointerId: 1, clientX: 120, clientY: 90 });
  expect(container.querySelector(".capture-selection")).toBeNull();
  expect(screen.queryByRole("toolbar")).toBeNull();
  fireEvent.load(image);
  fireEvent.load(next);
  expect(backend.calls("capture_ready").map((call) => call.args)).toEqual([{ token: "new" }]);
});

it("retires a live renderer that failed to read its session so F1 can rebuild it", async () => {
  const backend = fakeBackend.typed({
    frozen_screen: async () => {
      throw new Error("IPC disconnected");
    },
  });
  const { container } = render(<CaptureOverlay />);
  await act(async () => {});
  expect(backend.calls("frozen_screen")).toHaveLength(1);
  expect(document.documentElement.dataset.captureListening).toBeUndefined();
  expect(container.childElementCount).toBe(0);
});
