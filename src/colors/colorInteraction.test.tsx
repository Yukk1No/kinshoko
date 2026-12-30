import { act, fireEvent, render, renderHook, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { stubRulerLayout } from "./colors.fixtures";
import { addColor, NO_COLORS } from "./colorSearch";
import * as eyedrop from "./eyedrop";
import { Ruler } from "./Ruler";
import { EVERYWHERE } from "./useColorCounts";
import { useWallPick } from "./useWallPick";
import { washHex } from "./wash";
import type { PointerEvent } from "react";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("drops the sampled image on cancellation even without a pointer leave", () => {
  vi.spyOn(eyedrop, "colorUnder").mockReturnValue("#123456");
  const card = document.createElement("div");
  card.dataset.wallItem = "";
  const image = card.appendChild(document.createElement("img"));
  image.dataset.loaded = "";
  vi.spyOn(image, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 100, 100));
  const { result, rerender } = renderHook(
    (picking: boolean) =>
      useWallPick({
        picking,
        onPicking: vi.fn(),
        host: null,
        search: NO_COLORS,
        source: { here: EVERYWHERE, safe: false, version: null, ready: false, adopt: vi.fn(), onError: vi.fn() },
        onChange: vi.fn(),
        onFull: vi.fn(),
      }),
    { initialProps: true },
  );
  act(() =>
    result.current.props.onPointerMoveCapture?.({ target: image, clientX: 10, clientY: 10 } as unknown as PointerEvent),
  );
  expect(result.current.lens).toBeTruthy();
  rerender(false);
  rerender(true);
  expect(result.current.lens).toBeNull();
});

function ruler(hex = "#3366cc") {
  stubRulerLayout();
  const onChange = vi.fn();
  render(
    <Ruler
      search={addColor(NO_COLORS, hex)!}
      onChange={onChange}
      peek={null}
      onPeek={vi.fn()}
      onPulling={vi.fn()}
      counts={{ hue: Array(90).fill(0), grey: Array(10).fill(0), most: 1, key: "" }}
      tip={null}
    />,
  );
  return { frame: screen.getAllByRole("slider")[0], onChange };
}
it("ignores repeated deletion and composition while preserving repeated nudges", () => {
  const { frame, onChange } = ruler();
  fireEvent.keyDown(frame, { key: "Delete", repeat: true });
  fireEvent.keyDown(frame, { key: "ArrowRight", keyCode: 229 });
  expect(onChange).not.toHaveBeenCalled();
  fireEvent.keyDown(frame, { key: "ArrowRight", repeat: true });
  fireEvent.keyDown(frame, { key: "Delete" });
  expect(onChange).toHaveBeenCalledTimes(2);
});
it("keeps the slider value inside its accessible range", () => {
  const { frame } = ruler();
  expect(Number(frame.getAttribute("aria-valuenow"))).toBeLessThanOrEqual(
    Number(frame.getAttribute("aria-valuemax") ?? 100),
  );
});

it("exposes one keyboard stop when a hue wraps across both edges", () => {
  ruler(washHex("muted", 0.004, 0.4));
  expect(screen.getAllByRole("slider", { hidden: true })).toHaveLength(2);
  expect(screen.getAllByRole("slider")).toHaveLength(1);
});
