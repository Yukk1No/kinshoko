import { Profiler } from "react";
import { act, fireEvent, render } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { resize } from "../test/platform";
import { FluidList, FluidRow } from "./FluidList";

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function list() {
  vi.useFakeTimers();
  const pick = vi.fn();
  const { container, rerender } = render(
    <FluidList indented>
      {Array.from({ length: 300 }, (_, i) => (
        <FluidRow key={i} index={i}>
          <button type="button" onClick={() => pick(i)}>
            {i}
          </button>
        </FluidRow>
      ))}
    </FluidList>,
  );
  const root = container.firstElementChild as HTMLElement;
  const rows = [...root.querySelectorAll<HTMLElement>(".k-fluid-row")];
  const read = vi.fn();
  rows.forEach((row, i) => {
    const left = i % 2 ? 16 : 0;
    Object.defineProperties(row, {
      offsetParent: { value: root },
      offsetTop: {
        get: () => {
          read(i);
          return i * 32;
        },
      },
      offsetLeft: { value: left },
      offsetWidth: { value: 200 - left },
      offsetHeight: { value: 30 },
    });
    row.getBoundingClientRect = () => new DOMRect(left, i * 32, 200 - left, 30);
  });
  const frame = () => act(() => vi.advanceTimersToNextFrame());
  frame();
  return { root, rows, read, pick, frame, rerender };
}

it("300 行连续 16 帧变高只量悬停行，同帧通知合并", () => {
  const { root, rows, read, frame } = list();
  fireEvent.mouseMove(rows[21].firstChild!, { clientY: 675 });
  frame();
  read.mockClear();
  for (let i = 0; i < 16; i++) {
    resize(root);
    resize(rows[21]);
    frame();
  }
  expect(read).toHaveBeenCalledTimes(16);
  expect(read.mock.calls.every(([i]) => i === 21)).toBe(true);
  expect(root.getAttribute("data-fluid-hover-active-index")).toBe("21");
  expect(root.querySelector<HTMLElement>(".k-fluid-pill")!.style.transform).toContain("translate");
});

it("空隙点最近一行，点行内只触发一次，移出取消待执行测量", () => {
  const { root, rows, pick, frame } = list();
  fireEvent.mouseMove(root, { clientY: 63.5 });
  frame();
  fireEvent.click(root);
  fireEvent.click(rows[3].firstChild!);
  expect(pick.mock.calls).toEqual([[2], [3]]);
  fireEvent.mouseMove(rows[0]);
  fireEvent.mouseLeave(root);
  frame();
  expect(root.querySelector(".k-fluid-pill")).toBeNull();
});

it("未悬停不量行，移除悬停行后不留旧高亮或转发旧点击", () => {
  const { root, rows, read, pick, frame, rerender } = list();
  resize(root);
  frame();
  expect(read).not.toHaveBeenCalled();
  fireEvent.mouseMove(rows[2], { clientY: 66 });
  frame();
  expect(root.hasAttribute("data-fluid-hover-active-index")).toBe(true);
  rerender(<FluidList indented>{null}</FluidList>);
  frame();
  expect(root.hasAttribute("data-fluid-hover-active-index")).toBe(false);
  expect(root.querySelector(".k-fluid-pill")).toBeNull();
  fireEvent.click(root);
  expect(pick).not.toHaveBeenCalled();
});

it("缩进空隙跳过收起中的行，最多二分查找 300 行", () => {
  const { root, rows, pick, frame } = list();
  const read = vi.fn();
  for (const row of rows) {
    const rect = row.getBoundingClientRect;
    row.getBoundingClientRect = () => {
      read();
      return rect();
    };
  }
  rows[2].setAttribute("inert", "");
  fireEvent.mouseMove(root, { clientY: 66 });
  frame();
  fireEvent.click(root);
  expect(pick).toHaveBeenCalledWith(1);
  expect(read.mock.calls.length).toBeLessThanOrEqual(9);
});

it("列表同高换序时空隙点击仍落到指针下的行", () => {
  vi.useFakeTimers();
  const pick = vi.fn();
  const content = (names: string[]) => (
    <FluidList>
      {names.map((name, i) => (
        <FluidRow index={i} key={name}>
          <button type="button" onClick={() => pick(name)}>
            {name}
          </button>
        </FluidRow>
      ))}
    </FluidList>
  );
  const { container, rerender } = render(content(["a", "b"]));
  const root = container.firstElementChild!;
  for (const row of root.querySelectorAll<HTMLElement>(".k-fluid-row")) {
    Object.defineProperties(row, {
      offsetWidth: { value: 200 },
      offsetHeight: { value: 30 },
      offsetTop: { get: () => Number(row.dataset.fluidIndex) * 32 },
    });
    row.getBoundingClientRect = () => new DOMRect(0, row.offsetTop, 200, 30);
  }
  fireEvent.mouseMove(root.querySelector("button")!, { clientY: 10 });
  act(() => vi.advanceTimersToNextFrame());
  rerender(content(["b", "a"]));
  act(() => vi.advanceTimersToNextFrame());
  fireEvent.click(root);
  expect(pick.mock.calls).toEqual([["b"]]);
});

it("跨行只移动同一块高亮，列表不再为悬停提交 React 更新", () => {
  vi.useFakeTimers();
  const commit = vi.fn();
  const { container } = render(
    <Profiler id="hover" onRender={commit}>
      <FluidList indented>
        <FluidRow index={0}>A</FluidRow>
        <FluidRow index={1}>B</FluidRow>
      </FluidList>
    </Profiler>,
  );
  commit.mockClear();
  const rows = container.querySelectorAll<HTMLElement>(".k-fluid-row");
  rows.forEach((row, i) => {
    Object.defineProperties(row, {
      offsetWidth: { value: 200 - 16 * i },
      offsetLeft: { value: 16 * i },
      offsetTop: { value: 32 * i },
      offsetHeight: { value: 30 + 3 * i },
    });
    fireEvent.mouseMove(row);
    act(() => vi.advanceTimersToNextFrame());
  });
  const pill = container.querySelector<HTMLElement>(".k-fluid-pill")!;
  expect(pill.style.width).toBe("200px");
  expect(pill.style.height).toBe("30px");
  expect(pill.style.transform).toBe("translate(16px, 32px) scale(0.92, 1.1)");
  expect(commit).not.toHaveBeenCalled();
});
