import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { DeskLists } from "../bindings/DeskLists";
import type { GroupMember } from "../bindings/GroupMember";
import type { GroupSummary } from "../bindings/GroupSummary";
import type { ReferenceGroupView } from "../bindings/ReferenceGroupView";
import { fakeBackend } from "../test/backend";
import { pushStateChanged, trackTopicSubscriptions } from "../test/stateChanged";

// 参考组改成桌面后的侧栏面板（#592）。IPC 用替身；整桌换钉图的效果见 #591 的真机检查。
const ipc = vi.hoisted(() => ({
  lists: vi.fn(),
  groups: vi.fn(() => Promise.resolve([])),
  group: vi.fn(),
  switchTo: vi.fn(() => Promise.resolve()),
  newDesk: vi.fn(() => Promise.resolve()),
  favorite: vi.fn(() => Promise.resolve()),
  duplicate: vi.fn(() => Promise.resolve("copy")),
  repin: vi.fn(() => Promise.resolve()),
  repinAll: vi.fn(() => Promise.resolve({ opened: 1, failed: 0 })),
  prune: vi.fn(() => Promise.resolve({ count: 1, token: "t1" } as { count: number; token: string | null })),
  undoPrune: vi.fn((_token: string) => Promise.resolve()),
  forgetPrune: vi.fn((_token: string) => Promise.resolve()),
  split: vi.fn(
    (): Promise<{ to: string; switchError: unknown } | null> => Promise.resolve({ to: "g9", switchError: null }),
  ),
  undoSplit: vi.fn(() => Promise.resolve()),
  rename: vi.fn(() => Promise.resolve()),
  remove: vi.fn((id: string) => Promise.resolve({ groupId: id, name: id, unlinkedPins: [] })),
  restore: vi.fn(() => Promise.resolve()),
  purge: vi.fn(() => Promise.resolve()),
  removeMember: vi.fn((): Promise<string | null> => Promise.resolve("t2")),
  exportPackage: vi.fn((): Promise<string | null> => Promise.resolve("D:/导出/头发.kinshoko-group")),
  importPackage: vi.fn(() => Promise.resolve({ name: "别人的参考组" } as unknown)),
}));

vi.mock("../ipc", () => ({
  saveMemory: () => Promise.resolve({ importDestination: null, newLibraryParent: null }),
  deskReferenceGroups: ipc.lists,
  referenceGroups: ipc.groups,
  referenceGroup: ipc.group,
  groupSaveCaptures: () => Promise.resolve([]),
  captureUrl: (id: string) => `capture://${id}`,
  thumbnailUrl: (address: string) => `thumb://${address}`,
  switchReferenceGroup: ipc.switchTo,
  newReferenceDesk: ipc.newDesk,
  setReferenceGroupFavorite: ipc.favorite,
  duplicateReferenceGroup: ipc.duplicate,
  showGroupMember: ipc.repin,
  repinAllGroupMembers: ipc.repinAll,
  pruneUnpinnedMembers: ipc.prune,
  undoPruneUnpinned: ipc.undoPrune,
  forgetPruneUndo: ipc.forgetPrune,
  splitOffReferenceGroup: ipc.split,
  undoSplitOff: ipc.undoSplit,
  renameReferenceGroup: ipc.rename,
  deleteReferenceGroup: ipc.remove,
  restoreReferenceGroup: ipc.restore,
  purgeDeletedReferenceGroup: ipc.purge,
  removeDeskGroupMember: ipc.removeMember,
  exportReferenceGroupPackage: ipc.exportPackage,
  importReferenceGroupPackage: ipc.importPackage,
  openReferenceGroup: () => Promise.resolve(0),
  saveReferenceGroup: () => Promise.resolve(),
  savePinsToGroup: () => Promise.resolve(),
  onWorkspaceChanged: () => Promise.resolve(() => {}),
  workspaceDirectories: () => Promise.resolve({ status: { revision: "test", libraries: [] }, providers: [] }),
  registeredLibraries: () =>
    Promise.resolve([{ library: { id: "lib-a", name: "主库", root: "D:/a" }, unavailable: null }]),
}));

import { DeskNewGroupButton, ReferenceGroups } from "./DeskGroupsPanel";
import { SaveDestinationProvider } from "../library/SaveDestination";

const DAY = 24 * 60 * 60 * 1000;
const NOV_18 = new Date(2026, 10, 18, 10).getTime();
/** “现在”固定在同一年：不在今年的日期带年份（“2026年11月18日”），读真实时钟的话一跨年断言就不成立。 */
const NOW = new Date(2026, 10, 20, 12).getTime();

const group = (id: string, name: string, extra: Partial<GroupSummary> = {}): GroupSummary => ({
  id,
  name,
  memberCount: 2,
  libraryIds: ["lib-a"],
  createdAt: NOV_18,
  updatedAt: 0,
  problem: null,
  ...extra,
});
const hair = group("g1", "头发");
const hands = group("g2", "");
const old = group("g3", "旧的衣褶", { memberCount: 7 });

const placement = { x: 0, y: 0, scale: 1, flipH: false, flipV: false, rotation: 0 };
const member = (id: string, extra: Partial<GroupMember> = {}): GroupMember => ({
  id,
  libraryId: "lib-a",
  imageId: `img-${id}`,
  sourceWidth: 100,
  sourceHeight: 80,
  crop: null,
  placement,
  ...extra,
});
let members: GroupMember[] = [member("m1"), member("m2", { pinned: false })];
const view = (id: string): ReferenceGroupView => ({
  group: { id, name: "头发", createdAt: NOV_18, updatedAt: 0, members },
  members: members.map((m, i) => ({
    memberId: m.id,
    ...("captureFile" in m && m.captureFile
      ? { captureFile: m.captureFile }
      : { libraryId: "lib-a", imageId: `img-${m.id}` }),
    state: { kind: "available", sealed: i === 1 && id !== "g1" },
  })) as ReferenceGroupView["members"],
});

const flush = () =>
  act(async () => {
    for (let i = 0; i < 6; i++) await Promise.resolve();
  });

const lists = (extra: Partial<DeskLists>): DeskLists => ({
  onDesk: "g1",
  favorites: [],
  recent: [],
  older: [],
  ...extra,
});

async function show(desk: DeskLists) {
  ipc.lists.mockResolvedValue(desk);
  ipc.group.mockImplementation((id: string) => Promise.resolve(view(id)));
  render(
    <SaveDestinationProvider safe>
      <DeskNewGroupButton />
      <ReferenceGroups />
    </SaveDestinationProvider>,
  );
  await flush();
}

/** 参考组变了（例如切换之后）：后端按主题广播，面板重读三段。 */
async function changed(desk: DeskLists) {
  ipc.lists.mockResolvedValue(desk);
  await act(async () => {
    await pushStateChanged(["reference-groups"]);
  });
  await flush();
}

const section = (name: string) => screen.getByRole("list", { name });
const ids = (name: string) =>
  within(section(name))
    .getAllByRole("listitem")
    .filter((li) => li.classList.contains("desk-group"))
    .map((li) => li.dataset.id);

let topicSubscriptions: ReturnType<typeof trackTopicSubscriptions>;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: NOW });
  // 组件的 IPC 在上面逐条替换；假后端只提供 Tauri 事件循环给状态主题总线。
  fakeBackend.typed();
  topicSubscriptions = trackTopicSubscriptions();
});

// jsdom 没有 ResizeObserver；悬停高亮块（FluidList）用它跟随行的尺寸。
beforeAll(() => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
});
afterAll(() => {
  vi.unstubAllGlobals();
});

afterEach(() => {
  cleanup();
  topicSubscriptions.restore();
  vi.clearAllMocks();
  vi.useRealTimers();
  members = [member("m1"), member("m2", { pinned: false })];
});

const memberGroup = () => screen.getByRole("group", { name: "头发 的成员" });

describe("参考组面板：切换列表", () => {
  it("收藏、最近、更早三段；更早折着，点开才列出；没有名称的写新建日期", async () => {
    await show(lists({ favorites: [hair], recent: [hands], older: [old] }));
    expect(ids("收藏")).toEqual(["g1"]);
    expect(ids("最近")).toEqual(["g2"]);
    expect(within(section("收藏")).getByRole("button", { name: "头发" }).getAttribute("aria-current")).toBe("true");
    expect(
      within(section("最近"))
        .getByRole("button", { name: /^11月18日(?!.*更多操作)/ })
        .getAttribute("aria-current"),
    ).toBeNull();
    const toggle = screen.getByRole("button", { name: /^更早\s*1$/ });
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByText("旧的衣褶")).toBeNull();
    fireEvent.click(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(within(section("更早")).getByText("旧的衣褶")).toBeTruthy();
    expect(within(section("更早")).getByText("7")).toBeTruthy();
  });

  it("单击一项就换过去；桌面上的那一项再点不换；列表里只有行，成员在顶上的卡片里", async () => {
    await show(lists({ recent: [hair, group("g2", "手部")] }));
    expect(within(section("最近")).queryAllByRole("img")).toHaveLength(0);
    fireEvent.click(screen.getByRole("button", { name: "手部" }));
    await flush();
    expect(ipc.switchTo).toHaveBeenCalledWith("g2");
    fireEvent.click(within(section("最近")).getByRole("button", { name: "头发" }));
    await flush();
    expect(ipc.switchTo).toHaveBeenCalledTimes(1);
    await changed(lists({ onDesk: "g2", recent: [hair, group("g2", "手部")] }));
    expect(within(section("最近")).getByRole("button", { name: "手部" }).getAttribute("aria-current")).toBe("true");
    expect(screen.getByRole("region", { name: "手部" })).toBeTruthy();
  });

  it("收藏、最近也能折起；折起时段标题还在，张数写在标题上", async () => {
    await show(lists({ favorites: [hair], recent: [group("g2", "手部")] }));
    const toggle = screen.getByRole("button", { name: /^最近\s*1$/ });
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    fireEvent.click(toggle);
    expect(screen.queryByRole("list", { name: "最近" })).toBeNull();
    expect(ids("收藏")).toEqual(["g1"]);
  });

  it("“新参考组”清空桌面；桌面空着时变灰、没有卡片，写“桌面已空”", async () => {
    await show(lists({ recent: [hair] }));
    fireEvent.click(screen.getByRole("button", { name: "新参考组" }));
    await flush();
    expect(ipc.newDesk).toHaveBeenCalled();
    await changed(lists({ onDesk: null, recent: [hair] }));
    expect((screen.getByRole("button", { name: "新参考组" }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByRole("button", { name: "头发" }).getAttribute("aria-current")).toBeNull();
    expect(screen.queryByRole("group", { name: "头发 的成员" })).toBeNull();
    expect(screen.getByText("桌面已空")).toBeTruthy();
  });

  it("名单第一次就读不出来：写出原因，“重试”再读", async () => {
    ipc.lists.mockRejectedValueOnce({ code: "io", message: "读不出" });
    ipc.lists.mockResolvedValueOnce(lists({ recent: [hair] }));
    ipc.group.mockImplementation((id: string) => Promise.resolve(view(id)));
    render(
      <SaveDestinationProvider safe>
        <ReferenceGroups />
      </SaveDestinationProvider>,
    );
    await flush();
    // 原因与“重试”和名单一样在面板的滚动区里，面板只做外框。
    const failed = screen.getByRole("region", { name: "参考组" });
    expect(failed.querySelector(":scope > .k-scroll > [data-k-scroll-viewport] .k-error-text")).not.toBeNull();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "重试" }));
    });
    await flush();
    expect(ipc.lists).toHaveBeenCalledTimes(2);
    expect(screen.getByRole("region", { name: "头发" })).toBeTruthy();
  });
});

describe("参考组面板：移到新参考组", () => {
  it("较新的一段可以移到新参考组，提示里能撤销；最早那天没有这一项", async () => {
    members = [member("m1", { addedAt: NOV_18 }), member("m2", { addedAt: NOV_18 + DAY })];
    await show(lists({ recent: [hair] }));
    const shown = memberGroup();
    const buttons = within(shown).getAllByRole("button", { name: "移到新参考组" });
    expect(buttons).toHaveLength(1);
    expect(within(screen.getByRole("region", { name: /11月19日/ })).getByRole("button", { name: "移到新参考组" })).toBe(
      buttons[0],
    );
    await act(async () => {
      fireEvent.click(buttons[0]);
    });
    await flush();
    const d = new Date(NOV_18 + DAY);
    const day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    expect(ipc.split).toHaveBeenCalledWith(day);
    expect(await screen.findByText("已移到新参考组")).toBeTruthy();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "撤销" }));
    });
    expect(ipc.undoSplit).toHaveBeenCalled();
    expect(ipc.undoPrune).not.toHaveBeenCalled();
  });

  it("接连移到新参考组两次：只留最近那次的“撤销”，撤销写不进时错误提示上能再撤销", async () => {
    members = [member("m1", { addedAt: NOV_18 }), member("m2", { addedAt: NOV_18 + DAY })];
    await show(lists({ recent: [hair] }));
    for (let i = 0; i < 2; i++) {
      await act(async () => {
        fireEvent.click(screen.getByRole("button", { name: "移到新参考组" }));
      });
      await flush();
    }
    await waitFor(() => expect(screen.getAllByRole("button", { name: "撤销" })).toHaveLength(1));
    ipc.undoSplit.mockRejectedValueOnce({ code: "io", message: "写不进" });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "撤销" }));
    });
    await flush();
    const retry = (await screen.findAllByRole("button", { name: "撤销", hidden: true })).find(
      (b) => b.getAttribute("data-type") === "error",
    );
    await act(async () => {
      fireEvent.click(retry!);
    });
    expect(ipc.undoSplit).toHaveBeenCalledTimes(2);
  });

  it("移到新参考组后没能摆上桌面：错误提示说成员已移过去，上面照样能撤销", async () => {
    members = [member("m1", { addedAt: NOV_18 }), member("m2", { addedAt: NOV_18 + DAY })];
    ipc.split.mockResolvedValueOnce({ to: "g9", switchError: { code: "io", message: "换不过去" } });
    await show(lists({ recent: [hair] }));
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "移到新参考组" }));
    });
    await flush();
    expect(await screen.findByText("已移到新参考组，但没能摆上桌面")).toBeTruthy();
    expect(screen.queryByText("已移到新参考组")).toBeNull();
    const undo = (await screen.findAllByRole("button", { name: "撤销", hidden: true })).find(
      (b) => b.getAttribute("data-type") === "error",
    );
    await act(async () => {
      fireEvent.click(undo!);
    });
    expect(ipc.undoSplit).toHaveBeenCalled();
  });

  it("最早那天的都已关闭、折起来时，较新的一段照样能移到新参考组", async () => {
    members = [member("m1", { addedAt: NOV_18, pinned: false }), member("m2", { addedAt: NOV_18 + DAY })];
    await show(lists({ recent: [hair] }));
    const shown = memberGroup();
    expect(within(shown).getAllByRole("button", { name: "移到新参考组" })).toHaveLength(1);
  });
});
