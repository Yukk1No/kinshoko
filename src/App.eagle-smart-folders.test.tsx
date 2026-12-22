// Eagle 智能文件夹的转换报告（#1193，docs/design/smart-folders.md 第 7 节）：开关打开后启动时按图库转换一次，
// 条件不全时一条常驻提示，点“查看”逐条列出；侧栏这一行的提醒图标说明条件不全。
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { mockConvertFileSrc } from "@tauri-apps/api/mocks";
import { App } from "./App";
import { menuItem, openL1, smartApp, smartRow } from "./App.smart-folders.fixtures";
import type { EagleSmartFolderReport } from "./bindings/EagleSmartFolderReport";
import "./test/settingsPanel";

vi.mock("./state/smartFolders", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./state/smartFolders")>()),
  SMART_FOLDERS_VISIBLE: true,
}));

/** 横图（SF1）从 Eagle 转换来：第一组有一条转不了，第二组有一条范围有变化。竖版照原样转换。 */
const reports: EagleSmartFolderReport[] = [
  {
    sourceId: "S1",
    externalId: "E1",
    smartFolderId: "SF1",
    name: "横图",
    sourceDeleted: false,
    issues: [
      {
        group: 0,
        rule: 0,
        loss: "unsupported",
        reason: "unsupportedRule",
        raw: { property: "tags", method: "equal", value: ["蓝发"] },
      },
      {
        group: 1,
        rule: 1,
        loss: "changedScope",
        reason: "substringInsteadOfPrefix",
        raw: { property: "url", method: "startWith", value: "https://www.pixiv" },
      },
    ],
  },
  { sourceId: "S1", externalId: "E2", smartFolderId: "SF1a", name: "竖版", sourceDeleted: false, issues: [] },
];
const NOTICE = "1 个从 Eagle 迁入的智能文件夹条件不全";

beforeEach(() => {
  localStorage.clear();
  Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get: () => 1000 });
  Object.defineProperty(HTMLElement.prototype, "clientHeight", { configurable: true, get: () => 800 });
  mockConvertFileSrc("windows");
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it("启动后每个可用图库转换一次；条件不全时提示，点“查看”逐条列出，看过后重开程序不再提示", async () => {
  const fake = smartApp({ eagleReports: reports });
  render(<App />);

  const toast = (await screen.findByText(NOTICE)).closest(".k-toast") as HTMLElement;
  await waitFor(() =>
    expect(fake.calls("convert_eagle_smart_folders").map((call) => call.args)).toEqual([
      { libraryId: "L1", enabled: true },
      { libraryId: "L2", enabled: true },
    ]),
  );

  fireEvent.click(within(toast).getByRole("button", { name: "查看" }));
  const dialog = await screen.findByRole("dialog", { name: "条件不全的智能文件夹" });
  const row = within(dialog).getByText("横图").closest("li") as HTMLElement;
  expect(row.textContent).toContain("第 1 组第 1 条");
  expect(row.textContent).toContain("标签 相等 蓝发");
  expect(row.textContent).toContain("没有对应的条件，没有转换");
  expect(row.textContent).toContain("第 2 组第 2 条");
  expect(row.textContent).toContain("链接 开头为 https://www.pixiv");
  expect(row.textContent).toContain("现在链接里任何位置有这段文字都算");
  // 照原样转换的竖版不列。
  expect(within(dialog).queryByText("竖版")).toBeNull();
  await waitFor(() => expect(screen.queryByText(NOTICE)).toBeNull());

  fireEvent.click(within(dialog).getByRole("button", { name: "关闭" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

  // 重开程序：照样转换，但这份报告看过了，不再提示。
  cleanup();
  const again = smartApp({ eagleReports: reports });
  render(<App />);
  await waitFor(() => expect(again.calls("convert_eagle_smart_folders")).toHaveLength(2));
  await openL1();
  await smartRow("横图");
  expect(screen.queryByText(NOTICE)).toBeNull();
});

it("Eagle 重新迁入后又有条件不全时再提示", async () => {
  smartApp({ eagleReports: reports });
  render(<App />);
  const toast = (await screen.findByText(NOTICE)).closest(".k-toast") as HTMLElement;
  fireEvent.click(within(toast).getByRole("button", { name: "查看" }));
  fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "关闭" }));
  cleanup();

  const changed = reports.map((report) =>
    report.smartFolderId === "SF1a"
      ? { ...report, issues: [{ ...reports[0]!.issues[0]!, raw: { property: "mtime", method: "after", value: [0] } }] }
      : report,
  );
  smartApp({ eagleReports: changed });
  render(<App />);
  expect(await screen.findByText(NOTICE)).toBeTruthy();
});

it("同一位置的规则在 Eagle 里改了：当作新的报告，再提示", async () => {
  smartApp({ eagleReports: reports });
  render(<App />);
  const toast = (await screen.findByText(NOTICE)).closest(".k-toast") as HTMLElement;
  fireEvent.click(within(toast).getByRole("button", { name: "查看" }));
  fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "关闭" }));
  cleanup();

  const [first, ...rest] = reports;
  const issues = first!.issues.map((issue, index) =>
    index === 0 ? { ...issue, raw: { property: "tags", method: "equal", value: ["红发"] } } : issue,
  );
  smartApp({ eagleReports: [{ ...first!, issues }, ...rest] });
  render(<App />);
  expect(await screen.findByText(NOTICE)).toBeTruthy();
});

it("在侧栏删掉条件不全的智能文件夹后，报告跟着重读，不再列它", async () => {
  const fake = smartApp({ eagleReports: reports });
  render(<App />);
  expect(await screen.findByText(NOTICE)).toBeTruthy();
  await openL1();
  const before = fake.calls("convert_eagle_smart_folders").length;
  // 后端的报告只列还在的智能文件夹。
  fake.on("convert_eagle_smart_folders", (args) => (args.libraryId === "L1" ? reports.slice(1) : []));
  fireEvent.click(await menuItem(await smartRow("横图"), "删除智能文件夹"));
  await waitFor(() => expect(fake.calls("convert_eagle_smart_folders").length).toBeGreaterThan(before));
  await waitFor(() => expect(screen.queryByText(NOTICE)).toBeNull());
});

it("Eagle 里删掉、照原样转换的智能文件夹：侧栏行尾说明 Eagle 里已删除，不算条件不全", async () => {
  smartApp({ eagleReports: [reports[0]!, { ...reports[1]!, sourceDeleted: true }] });
  render(<App />);
  await openL1();
  const row = await smartRow("竖版");
  await waitFor(() => expect(row.getAttribute("aria-description")).toBe("这个智能文件夹在 Eagle 里已删除"));
  expect(await screen.findByText(NOTICE)).toBeTruthy();
});

it("侧栏里条件不全的行，行尾提醒图标说明条件不全；坏引用另起一行说明", async () => {
  smartApp({
    eagleReports: [...reports, { ...reports[0]!, externalId: "E3", smartFolderId: "SF2", name: "坏引用" }],
  });
  render(<App />);
  await openL1();
  const partial = await smartRow("横图");
  await waitFor(() => expect(partial.getAttribute("aria-description")).toBe("条件不全：有的 Eagle 条件没有照原样转换"));
  expect(partial.querySelector(".smart-folder-warn")).toBeTruthy();
  expect((await smartRow("竖版")).getAttribute("aria-description")).toBeNull();
  const both = await smartRow("坏引用");
  await waitFor(() =>
    expect(both.getAttribute("aria-description")).toBe(
      "有条件用到的标签或文件夹已不在\n条件不全：有的 Eagle 条件没有照原样转换",
    ),
  );
});

it("从设置打开报告：在设置窗里换页，不叠第二个窗；看过后主窗口不再提示", async () => {
  smartApp({ eagleReports: reports });
  render(<App />);
  await screen.findByText(NOTICE);
  fireEvent.click(screen.getByRole("button", { name: "设置" }));
  const settings = await screen.findByRole("dialog", { name: "程序设置" });
  const entry = (await within(settings).findByText("1 个条件不全")).closest("li")!;
  fireEvent.click(within(entry).getByRole("button", { name: "查看" }));
  const page = await within(settings).findByRole("region", { name: "条件不全的智能文件夹" });
  expect(within(page).getByText("横图")).toBeTruthy();
  expect(screen.getAllByRole("dialog")).toEqual([settings]);
  fireEvent.click(within(page).getByRole("button", { name: "返回通用" }));
  const again = (await within(settings).findByText("1 个条件不全")).closest("li")!;
  await waitFor(() => expect(document.activeElement).toBe(within(again).getByRole("button", { name: "查看" })));
  fireEvent.click(within(settings).getByRole("button", { name: "关闭设置" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(screen.queryByText(NOTICE)).toBeNull();
});

it("关闭安全模式还没得到后端确认时，设置里的报告仍只写标签个数", async () => {
  const fake = smartApp({ eagleReports: reports });
  render(<App />);
  await screen.findByText(NOTICE);
  const toggle = () => fireEvent.keyDown(window, { key: "S", ctrlKey: true, shiftKey: true });
  fake.on("set_safe_mode", (args) => (args.on ? true : new Promise<never>(() => {})));
  toggle();
  await waitFor(() => expect(fake.calls("set_safe_mode")).toHaveLength(1));
  toggle();
  await waitFor(() => expect(fake.calls("set_safe_mode").at(-1)?.args).toEqual({ on: false }));
  fireEvent.click(screen.getByRole("button", { name: "设置" }));
  const settings = await screen.findByRole("dialog", { name: "程序设置" });
  const entry = (await within(settings).findByText("1 个条件不全")).closest("li")!;
  fireEvent.click(within(entry).getByRole("button", { name: "查看" }));
  const page = await within(settings).findByRole("region", { name: "条件不全的智能文件夹" });
  expect(page.textContent).toContain("标签 相等");
  expect(page.textContent).not.toContain("蓝发");
});
