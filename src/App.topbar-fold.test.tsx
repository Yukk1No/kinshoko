// 主区很窄时顶栏仍是一行（Item #344）：查找框收成一颗钮，点它或按 Ctrl+F 在原行展开，Esc、点别处收回。
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { mockConvertFileSrc } from "@tauri-apps/api/mocks";
import { App } from "./App";
import { boxConditions, chips, openL1, smartApp, smartRow, type } from "./App.smart-folders.fixtures";
import { resize } from "./test/platform";
import { searchFolds } from "./workspace/useFoldedSearch";

vi.mock("./state/smartFolders", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./state/smartFolders")>()),
  SMART_FOLDERS_VISIBLE: true,
}));

let barWidth = 250;
beforeEach(() => {
  localStorage.clear();
  barWidth = 250;
  Object.defineProperty(HTMLElement.prototype, "clientWidth", {
    configurable: true,
    get(this: HTMLElement) {
      return this.classList.contains("topbar") ? barWidth : 1000;
    },
  });
  Object.defineProperty(HTMLElement.prototype, "clientHeight", { configurable: true, get: () => 800 });
  mockConvertFileSrc("windows");
});
afterEach(() => {
  vi.unstubAllGlobals();
});

const bar = () => document.querySelector<HTMLElement>(".topbar")!;
const field = () => screen.getByRole("combobox", { name: "查找参考图" });
const findButton = () => screen.queryByRole("button", { name: /^查找参考图/ });
const finding = () => bar().hasAttribute("data-finding");
/** 打开“横图”，主区窄到查找框收成钮。 */
async function narrow() {
  const fake = smartApp();
  render(<App />);
  await openL1();
  fireEvent.click(await smartRow("横图"));
  await screen.findByRole("button", { name: "横图 整个图库" });
  await waitFor(() => expect(findButton()).toBeTruthy());
  expect(document.querySelector("header.k-page-topbar.topbar[data-tauri-drag-region] > .topbar-tools")).toBeTruthy();
  return fake;
}

it("收成钮时纸签留在它左边，仍然点得开", async () => {
  await narrow();
  const lead = bar().querySelector<HTMLElement>(":scope > .search-lead")!;
  expect(lead.compareDocumentPosition(findButton()!)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  expect(bar().querySelector(".search .search-lead")).toBeNull();
  fireEvent.click(lead);
  await screen.findByRole("dialog", { name: "横图" });
});

it("点查找钮在原行展开，焦点进输入框；Esc 收回，焦点回到钮上", async () => {
  await narrow();
  fireEvent.click(findButton()!);
  expect(finding()).toBe(true);
  expect(document.activeElement).toBe(field());
  fireEvent.keyDown(field(), { key: "Escape" });
  expect(finding()).toBe(false);
  expect(document.activeElement).toBe(findButton());
});

it("候选开着时 Esc 先收候选，再按一次才收回；已有的条件都留着，钮上写个数", async () => {
  const fake = await narrow();
  fireEvent.click(findButton()!);
  await type("手");
  await waitFor(() => expect(boxConditions(fake)).toHaveLength(1));
  fireEvent.change(field(), { target: { value: "云" } });
  await screen.findByRole("listbox", { name: "查找参考图" });
  fireEvent.keyDown(field(), { key: "Escape" });
  expect(finding()).toBe(true);
  fireEvent.keyDown(field(), { key: "Escape" });
  expect(finding()).toBe(false);
  expect(chips()).toHaveLength(1);
  expect(findButton()!.getAttribute("aria-label")).toBe("查找参考图，已有 1 个条件");
  expect(findButton()!.textContent).toBe("1");
});

it("Ctrl+F 也能展开；点别处收回", async () => {
  await narrow();
  fireEvent.keyDown(document.body, { key: "f", ctrlKey: true });
  await waitFor(() => expect(finding()).toBe(true));
  expect(document.activeElement).toBe(field());
  fireEvent.pointerDown(document.body);
  await waitFor(() => expect(finding()).toBe(false));
});

it("窗口变宽，查找框放回顶栏，纸签回到槽里", async () => {
  await narrow();
  barWidth = 900;
  act(() => resize(bar()));
  expect(findButton()).toBeNull();
  expect(bar().hasAttribute("data-folded")).toBe(false);
  expect(bar().querySelector(".search > .search-lead")).toBeTruthy();
});

it("收起与放回各有一条线，停在中间时不来回跳", () => {
  expect(searchFolds(false, 300)).toBe(false);
  expect(searchFolds(false, 299)).toBe(true);
  expect(searchFolds(true, 339)).toBe(true);
  expect(searchFolds(true, 340)).toBe(false);
});

function resizeBar(width: number) {
  barWidth = width;
  act(() => resize(bar()));
}

const smartLead = () => screen.getByRole("button", { name: "横图 整个图库" });

it("纸签在查找框内外换位时双向保留焦点，不展开查找", async () => {
  await narrow();
  act(() => smartLead().focus());
  for (const width of [900, 250, 900]) {
    resizeBar(width);
    expect(finding()).toBe(false);
    expect(document.activeElement === smartLead()).toBe(true);
  }
});

it("查找框内的纸签有焦点时收窄，不把焦点交给输入框", async () => {
  await narrow();
  resizeBar(900);
  act(() => smartLead().focus());
  resizeBar(250);
  expect(finding()).toBe(false);
  expect(document.activeElement === smartLead()).toBe(true);
});

it("纸签的条件卡在宽窄切换时保持打开，关上后焦点回到当前纸签", async () => {
  await narrow();
  fireEvent.click(smartLead());
  const card = () => screen.findByRole("dialog", { name: "横图" });
  await card();
  for (const width of [900, 250]) {
    resizeBar(width);
    expect(finding()).toBe(false);
    expect((await card()).isConnected).toBe(true);
  }
  fireEvent.keyDown(await card(), { key: "Escape" });
  await waitFor(() => expect(screen.queryByRole("dialog", { name: "横图" })).toBeNull());
  await waitFor(() => expect(document.activeElement === smartLead()).toBe(true));
});

it("输入框有焦点时收窄仍展开查找", async () => {
  await narrow();
  resizeBar(900);
  act(() => field().focus());
  resizeBar(250);
  expect(finding()).toBe(true);
  expect(document.activeElement).toBe(field());
});
