// 窄窗口里顶栏有两颗“按颜色找”：查找框里的一颗藏着，外面单独一颗露着。打不开的原因只由露着的那颗说。
import { act, render, waitFor } from "@testing-library/react";
import { expect, it } from "vitest";
import { ColorEntry } from "./ColorEntry";

const both = (refused: number) => (
  <>
    {[true, false].map((hidden) => (
      <ColorEntry
        key={String(hidden)}
        className="color-btn"
        open={false}
        held={435}
        refused={refused}
        hidden={hidden}
        onOpen={() => {}}
      />
    ))}
  </>
);

it("藏着的那颗不出提示，屏幕左上角不会多一张", async () => {
  const { rerender } = render(both(0));
  rerender(both(1));
  await waitFor(() => expect(document.querySelectorAll(".k-tip").length).toBeGreaterThan(0));
  await act(async () => {});
  expect([...document.querySelectorAll(".k-tip")].map((tip) => tip.textContent)).toEqual(["颜色整理好后可用剩 435 张"]);
});
