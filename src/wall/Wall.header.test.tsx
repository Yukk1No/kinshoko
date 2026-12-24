// 图片墙的出错条放在共用墙的墙头里（#949）：它在图片墙（listbox）之外，点它、右键它不碰墙上的选择，
// 卡片按出错条的高度往下排。
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, fireEvent, render, renderHook, screen } from "@testing-library/react";
import { mockConvertFileSrc } from "@tauri-apps/api/mocks";
import { createRef, type ReactNode, useState } from "react";
import type { WorkspacePage } from "../bindings/WorkspacePage";
import { resetStartupGate, useStartupGate } from "../startupGate";
import { fakeBackend } from "../test/backend";
import { resize } from "../test/platform";
import { workspacePage } from "../test/workspacePage";
import { Wall, type WallHandle } from "./Wall";
import { PAGE } from "./wallShared";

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
  act(() => resize(alert.closest("[data-wall-chrome]")!));
  expect(cardTop("0")).toBe(before + 72);

  // 点图片墙的空白处仍照旧清空选择。
  fireEvent.click(wall);
  expect(onSelection).toHaveBeenLastCalledWith([]);
});

const retryButton = () => screen.getByRole<HTMLButtonElement>("button", { name: "重试" });

it("首次浏览就失败：整块的原因与重试占住整面墙；重读中按钮不可点，再失败还能重试，成功后换成图片", async () => {
  let attempt = 0;
  let answer!: { resolve: (page: WorkspacePage) => void; reject: (error: unknown) => void };
  browse = () => {
    attempt += 1;
    if (attempt === 1) return Promise.reject({ code: "readFailed" });
    return new Promise<WorkspacePage>((resolve, reject) => {
      answer = { resolve, reject };
    });
  };
  render(<Harness reloadKey={0} onSelection={() => {}} />);
  await settle();

  expect(screen.getByRole("alert").classList.contains("is-block")).toBe(true);
  expect(document.querySelector(".wall-error")).toBeNull();
  expect(screen.queryByRole("listbox")).toBeNull();

  fireEvent.click(retryButton());
  await settle();
  expect(retryButton().disabled).toBe(true);
  fireEvent.click(retryButton());
  expect(attempt).toBe(2);

  await act(async () => answer.reject({ code: "readFailed" }));
  await settle();
  expect(retryButton().disabled).toBe(false);

  fireEvent.click(retryButton());
  await settle();
  await act(async () => answer.resolve(workspacePage([{ id: "recovered", width: 100, height: 100 }])));
  await settle();
  expect(screen.queryByRole("alert")).toBeNull();
  expect(document.querySelector('.card[data-id="recovered"]')).not.toBeNull();
  expect(attempt).toBe(3);
});

it("重读失败时墙上已有的图留着，只在墙头加一条；读到过空结果的墙也一样，空状态不换掉", async () => {
  const view = render(<Harness reloadKey={0} onSelection={() => {}} />);
  await settle();
  browse = () => Promise.reject({ code: "readFailed" });
  view.rerender(<Harness reloadKey={1} onSelection={() => {}} />);
  await settle();
  expect(screen.getByRole("alert").classList.contains("is-inline")).toBe(true);
  expect(document.querySelectorAll(".card")).toHaveLength(6);

  view.unmount();
  browse = () => workspacePage([]);
  const blank = render(<Harness reloadKey={0} onSelection={() => {}} />);
  await settle();
  browse = () => Promise.reject({ code: "readFailed" });
  blank.rerender(<Harness reloadKey={1} onSelection={() => {}} />);
  await settle();
  expect(screen.getByRole("alert").classList.contains("is-inline")).toBe(true);
  expect(document.querySelector(".k-empty")).not.toBeNull();
});

it("翻页失败时点重试只重拉下一页，保留已有卡片并清除出错条", async () => {
  const firstPage = Array.from({ length: PAGE }, (_, i) => ({ id: `first-${i}`, width: 100, height: 100 }));
  const cursors: (string | null)[] = [];
  fakeBackend.typed({
    workspace_browse: (args) => {
      const cursor = (args as { query: { cursor: string | null } }).query.cursor;
      cursors.push(cursor);
      if (cursor === null) {
        return workspacePage(firstPage, firstPage.length + 1, "c1");
      }
      if (cursors.length === 2) return Promise.reject({ code: "readFailed" });
      return workspacePage([{ id: "second", width: 100, height: 100 }], firstPage.length + 1, null);
    },
  });
  const wallRef = createRef<WallHandle>();
  render(
    <Wall
      ref={wallRef}
      workspaceScope={{ kind: "all" }}
      scope={{ kind: "all" }}
      reloadKey={0}
      selected={new Set()}
      onSelectionChange={() => {}}
      onOpenImage={() => {}}
      viewerOpen={false}
    />,
  );
  await settle();
  expect(document.querySelector('.card[data-id="first-0"]')).not.toBeNull();

  act(() => wallRef.current!.loadMore());
  await settle();
  expect(screen.getByRole("alert").closest(".wall-error")).not.toBeNull();
  expect(document.querySelector('.card[data-id="first-0"]')).not.toBeNull();

  fireEvent.click(screen.getByRole("button", { name: "重试" }));
  await settle();
  expect(screen.queryByRole("alert")).toBeNull();
  expect(document.querySelector('.card[data-id="first-0"]')).not.toBeNull();
  expect(cursors).toEqual([null, "c1", "c1"]);
});

it("翻页失败后又移走了图、后端还没做完：重试改为整面重读，不会点了没反应", async () => {
  const firstPage = Array.from({ length: PAGE }, (_, i) => ({ id: `first-${i}`, width: 100, height: 100 }));
  const cursors: (string | null)[] = [];
  fakeBackend.typed({
    workspace_browse: (args) => {
      const cursor = (args as { query: { cursor: string | null } }).query.cursor;
      cursors.push(cursor);
      return cursor === null
        ? workspacePage(firstPage, firstPage.length + 1, "c1")
        : Promise.reject({ code: "readFailed" });
    },
  });
  const wallRef = createRef<WallHandle>();
  render(
    <Wall
      ref={wallRef}
      workspaceScope={{ kind: "all" }}
      scope={{ kind: "all" }}
      reloadKey={0}
      selected={new Set()}
      onSelectionChange={() => {}}
      onOpenImage={() => {}}
      viewerOpen={false}
    />,
  );
  await settle();
  act(() => wallRef.current!.loadMore());
  await settle();
  act(() => void wallRef.current!.remove(["first-0"], "trash"));

  fireEvent.click(retryButton());
  await settle();
  expect(cursors).toEqual([null, "c1", null]);
  expect(screen.queryByRole("alert")).toBeNull();
  expect(document.querySelector('.card[data-id="first-0"]')).toBeNull();
  expect(document.querySelector('.card[data-id="first-1"]')).not.toBeNull();
});

it("第一次浏览就失败时启动加载页立即放行，不等到超时", async () => {
  // 超时从页面开始加载算起：固定在 0，免得测试进程跑久了，超时自己先放行。
  const clock = vi.spyOn(performance, "now").mockReturnValue(0);
  resetStartupGate();
  const gate = renderHook(() => useStartupGate()).result;
  browse = () => Promise.reject({ code: "libraryNotOpen" });
  render(<Harness reloadKey={0} onSelection={() => {}} />);
  expect(gate.current.released).toBe(false);
  await settle();
  expect(screen.getByRole("alert")).toBeTruthy();
  expect(gate.current.released).toBe(true);
  clock.mockRestore();
  resetStartupGate();
});
