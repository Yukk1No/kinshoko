import { act, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HeldViews, HOLD_LIMIT_MS, useViewReady } from "./HeldViews";

// 订阅页各处之间的切换：旧的那面留到新的有内容，再淡掉。

beforeEach(() => {
  vi.useFakeTimers();
  document.documentElement.style.setProperty("--t-fast", "120ms");
});
afterEach(() => {
  vi.useRealTimers();
  document.documentElement.style.removeProperty("--t-fast");
});

function Place({ name, ready }: { name: string; ready: boolean }) {
  useViewReady(ready);
  return <p>{ready ? name : `${name} 正在读取`}</p>;
}

/** 新作常挂；其余各处离开就卸下。 */
function start(first: string) {
  const loaded = new Set([first]);
  let current = first;
  let safe = false;
  const ui = () => (
    <HeldViews
      current={current}
      resetKey={safe}
      views={[
        { key: "新作", keep: true, node: <Place name="新作" ready={loaded.has("新作")} /> },
        ...(current === "新作" ? [] : [{ key: current, node: <Place name={current} ready={loaded.has(current)} /> }]),
      ]}
    />
  );
  const { rerender } = render(ui());
  return {
    go: (to: string) => {
      current = to;
      rerender(ui());
    },
    load: (name: string) => {
      loaded.add(name);
      rerender(ui());
    },
    toggleSafe: () => {
      safe = !safe;
      rerender(ui());
    },
  };
}
const pass = (ms: number) => act(() => vi.advanceTimersByTime(ms));
const surface = (text: string) => screen.queryByText(text)?.closest<HTMLElement>(".pw-view");

describe("订阅页换去处", () => {
  it("旧的那面看得见、点不到，新的有内容后淡掉再卸下", () => {
    const page = start("榜单");
    const old = surface("榜单");
    page.go("收藏");
    expect(surface("榜单")).toBe(old);
    expect(old!.dataset.held).toBe("held");
    expect(old!.hasAttribute("inert")).toBe(true);
    expect(old!.getAttribute("aria-hidden")).toBe("true");
    expect(surface("收藏 正在读取")!.hasAttribute("inert")).toBe(true);
    page.load("收藏");
    expect(old!.dataset.held).toBe("fading");
    expect(surface("收藏")!.hasAttribute("inert")).toBe(false);
    pass(119);
    expect(surface("榜单")).toBe(old);
    pass(1);
    expect(surface("榜单")).toBeUndefined();
    expect(surface("收藏")!.hasAttribute("inert")).toBe(false);
  });

  it("连着点几处：一直留着最先看到的那面，只有最后点的那处换上来；点回去就是原来那面", () => {
    const page = start("榜单");
    const old = surface("榜单");
    page.go("收藏");
    page.go("画师");
    expect(surface("榜单")).toBe(old);
    expect(surface("收藏 正在读取")).toBeUndefined();
    expect(surface("画师 正在读取")).toBeTruthy();
    page.go("榜单");
    expect(surface("榜单")).toBe(old);
    expect(old!.dataset.held).toBeUndefined();
    expect(old!.hasAttribute("inert")).toBe(false);
  });

  it("新的迟迟没有内容，旧的也退场，露出“正在读取”", () => {
    const page = start("榜单");
    page.go("收藏");
    pass(HOLD_LIMIT_MS - 1);
    expect(surface("收藏 正在读取")!.hasAttribute("inert")).toBe(true);
    pass(1);
    expect(surface("榜单")!.dataset.held).toBe("fading");
    expect(surface("收藏 正在读取")!.hasAttribute("inert")).toBe(false);
    pass(120);
    expect(surface("榜单")).toBeUndefined();
    expect(surface("收藏 正在读取")).toBeTruthy();
  });

  it("常挂的一处已经有内容：回去时马上换；离开后仍挂着、藏起", () => {
    const page = start("新作");
    page.go("榜单");
    page.load("榜单");
    pass(120);
    expect(surface("新作")!.dataset.away).toBe("");
    page.go("新作");
    expect(surface("榜单")!.dataset.held).toBe("fading");
    expect(surface("新作")!.dataset.away).toBeUndefined();
  });

  it("开关安全模式：旧的当场收掉，不留按原来样子画的图", () => {
    const page = start("榜单");
    page.go("收藏");
    page.toggleSafe();
    expect(surface("榜单")).toBeUndefined();
    expect(surface("收藏 正在读取")!.hasAttribute("inert")).toBe(false);
  });
});

it("后台墙跳过连续父更新，安全范围变化与返回仍读最新内容", () => {
  const renders = vi.fn();
  function Probe({ revision }: { revision: number }) {
    renders(revision);
    useViewReady(true);
    return <p>{revision}</p>;
  }
  const page = (revision: number, safe = false, current = "other") => (
    <HeldViews
      current={current}
      resetKey={safe}
      views={[
        { key: "keep", keep: true, node: <Probe revision={revision} /> },
        { key: "other", node: <Place name="other" ready /> },
      ]}
    />
  );
  const view = render(page(0, false, "keep"));
  view.rerender(page(1));
  pass(120);
  renders.mockClear();
  for (let n = 2; n < 22; n++) view.rerender(page(n));
  expect(renders).toHaveBeenCalledTimes(0);
  view.rerender(page(22, true));
  expect(renders).toHaveBeenLastCalledWith(22);
  view.rerender(page(23, true, "keep"));
  expect(renders).toHaveBeenLastCalledWith(23);
});
