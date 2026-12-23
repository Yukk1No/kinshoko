// 存好的智能文件夹在侧栏里滚到看得见（#1210）：它所在的分支刚展开时高度从 0 长开，长完要再滚一次。
//
// 只在滚过之后的一小段时间里跟着分支长开。这段时间何时结束由用例决定（`holdTimers`）：靠真实时间的话，机器忙时
// 用例还没派发“长开了”，这段时间就先过完，断言随之失败。
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { mockConvertFileSrc } from "@tauri-apps/api/mocks";
import { App } from "./App";
import {
  dialogParts,
  menuItem,
  newDialog,
  openL1,
  smartApp,
  smartFolder,
  smartFolders,
  smartRow,
  textQuery,
} from "./App.smart-folders.fixtures";

vi.mock("./state/smartFolders", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./state/smartFolders")>()),
  SMART_FOLDERS_VISIBLE: true,
}));

beforeEach(() => {
  localStorage.clear();
  Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get: () => 1000 });
  Object.defineProperty(HTMLElement.prototype, "clientHeight", { configurable: true, get: () => 800 });
  mockConvertFileSrc("windows");
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

/** 一次 `height` 过渡结束，和浏览器里分支长开时一样往上冒。 */
function grown(target: Element) {
  const event = new Event("transitionend", { bubbles: true });
  Object.defineProperty(event, "propertyName", { value: "height" });
  act(() => {
    target.dispatchEvent(event);
  });
}

/** 跟着分支长开的时长（`smartFolderTree.tsx` 的 `GROWTH_MS`）。 */
const GROWTH_MS = 1000;

/** 扣下时长正好是 `ms` 的定时器，返回“让它们到点”。其余定时器照常走。 */
function holdTimers(ms: number) {
  const held: (() => void)[] = [];
  const real = globalThis.setTimeout;
  vi.spyOn(globalThis, "setTimeout").mockImplementation(((run: () => void, delay?: number, ...args: []) => {
    if (delay !== ms) return real(run, delay, ...args);
    held.push(run);
    return 0;
  }) as typeof setTimeout);
  return () => {
    expect(held.length).toBeGreaterThan(0);
    for (const run of held.splice(0)) run();
  };
}

it("存进没有下级的智能文件夹：新分支长开后再滚一次，新的一行不停在可见区外", async () => {
  const fake = smartApp();
  const scrolled = vi.spyOn(Element.prototype, "scrollIntoView");
  const windowPasses = holdTimers(GROWTH_MS);
  render(<App />);
  await openL1();
  fireEvent.click(await menuItem(await smartRow("坏引用"), "新建智能文件夹…"));
  const { name, confirm, write } = dialogParts(await newDialog());
  write("手");
  await waitFor(() => expect(confirm.disabled).toBe(false));
  fake.setFolders([...smartFolders, smartFolder("SF9", "坏引用里的手", "SF2", 0, textQuery("手"))]);
  fireEvent.change(name, { target: { value: "坏引用里的手" } });
  fireEvent.keyDown(name, { key: "Enter" });

  const row = await smartRow("坏引用里的手");
  await waitFor(() => expect(row.getAttribute("aria-current")).toBe("page"));
  const timesScrolled = () => scrolled.mock.contexts.filter((context) => context === row).length;
  await waitFor(() => expect(timesScrolled()).toBe(1));
  // 新分支是一层新的列表，从高度 0 长开。
  const branch = row.closest("ul") as HTMLElement;
  expect(branch.closest("li")?.getAttribute("aria-label")).toBe("坏引用");
  grown(branch);
  expect(timesScrolled()).toBe(2);
  // 不包着这一行的元素（顶栏）的过渡不算。
  grown(document.querySelector(".topbar") as HTMLElement);
  expect(timesScrolled()).toBe(2);
  // 这段时间过完就不再跟着滚：以后收起、展开分支时不把画师拉回来。
  windowPasses();
  grown(branch);
  expect(timesScrolled()).toBe(2);
});
