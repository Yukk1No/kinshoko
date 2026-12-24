// 图片墙没读到时：第一次就没读到，整块的原因与重试占住整面墙；墙上已有图时，右下角一条常驻通知（Toast），墙本身不动。
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, fireEvent, render as renderPlain, renderHook, screen, waitFor } from "@testing-library/react";
import { mockConvertFileSrc } from "@tauri-apps/api/mocks";
import { type ComponentProps, createRef, type ReactElement, type ReactNode, useState } from "react";
import type { WorkspacePage } from "../bindings/WorkspacePage";
import { resetStartupGate, useStartupGate } from "../startupGate";
import { fakeBackend } from "../test/backend";
import { workspacePage } from "../test/workspacePage";
import { ToastProvider } from "../ui/Toast";
import { Wall, type WallHandle } from "./Wall";
import { PAGE } from "./wallShared";

let browse: (() => WorkspacePage | Promise<WorkspacePage>) | null;

const render = (ui: ReactElement) => renderPlain(ui, { wrapper: ToastProvider });

beforeEach(() => {
  localStorage.clear();
  Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get: () => 1000 });
  Object.defineProperty(HTMLElement.prototype, "clientHeight", { configurable: true, get: () => 800 });
  mockConvertFileSrc("windows");
  browse = () => workspacePage(Array.from({ length: 6 }, (_, i) => ({ id: String(i), width: 100, height: 100 })));
  fakeBackend.typed({ workspace_browse: () => browse!() });
});
afterEach(() => {
  vi.unstubAllGlobals();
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
const toasts = () => [...document.querySelectorAll<HTMLElement>(".k-toast:not([data-ending-style])")];
const titles = () => toasts().map((toast) => toast.querySelector(".k-toast-title")?.textContent);
const retryButton = () => screen.getByRole<HTMLButtonElement>("button", { name: "重试", hidden: true });
const retryButtons = () => screen.queryAllByRole("button", { name: "重试", hidden: true });
const gone = () => waitFor(() => expect(toasts()).toHaveLength(0));

it("重读失败：墙与选择都不动，原因与重试在右下角的通知里；读成功后通知收起", async () => {
  const onSelection = vi.fn();
  const view = render(<Harness reloadKey={0} onSelection={onSelection} />);
  await settle();
  const before = cardTop("0");

  browse = () => Promise.reject({ code: "database", detail: "disk I/O error" });
  view.rerender(<Harness reloadKey={1} onSelection={onSelection} />);
  await settle();

  expect(titles()).toEqual(["无法读取图片：图库数据库出错：disk I/O error"]);
  expect(toasts()[0].dataset.tone).toBe("error");
  expect(document.querySelector(".k-retry")).toBeNull();
  expect(document.querySelector(".wall [role=alert]")).toBeNull();
  expect(document.querySelectorAll(".card")).toHaveLength(6);
  expect(cardTop("0")).toBe(before);
  expect(onSelection).not.toHaveBeenCalled();
  expect(document.querySelector('.card[data-id="1"]')!.getAttribute("aria-selected")).toBe("true");

  browse = () => workspacePage([{ id: "fresh", width: 100, height: 100 }]);
  fireEvent.click(retryButton());
  await settle();
  await gone();
  expect(document.querySelector('.card[data-id="fresh"]')).not.toBeNull();
});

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
  // 只有这一处：不再另弹通知。
  expect(toasts()).toHaveLength(0);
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

it("读到过空结果的墙重读失败：空状态留着，也用通知", async () => {
  browse = () => workspacePage([]);
  const view = render(<Harness reloadKey={0} onSelection={() => {}} />);
  await settle();
  browse = () => Promise.reject({ code: "readFailed" });
  view.rerender(<Harness reloadKey={1} onSelection={() => {}} />);
  await settle();
  expect(toasts()).toHaveLength(1);
  expect(document.querySelector(".k-empty")).not.toBeNull();
  expect(document.querySelector(".k-retry")).toBeNull();
});

it("翻页失败时点重试只重拉下一页，保留已有卡片并收起通知", async () => {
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
  expect(titles()).toHaveLength(1);
  expect(titles()[0]).toMatch(/^无法读取更多图片：/);
  expect(document.querySelector(".k-retry")).toBeNull();
  expect(document.querySelector('.card[data-id="first-0"]')).not.toBeNull();

  fireEvent.click(retryButton());
  await settle();
  await gone();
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
  await gone();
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

/** 第一页读得到、翻页按 `next` 回答的长列表；`fresh` 是之后每次从头读的回答。 */
function longList(next: () => Promise<WorkspacePage>, fresh: () => Promise<WorkspacePage>) {
  const first = Array.from({ length: PAGE }, (_, i) => ({ id: `first-${i}`, width: 100, height: 100 }));
  let opened = false;
  fakeBackend.typed({
    workspace_browse: (args) => {
      if ((args as { query: { cursor: string | null } }).query.cursor !== null) return next();
      if (opened) return fresh();
      opened = true;
      return workspacePage(first, PAGE + 1, "c1");
    },
  });
  const wall = createRef<WallHandle>();
  const ui = (reloadKey: number, props: Partial<ComponentProps<typeof Wall>> = {}) => (
    <Wall
      ref={wall}
      workspaceScope={{ kind: "all" }}
      scope={{ kind: "all" }}
      reloadKey={reloadKey}
      selected={new Set()}
      onSelectionChange={() => {}}
      onOpenImage={() => {}}
      viewerOpen={false}
      {...props}
    />
  );
  return { wall, ui };
}

it("重试翻页时游标已过期：从头读完整面墙之前不给重试，读出结果再失败才重新出现一条", async () => {
  const whole = Promise.withResolvers<WorkspacePage>();
  const fresh = vi.fn(() => whole.promise);
  let code = "readFailed";
  const { wall, ui } = longList(() => Promise.reject({ code }), fresh);
  render(ui(0));
  await settle();
  act(() => wall.current!.loadMore());
  await settle();

  code = "cursorExpired";
  fireEvent.click(retryButton());
  await settle();
  await gone();
  expect(retryButtons()).toHaveLength(0);
  expect(fresh).toHaveBeenCalledTimes(1);

  await act(async () => whole.reject({ code: "readFailed" }));
  await settle();
  expect(toasts()).toHaveLength(1);
  expect(fresh).toHaveBeenCalledTimes(1);
});

it("重试途中后端变化又从头读了一次：等新的那次有结果，迟到的旧结果不算", async () => {
  const old = Promise.withResolvers<WorkspacePage>();
  const latest = Promise.withResolvers<WorkspacePage>();
  let turn = 0;
  const { wall, ui } = longList(
    () => (turn++ === 0 ? Promise.reject({ code: "readFailed" }) : old.promise),
    () => latest.promise,
  );
  const view = render(ui(0));
  await settle();
  act(() => wall.current!.loadMore());
  await settle();
  fireEvent.click(retryButton());
  view.rerender(ui(1));
  await act(async () => old.reject({ code: "readFailed" }));
  await settle();
  await gone();

  await act(async () => latest.resolve(workspacePage([{ id: "latest", width: 100, height: 100 }])));
  await settle();
  expect(toasts()).toHaveLength(0);
  expect(document.querySelector('.card[data-id="latest"]')).not.toBeNull();
});

it("没处理又失败几次：始终只有一条；亲手关掉后，下一次失败再出现", async () => {
  const { wall, ui } = longList(
    () => Promise.reject({ code: "readFailed" }),
    () => Promise.reject({ code: "readFailed" }),
  );
  render(ui(0));
  await settle();
  const more = async () => {
    act(() => wall.current!.loadMore());
    await settle();
  };
  await more();
  await more();
  await more();
  expect(toasts()).toHaveLength(1);

  fireEvent.click(screen.getByRole("button", { name: "知道了", hidden: true }));
  await gone();
  await settle();
  expect(toasts()).toHaveLength(0);
  await more();
  expect(toasts()).toHaveLength(1);
});

it("重新浏览、换范围、藏起或离开图片墙：旧通知当场收起，不留下过期的重试", async () => {
  const pending = new Promise<WorkspacePage>(() => {});
  const { wall, ui } = longList(
    () => Promise.reject({ code: "readFailed" }),
    () => pending,
  );
  const failPaging = async () => {
    act(() => wall.current!.loadMore());
    await settle();
    expect(toasts()).toHaveLength(1);
  };
  const view = render(ui(0));
  await settle();
  await failPaging();
  // 藏起只是让开，回来还在。
  view.rerender(ui(0, { hidden: true }));
  await gone();
  view.rerender(ui(0));
  await settle();
  expect(toasts()).toHaveLength(1);
  // 新的读取还没回来，旧通知已经收起。
  view.rerender(ui(0, { workspaceScope: { kind: "library", libraryId: "L2", scope: { kind: "all" } } }));
  await gone();
  expect(document.querySelectorAll(".card")).toHaveLength(0);
  view.unmount();

  const again = longList(
    () => Promise.reject({ code: "readFailed" }),
    () => pending,
  );
  const second = render(again.ui(0));
  await settle();
  act(() => again.wall.current!.loadMore());
  await settle();
  expect(toasts()).toHaveLength(1);
  second.rerender(again.ui(1));
  await gone();

  const third = longList(
    () => Promise.reject({ code: "readFailed" }),
    () => pending,
  );
  second.rerender(<div key="left" />);
  second.rerender(third.ui(0));
  await settle();
  act(() => third.wall.current!.loadMore());
  await settle();
  expect(toasts()).toHaveLength(1);
  second.rerender(<div key="left" />);
  await gone();
});
