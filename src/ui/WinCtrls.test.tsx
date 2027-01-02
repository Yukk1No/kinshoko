import { afterEach, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { emit } from "@tauri-apps/api/event";
import { Window as TauriWindow } from "@tauri-apps/api/window";
import { fakeBackend } from "../test/backend";
import { WinCtrls } from "./WinCtrls";

let maximized: boolean;
let invoked: string[];
/** 调用过的窗口接口，按先后。 */
const calls = () => invoked;
function serve() {
  maximized = false;
  invoked = [];
  // Tauri 自带的窗口接口不在应用 CommandMap 里；逐条替换窗口类的方法，假后端只提供事件循环。
  fakeBackend.typed();
  vi.spyOn(TauriWindow.prototype, "isMaximized").mockImplementation(() => Promise.resolve(maximized));
  vi.spyOn(TauriWindow.prototype, "minimize").mockImplementation(() => {
    invoked.push("minimize");
    return Promise.resolve();
  });
  vi.spyOn(TauriWindow.prototype, "toggleMaximize").mockImplementation(() => {
    invoked.push("toggle_maximize");
    return Promise.resolve();
  });
  vi.spyOn(TauriWindow.prototype, "close").mockImplementation(() => {
    invoked.push("close");
    return Promise.resolve();
  });
}

afterEach(() => {
  vi.restoreAllMocks();
});

it("最小化、最大化与关闭调用主窗口自己的窗口接口", async () => {
  serve();
  render(<WinCtrls />);
  fireEvent.click(screen.getByRole("button", { name: "最小化" }));
  fireEvent.click(screen.getByRole("button", { name: "最大化" }));
  fireEvent.click(screen.getByRole("button", { name: "关闭" }));
  await waitFor(() => expect(calls()).toEqual(expect.arrayContaining(["minimize", "toggle_maximize", "close"])));
});

it("最大化后中间按钮换成还原，窗口还原后换回来", async () => {
  serve();
  render(<WinCtrls />);
  expect(await screen.findByRole("button", { name: "最大化" })).toBeTruthy();
  maximized = true;
  await act(async () => {
    await emit("tauri://resize", { width: 1, height: 1 });
  });
  expect(await screen.findByRole("button", { name: "还原" })).toBeTruthy();
  maximized = false;
  await act(async () => {
    await emit("tauri://resize", { width: 1, height: 1 });
  });
  expect(await screen.findByRole("button", { name: "最大化" })).toBeTruthy();
});

it("图形按当前缩放画在设备像素网格上：150% 时 15 像素见方、线宽 2 像素", async () => {
  serve();
  const original = window.devicePixelRatio;
  Object.defineProperty(window, "devicePixelRatio", { configurable: true, value: 1.5 });
  try {
    const { container } = render(<WinCtrls />);
    await screen.findByRole("button", { name: "最大化" });
    const glyphs = [...container.querySelectorAll(".k-win-btn svg")];
    expect(glyphs).toHaveLength(3);
    for (const svg of glyphs) {
      expect(svg.getAttribute("viewBox")).toBe("0 0 15 15");
      expect(svg.getAttribute("stroke-width")).toBe("2");
      expect(Number(svg.getAttribute("width"))).toBeCloseTo(10);
    }
  } finally {
    Object.defineProperty(window, "devicePixelRatio", { configurable: true, value: original });
  }
});

it("只在控件所在纸面位移结束时重测，先量完三个按钮再写回", () => {
  serve();
  const { container } = render(
    <aside className="inspector">
      <header>
        <WinCtrls />
      </header>
      <div />
    </aside>,
  );
  const panel = container.querySelector("aside")!;
  const order: string[] = [];
  for (const button of panel.querySelectorAll("button")) {
    vi.spyOn(button, "getBoundingClientRect").mockImplementation(() => {
      order.push("read");
      return new DOMRect(0, 0, 40, 32);
    });
    vi.spyOn(button.querySelector("svg")!.style, "left", "set").mockImplementation(() => order.push("write"));
  }
  const end = (el: Element, propertyName = "translate") =>
    fireEvent(el, Object.assign(new Event("transitionend", { bubbles: true }), { propertyName }));
  end(document.body);
  end(panel.lastElementChild!);
  end(panel.querySelector("button")!, "background-color");
  end(panel, "opacity");
  expect(order).toEqual([]);
  end(panel);
  expect(order).toEqual(["read", "read", "read", "write", "write", "write"]);
});

it("界面藏着时先不摆图标，露出来再对齐", () => {
  serve();
  let reveal = () => {};
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(run: () => void) {
        reveal = run;
      }
      observe() {}
      disconnect() {}
    },
  );
  const box = vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 0, 0));
  render(<WinCtrls />);
  const glyph = screen.getByRole("button", { name: "关闭" }).querySelector("svg")!;
  expect(glyph.style.top).not.toBe("-5px");
  box.mockReturnValue(new DOMRect(100, 20, 32, 32));
  act(() => reveal());
  expect(glyph.style.top).toBe("11px");
  vi.unstubAllGlobals();
});
