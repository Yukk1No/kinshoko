import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { DeskLists } from "../bindings/DeskLists";
import type { GroupMember } from "../bindings/GroupMember";
import type { GroupSummary } from "../bindings/GroupSummary";
import type { ReferenceGroupView } from "../bindings/ReferenceGroupView";
import { fakeBackend } from "../test/backend";
import { pushStateChanged, trackTopicSubscriptions } from "../test/stateChanged";

// 参考组侧栏顶上的活动卡片：四种样子、全部钉上、移出已关闭、移出一张与焦点回退（#592）。IPC 用替身；整桌换钉图的效果见 #591 的真机检查。
const ipc = vi.hoisted(() => ({
  lists: vi.fn(),
  preview: vi.fn(),
  place: vi.fn(),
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
  previewDeskLayout: ipc.preview,
  placeDeskLayout: ipc.place,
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
const capture = (id: string, extra: Partial<GroupMember> = {}): GroupMember =>
  ({
    ...member(id, extra),
    libraryId: undefined,
    imageId: undefined,
    captureFile: `${id}.png`,
  }) as unknown as GroupMember;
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

let topicSubscriptions: ReturnType<typeof trackTopicSubscriptions>;

beforeEach(() => {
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
  members = [member("m1"), member("m2", { pinned: false })];
});

const card = () => screen.getByRole("region", { name: "头发" });
const memberGroup = () => screen.getByRole("group", { name: "头发 的成员" });
/** 卡头的状态点：有钉着的是实心点，全部已关闭或空组是空心圈（is-idle）。卡头不写张数读数。 */
const idle = () => card().querySelector(".desk-card-dot")!.classList.contains("is-idle");

describe("参考组面板：活动卡片", () => {
  it("只在打开排布时预览，沿用本次预览，连点不重复摆，重读之后可以还原", async () => {
    members = [member("m1"), member("m2"), member("m3", { pinned: false })];
    const column = (x: number) => [0, 100].map((y) => ({ x, y, width: 100, height: 80 }));
    const original = column(350);
    const preview = {
      token: "old",
      width: 800,
      height: 600,
      left: column(18),
      right: column(682),
      current: original,
      restore: null,
    };
    ipc.preview.mockResolvedValue(preview);
    let finish!: () => void;
    ipc.place
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finish = () => resolve({ kind: "applied" });
          }),
      )
      .mockResolvedValue({ kind: "applied" });
    await show(lists({ recent: [hair] }));
    expect(ipc.preview).not.toHaveBeenCalled();
    fireEvent.click(within(card()).getByRole("button", { name: "排布钉图" }));
    const right = await screen.findByRole("button", { name: "靠右排" });
    expect(screen.getByText("钉图排在屏幕一侧，可能挡住较宽或靠边的画布。")).toBeTruthy();
    expect(ipc.preview).toHaveBeenCalledWith("g1");
    expect(ipc.place).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "还原排布" })).toBeNull();
    fireEvent.click(right);
    fireEvent.click(right);
    expect(ipc.place).toHaveBeenCalledExactlyOnceWith("g1", "old", "right");
    ipc.preview.mockResolvedValue({ ...preview, token: "new", current: preview.right, restore: original });
    await act(async () => finish());
    fireEvent.click(await screen.findByRole("button", { name: "还原排布" }));
    await flush();
    expect(ipc.place).toHaveBeenLastCalledWith("g1", "new", "restore");
  });

  it("先说明会恢复上次的摆放，点全部钉上才恢复已关闭的成员", async () => {
    members = [member("m1", { pinned: false }), member("m2", { pinned: false })];
    await show(lists({ recent: [hair] }));
    expect(within(card()).getByText("按上次的位置、大小和前后顺序钉住。")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "排布钉图" })).toBeNull();
    expect(ipc.repinAll).not.toHaveBeenCalled();
    fireEvent.click(within(card()).getByRole("button", { name: "全部钉上" }));
    await flush();
    expect(ipc.repinAll).toHaveBeenCalledExactlyOnceWith("g1");
  });

  it("全部钉着：卡头实心点、不写张数，没有已关闭的凹槽和全部钉上或移出按钮", async () => {
    members = [member("m1"), member("m2")];
    await show(lists({ recent: [hair] }));
    expect(idle()).toBe(false);
    expect(card().querySelector(".desk-card-head")!.textContent).toBe("头发");
    expect(within(card()).queryByRole("button", { name: "全部钉上" })).toBeNull();
    expect(within(card()).queryByRole("button", { name: "移出已关闭" })).toBeNull();
  });

  it("成员区在滚动区里（菜单道）：溢出时右边让出滑块的道，不压缩略图角上的按钮", async () => {
    members = [member("m1"), member("m2")];
    await show(lists({ recent: [hair] }));
    const frame = memberGroup().parentElement!;
    expect(frame.className).toBe("k-scroll desk-card-body-area");
    expect(frame.dataset.lane).toBe("menu");
    expect(memberGroup().hasAttribute("data-k-scroll-viewport")).toBe(true);
  });

  it("同一图库的几张，读屏按位置分清", async () => {
    members = [member("m1"), member("m2"), member("m3", { pinned: false })];
    await show(lists({ favorites: [hair] }));
    expect(within(memberGroup()).getByRole("button", { name: "提到最前 第 1 张（主库）" })).toBeTruthy();
    expect(within(memberGroup()).getByRole("button", { name: "提到最前 第 2 张（主库）" })).toBeTruthy();
    expect(within(memberGroup()).getByRole("button", { name: "钉住 第 3 张（主库）" })).toBeTruthy();
    expect(within(memberGroup()).getByRole("button", { name: "移出 第 2 张（主库）" })).toBeTruthy();
  });

  it("有钉着也有已关闭（没收藏）：已关闭的折在凹槽里，不展开也能全部钉上、移出已关闭；展开后点一下钉住", async () => {
    members = [member("m1", { pinned: false }), member("m2")];
    await show(lists({ recent: [hair] }));
    const fold = within(card()).getByRole("button", { name: "已关闭 1 张" });
    expect(fold.getAttribute("aria-expanded")).toBe("false");
    expect(within(card()).getByRole("button", { name: "全部钉上" })).toBeTruthy();
    expect(within(card()).getByRole("button", { name: "移出已关闭" })).toBeTruthy();
    expect(within(memberGroup()).getAllByRole("listitem")).toHaveLength(1);
    fireEvent.click(fold);
    expect(fold.getAttribute("aria-controls")).toBe(within(memberGroup()).getAllByRole("list")[1]!.id);
    fireEvent.click(within(memberGroup()).getByRole("button", { name: "钉住 第 1 张（主库）" }));
    await flush();
    expect(ipc.repin).toHaveBeenCalledWith("g1", "m1");
  });

  it("收藏的组：已关闭的凹槽默认展开", async () => {
    members = [member("m1", { pinned: false }), member("m2")];
    await show(lists({ favorites: [hair] }));
    expect(within(card()).getByRole("button", { name: "已关闭 1 张" }).getAttribute("aria-expanded")).toBe("true");
    const tiles = within(memberGroup()).getAllByRole("listitem");
    expect(tiles.map((li) => li.classList.contains("is-unpinned"))).toEqual([false, true]);
  });

  it("全部钉上带着桌面上那组；有钉不出来的给一条汇总提示；焦点落到钉上的第一张", async () => {
    members = [member("m1", { pinned: false }), member("m2")];
    ipc.repinAll.mockResolvedValueOnce({ opened: 0, failed: 1 });
    await show(lists({ recent: [hair] }));
    const button = within(card()).getByRole("button", { name: "全部钉上" });
    button.focus();
    await act(async () => {
      fireEvent.click(button);
    });
    await flush();
    expect(ipc.repinAll).toHaveBeenCalledWith("g1");
    expect(await screen.findByText("有 1 张无法钉住")).toBeTruthy();

    members = [member("m1"), member("m2")];
    await changed(lists({ recent: [hair] }));
    await act(async () => {
      await new Promise((resolve) => requestAnimationFrame(resolve));
    });
    expect(document.activeElement?.getAttribute("aria-label")).toBe("提到最前 第 1 张（主库）");
  });

  it("移出已关闭不先确认：提示移出几张、含几张截图，能撤销；提示关掉没撤销就放掉撤销记录", async () => {
    members = [member("m1", { pinned: false }), capture("m2", { pinned: false }), member("m3")];
    ipc.prune.mockResolvedValueOnce({ count: 2, token: "t9" });
    await show(lists({ recent: [hair] }));
    await act(async () => {
      fireEvent.click(within(card()).getByRole("button", { name: "移出已关闭" }));
    });
    await flush();
    expect(ipc.prune).toHaveBeenCalledWith("g1");
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(await screen.findByText("已移出 2 张")).toBeTruthy();
    expect(screen.getByText("含 1 张未收藏的截图")).toBeTruthy();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "撤销" }));
    });
    expect(ipc.undoPrune).toHaveBeenCalledWith("t9");
    expect(ipc.forgetPrune).not.toHaveBeenCalled();

    ipc.prune.mockResolvedValueOnce({ count: 2, token: "t10" });
    await act(async () => {
      fireEvent.click(within(card()).getByRole("button", { name: "移出已关闭" }));
    });
    await flush();
    await act(async () => {
      fireEvent.click((await screen.findAllByRole("button", { name: "关闭提示", hidden: true })).at(-1)!);
    });
    await flush();
    await waitFor(() => expect(ipc.forgetPrune).toHaveBeenCalledWith("t10"));
  });

  it("移出已关闭时什么都没做（那组已不在桌面上）：不给提示", async () => {
    members = [member("m1", { pinned: false }), member("m2")];
    ipc.prune.mockResolvedValueOnce({ count: 0, token: null });
    await show(lists({ recent: [hair] }));
    await act(async () => {
      fireEvent.click(within(card()).getByRole("button", { name: "移出已关闭" }));
    });
    await flush();
    expect(screen.queryByRole("button", { name: "撤销" })).toBeNull();
  });

  it("全部已关闭：卡头空心圈；顶上整宽的“全部钉上”，下面“已关闭 N”与文字按钮“移出已关闭”，已关闭的直接平铺", async () => {
    members = [member("m1", { pinned: false }), member("m2", { pinned: false })];
    await show(lists({ recent: [hair] }));
    expect(idle()).toBe(true);
    const repin = within(card()).getByRole("button", { name: "全部钉上" });
    expect(repin.className).toContain("is-primary");
    expect(repin.textContent).toBe("全部钉上");
    const prune = within(card()).getByRole("button", { name: "移出已关闭" });
    expect(prune.className).toContain("is-quiet");
    expect(prune.className).toContain("is-danger");
    expect(prune.textContent).toBe("移出已关闭");
    expect(within(card()).queryByRole("button", { name: /^已关闭/ })).toBeNull();
    expect(within(memberGroup()).getAllByRole("listitem")).toHaveLength(2);
    await act(async () => {
      fireEvent.click(repin);
    });
    expect(ipc.repinAll).toHaveBeenCalledWith("g1");
  });

  it("有名称的空组：卡头空心圈、不写“0 张”；一行空状态，没有批量按钮", async () => {
    members = [];
    await show(lists({ recent: [hair] }));
    expect(idle()).toBe(true);
    expect(within(card()).queryByText("0 张")).toBeNull();
    expect(within(card()).getByText("还没有参考图。")).toBeTruthy();
    expect(within(card()).queryByRole("button", { name: "全部钉上" })).toBeNull();
  });

  it("成员读不出来：卡片里写原因，“重试”再读", async () => {
    ipc.lists.mockResolvedValue(lists({ recent: [hair] }));
    ipc.group.mockRejectedValueOnce({ code: "io", message: "读不出" });
    ipc.group.mockImplementation((id: string) => Promise.resolve(view(id)));
    render(
      <SaveDestinationProvider safe>
        <ReferenceGroups />
      </SaveDestinationProvider>,
    );
    await flush();
    const retry = within(card()).getByRole("button", { name: "重试" });
    await act(async () => {
      fireEvent.click(retry);
    });
    await flush();
    expect(within(memberGroup()).getAllByRole("listitem").length).toBeGreaterThan(0);
  });

  it("参考组变化时重读桌面上那组的成员，钉回后“已关闭”立即消失（#778）", async () => {
    members = [member("m1"), member("m2", { pinned: false })];
    await show(lists({ recent: [hair] }));
    expect(within(card()).getByRole("button", { name: "已关闭 1 张" })).toBeTruthy();
    const reads = ipc.group.mock.calls.length;

    members = [member("m1"), member("m2")];
    await changed(lists({ recent: [hair] }));

    expect(ipc.group.mock.calls.length).toBe(reads + 1);
    expect(within(card()).queryByRole("button", { name: /已关闭/ })).toBeNull();
  });

  it("收藏星标：按下状态跟着收藏走", async () => {
    await show(lists({ recent: [hair] }));
    const star = within(card()).getByRole("button", { name: "收藏" });
    expect(star.getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(star);
    await flush();
    expect(ipc.favorite).toHaveBeenCalledWith("g1", true);
  });

  it("成员跨几天时按添加日期分段，早的在前", async () => {
    members = [member("m1", { addedAt: NOV_18 + DAY }), member("m2", { addedAt: NOV_18 })];
    await show(lists({ recent: [hair] }));
    const days = within(memberGroup()).getAllByRole("heading");
    expect(days.map((h) => h.textContent)).toEqual([
      expect.stringMatching(/11月18日/),
      expect.stringMatching(/11月19日/),
    ]);
  });
});
