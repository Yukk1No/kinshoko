// 查看没有完成自动标签的图（#475）：从右下角图标的右键菜单或设置 › 自动标签的“查看”回到图片墙，
// 范围是全部图库，查找框里只有可以去掉的条件块“自动标签未完成”。
import { empty } from "./settings/Backup.fixtures";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { mockConvertFileSrc } from "@tauri-apps/api/mocks";
import { App } from "./App";
import { appStartup } from "./App.fixtures";
import { fakeBackend, shellSettings } from "./test/backend";
import type { SearchInput } from "./bindings/SearchInput";
import type { WorkspaceCard } from "./bindings/WorkspaceCard";
import type { TaggingSnapshot } from "./bindings/TaggingSnapshot";
import type { TaggingStatus } from "./bindings/TaggingStatus";
import "./test/settingsPanel";

// 开机遮罩换成一个按钮：点了就算退场（#175 的结果提示等它）。
vi.mock("./shell/StartupSplash", () => ({
  StartupSplash: ({ onGone }: { onGone?: () => void }) => (
    <button type="button" onClick={onGone}>
      遮罩退场
    </button>
  ),
}));

const libraries = [{ library: { id: "L1", name: "甲库", root: "A" }, unavailable: null }];
const cards: WorkspaceCard[] = [
  {
    id: "a1",
    libraryId: "L1",
    imageId: "i1",
    width: 100,
    height: 100,
    adult: false,
    sources: [
      { libraryId: "L1", libraryName: "甲库", imageId: "i1", unavailable: null, matches: true, deleted: false },
    ],
  },
];
const unfinished = {
  state: "idle",
  model: "x",
  device: "cpu",
  gpu: null,
  tagged: 0,
  unknown: 0,
  failed: { unreadable: 1, crashed: 0 },
} satisfies TaggingStatus;

function backend(registered: typeof libraries = libraries, tagging: () => TaggingSnapshot = () => unfinished) {
  const resolved: SearchInput[] = [];
  const status = { revision: "r1", libraries: registered };
  fakeBackend.typed({
    safe_mode: false,
    registered_libraries: registered,
    workspace_status: status,
    backup_status: empty,
    workspace_directories: {
      status,
      registrationOrder: [],
      providers: registered.map((registration) => ({
        registration,
        sidebar: { all: 1, trash: 0, folders: [] },
        unassigned: 0,
        descendants: {},
      })),
    },
    workspace_tag_groups: [],
    import_tasks: [],
    reference_groups: [],
    workspace_candidates: [],
    workspace_browse: { cards, total: cards.length, nextCursor: null, status },
    workspace_sidebar: { all: 1, trash: 0, folders: [] },
    workspace_resolve: (args) => {
      const input = args.input as SearchInput;
      resolved.push(input);
      return {
        conditions: input.conditions.map((c) => ({
          negate: c.negate,
          any: c.any.map(() => ({ kind: "taggingUnfinished" })),
        })),
      };
    },
    tagging_status: tagging,
    tagging_models: { model: "x", selected: null, options: [] },
    shell_settings: shellSettings({ viewerBackground: "mid" }),
    app_info: { productName: "Kinshoko", version: "1" },
    // 启动时取走留给主窗口的收集请求：没有。
    ...appStartup,
  });
  return resolved;
}

beforeEach(() => {
  localStorage.clear();
  Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get: () => 1000 });
  Object.defineProperty(HTMLElement.prototype, "clientHeight", { configurable: true, get: () => 800 });
  mockConvertFileSrc("windows");
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const chips = () => screen.getByRole("list", { name: "查找条件" });
const filtered = (resolved: SearchInput[]) =>
  waitFor(() => {
    expect(resolved.at(-1)?.conditions).toEqual([{ any: [{ kind: "taggingUnfinished" }], negate: false }]);
    expect(within(chips()).getByText("自动标签未完成")).toBeTruthy();
  });

describe("查看没有完成自动标签的图（#475）", () => {
  it("右下角图标右键“查看这些图”：查找框里加上条件块", async () => {
    const resolved = backend();
    render(<App />);
    const icon = await screen.findByRole("button", { name: /重试没有完成的图/ });
    fireEvent.contextMenu(icon, { clientX: 10, clientY: 10 });
    fireEvent.click(await screen.findByRole("menuitem", { name: "查看这些图" }));
    await filtered(resolved);
  });

  it("设置 › 自动标签里点“查看”：关掉设置，回到图片墙筛出这些图", async () => {
    const resolved = backend();
    render(<App />);
    const icon = await screen.findByRole("button", { name: /重试没有完成的图/ });
    fireEvent.contextMenu(icon, { clientX: 10, clientY: 10 });
    fireEvent.click(await screen.findByRole("menuitem", { name: "自动标签设置" }));
    const row = await screen.findByRole("listitem", { name: "状态" });
    fireEvent.click(await within(row).findByRole("button", { name: "查看" }));
    await waitFor(() => expect(screen.queryByRole("listitem", { name: "状态" })).toBeNull());
    await filtered(resolved);
  });
});

describe("没有图库时的打标圆钮（#175）", () => {
  it("空页右下角单独放一个圆钮；没有图库可查，右键没有“查看这些图”", async () => {
    backend([]);
    render(<App />);
    const solo = () => document.querySelector<HTMLElement>(".app-main-centered .k-tagging-activity");
    await waitFor(() => expect(solo()).not.toBeNull());
    const icon = solo()!;
    expect(icon.getAttribute("aria-label")).toMatch(/重试没有完成的图/);
    // 图片页还挂着但藏起来了，那里的圆钮不能操作；能操作的只有空页上的这一个。
    expect(document.querySelectorAll(".k-tagging-activity:not([inert])")).toEqual(
      expect.objectContaining({ length: 1 }),
    );
    fireEvent.contextMenu(icon, { clientX: 10, clientY: 10 });
    expect(await screen.findByRole("menuitem", { name: "忽略" })).toBeTruthy();
    expect(screen.queryByRole("menuitem", { name: "查看这些图" })).toBeNull();
  });
});

describe("一轮的结果等开机遮罩退场（#175）", () => {
  it("遮罩还在时不弹，退场后才弹", async () => {
    // 结算超过 5 秒的结果不弹：停住日期，机器忙时渲染整个窗口花上几秒也还是刚结算。
    vi.useFakeTimers({ toFake: ["Date"] });
    const finishedAtMs = Date.now();
    backend(libraries, () => ({
      ...unfinished,
      failed: { unreadable: 0, crashed: 0 },
      feedback: { revision: 2, wave: null, last: { id: "boot", count: 4, partial: false, finishedAtMs } },
    }));
    render(<App />);
    await waitFor(() => expect(document.querySelector(".k-wall-corner")).not.toBeNull());
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(screen.queryByText("自动标签：已完成 4 张")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "遮罩退场" }));
    expect(await screen.findByText("自动标签：已完成 4 张")).toBeTruthy();
  });
});
