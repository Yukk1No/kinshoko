import { fireEvent, render } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { CropDock } from "./CropDock";

it("窄舞台省去长读数，三个框选动作都能直接点，放宽后恢复读数", () => {
  const cropTool = vi.fn();
  const crop = { x: 0, y: 0, width: 12345, height: 67890 };
  const dock = (width: number) => (
    <CropDock
      shownCropRect={crop}
      crop={crop}
      viewport={{ width, height: 600, left: 0, top: 0, dpr: 2 }}
      cropTool={cropTool}
      pinning={false}
    />
  );
  const { container, rerender } = render(dock(96));
  expect(container.querySelector(".k-dock-readout")).toBeNull();
  for (const button of container.querySelectorAll("button")) fireEvent.click(button);
  expect(cropTool.mock.calls.map(([id]) => id)).toEqual(["pin", "redo", "cancel"]);
  rerender(dock(480));
  expect(container.querySelector(".k-dock-readout")?.textContent).toContain("12345 × 67890");
});
