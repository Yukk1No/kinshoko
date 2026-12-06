// 图片墙的出错条放在共用墙的墙头里（#949）：它在图片墙（listbox）之外，点它、右键它不碰墙上的选择，
// 卡片按出错条的高度往下排。
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { mockConvertFileSrc } from "@tauri-apps/api/mocks";
import { type ReactNode, useState } from "react";
import type { WorkspacePage } from "../bindings/WorkspacePage";
import { fakeBackend } from "../test/backend";
import { resize } from "../test/platform";
import { workspacePage } from "../test/workspacePage";
import { Wall } from "./Wall";

let browse: (() => WorkspacePage | Promise<WorkspacePage>) | null;
let alertHeight = 0;

const nativeOffsetHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "offsetHeight")!;

beforeEach(() => {
  alertHeight = 0;
  localStorage.clear();
  Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get: () => 1000 });
  Object.defineProperty(HTMLElement.prototype, "clientHeight", { configurable: true, get: () => 800 });
  Object.defineProperty(HTMLElement.prototype, "offsetHeight", {
    configurable: true,
    get(this: HTMLElement) {
      return this.hasAttribute("data-wall-chrome") ? alertHeight : 0;
    },
  });
  mockConvertFileSrc("windows");
  browse = () => workspacePage(Array.from({ length: 6 }, (_, i) => ({ id: String(i), width: 100, height: 100 })));
  fakeBackend.typed({ workspace_browse: () => browse!() });
});
afterEach(() => {
  vi.unstubAllGlobals();
  Object.defineProperty(HTMLElement.prototype, "offsetHeight", nativeOffsetHeight);
});

const settle = () =>
  act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });

function Harness({
  reloadKey,
  onSelection,
  menu,
}: {
  reloadKey: number;
  onSelection: (ids: string[]) => void;
  menu?: () => ReactNode;
}) {
  const [selected, setSelected] = useState(new Set(["1"]));
  return (
    <Wall
      workspaceScope={{ kind: "all" }}
      scope={{ kind: "all" }}
      reloadKey={reloadKey}
      selected={selected}
      onSelectionChange={(next) => {
        onSelection([...next]);
        setSelected(next);
      }}
      onOpenImage={() => {}}
      viewerOpen={false}
      menu={menu}
    />
  );
}

const cardTop = (id: string) => parseFloat(document.querySelector<HTMLElement>(`.card[data-id="${id}"]`)!.style.top);

it("重读失败的出错条在图片墙外；点它、右键它都不清空选择；卡片按它的高度往下排", async () => {
  const onSelection = vi.fn();
  const menu = vi.fn(() => <span>菜单项</span>);
  const view = render(<Harness reloadKey={0} onSelection={onSelection} menu={menu} />);
  await settle();
  const before = cardTop("0");

  alertHeight = 48;
  browse = () => Promise.reject(new Error("磁盘读不出"));
  view.rerender(<Harness reloadKey={1} onSelection={onSelection} menu={menu} />);
  await settle();

  const alert = screen.getByRole("alert");
  const wall = screen.getByRole("listbox", { name: "图片墙" });
  expect(wall.classList.contains("wall-canvas")).toBe(true);
  expect(wall.contains(alert)).toBe(false);
  expect(alert.closest("[role=listbox]")).toBeNull();
  // 卡片还在，第一排落在出错条下面。
  expect(cardTop("0")).toBe(before + 48);

  fireEvent.click(alert);
  fireEvent.contextMenu(alert);
  await settle();
  expect(onSelection).not.toHaveBeenCalled();
  expect(menu).not.toHaveBeenCalled();
  expect(document.querySelector('.card[data-id="1"]')!.getAttribute("aria-selected")).toBe("true");

  // 出错条换行变高：卡片跟着往下。
  alertHeight = 72;
  act(() => resize(alert.parentElement!));
  expect(cardTop("0")).toBe(before + 72);

  // 点图片墙的空白处仍照旧清空选择。
  fireEvent.click(wall);
  expect(onSelection).toHaveBeenLastCalledWith([]);
});
