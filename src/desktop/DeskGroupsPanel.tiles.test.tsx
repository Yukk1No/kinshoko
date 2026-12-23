import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { DeskLists } from "../bindings/DeskLists";
import type { GroupMember } from "../bindings/GroupMember";
import type { GroupSummary } from "../bindings/GroupSummary";
import type { ReferenceGroupView } from "../bindings/ReferenceGroupView";
import { fakeBackend } from "../test/backend";
import { pushStateChanged, trackTopicSubscriptions } from "../test/stateChanged";

// 活动卡片上的一张：移出、钉出已关闭的，以及卡片随之变样时焦点落在哪（#592）。IPC 用替身；钉图窗口的效果见 #591 的真机检查。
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
let members: GroupMember[] = [member("m1"), member("m2", { pinned: false })];
const view = (id: string): ReferenceGroupView => ({
  group: { id, name: "头发", createdAt: NOV_18, updatedAt: 0, members },
  members: members.map((m, i) => ({
    memberId: m.id,
    ...("captureFile" in m ? { captureFile: m.captureFile } : { libraryId: m.libraryId, imageId: m.imageId }),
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

const memberGroup = () => screen.getByRole("group", { name: "头发 的成员" });

describe("参考组面板：移出一张", () => {
  it("移出一个成员不先确认，提示里能撤销；焦点落到同一区的下一张", async () => {
    members = [member("m1"), member("m2"), member("m3")];
    await show(lists({ recent: [hair] }));
    const remove = within(memberGroup()).getByRole("button", { name: "移出 第 2 张（主库）" });
    remove.focus();
    await act(async () => {
      fireEvent.click(remove);
    });
    await flush();
    expect(ipc.removeMember).toHaveBeenCalledWith("g1", "m2");
    expect(screen.queryByRole("alertdialog")).toBeNull();

    members = [member("m1"), member("m3")];
    await changed(lists({ recent: [hair] }));
    await act(async () => {
      await new Promise((resolve) => requestAnimationFrame(resolve));
    });
    expect(document.activeElement?.getAttribute("aria-label")).toBe("提到最前 第 2 张（主库）");

    await act(async () => {
      fireEvent.click(await screen.findByRole("button", { name: "撤销" }));
    });
    expect(ipc.undoPrune).toHaveBeenCalledWith("t2");
  });

  it("移出时那组已经不在桌面上：照样移出，不给撤销不了的“撤销”", async () => {
    ipc.removeMember.mockResolvedValueOnce(null);
    await show(lists({ recent: [hair] }));
    fireEvent.click(within(memberGroup()).getByRole("button", { name: "移出 第 1 张（主库）" }));
    await flush();
    expect(ipc.removeMember).toHaveBeenCalledWith("g1", "m1");
    expect(screen.queryByRole("button", { name: "撤销", hidden: true })).toBeNull();
  });

  it("接连移出两张：只留最近那次的“撤销”，撤销写不进时错误提示上能再撤销", async () => {
    members = [member("m1"), member("m2")];
    await show(lists({ recent: [hair] }));
    fireEvent.click(within(memberGroup()).getByRole("button", { name: "移出 第 1 张（主库）" }));
    await flush();
    ipc.removeMember.mockResolvedValueOnce("t3");
    fireEvent.click(within(memberGroup()).getByRole("button", { name: "移出 第 2 张（主库）" }));
    await flush();
    await waitFor(() => expect(screen.getAllByRole("button", { name: "撤销" })).toHaveLength(1));
    ipc.undoPrune.mockRejectedValueOnce({ code: "io", message: "写不进" });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "撤销" }));
    });
    await flush();
    // 错误提示在原来那条退场时还被挡在无障碍树外，按按钮本身找。
    const retry = (await screen.findAllByRole("button", { name: "撤销", hidden: true })).find(
      (b) => b.getAttribute("data-type") === "error",
    );
    await act(async () => {
      fireEvent.click(retry!);
    });
    expect(ipc.undoPrune).toHaveBeenCalledTimes(2);
    expect(ipc.undoPrune).toHaveBeenLastCalledWith("t3");
  });
});

/** 等焦点回退落定（deskFocus.ts 在下一帧补一次）。 */
const settle = () =>
  act(async () => {
    await new Promise((resolve) => requestAnimationFrame(resolve));
  });
const pressed = async (name: string) => {
  const button = within(memberGroup()).getByRole("button", { name });
  button.focus();
  await act(async () => {
    fireEvent.click(button);
  });
  await flush();
};
const focused = () => document.activeElement?.getAttribute("aria-label");

describe("参考组面板：钉出已关闭的一张", () => {
  it("已关闭那一区展开时：焦点到已关闭的下一张；最后一张钉出、这一区消失时到钉着那区的同一张", async () => {
    members = [member("m1"), member("m2", { pinned: false }), member("m3", { pinned: false })];
    await show(lists({ favorites: [hair] }));
    await pressed("钉住 第 2 张（主库）");
    expect(ipc.repin).toHaveBeenCalledWith("g1", "m2");

    members = [member("m1"), member("m2"), member("m3", { pinned: false })];
    await changed(lists({ favorites: [hair] }));
    await settle();
    expect(focused()).toBe("钉住 第 3 张（主库）");

    await pressed("钉住 第 3 张（主库）");
    members = [member("m1"), member("m2"), member("m3")];
    await changed(lists({ favorites: [hair] }));
    await settle();
    expect(focused()).toBe("提到最前 第 3 张（主库）");
  });

  it("没收藏的组全部已关闭：钉出第一张后已关闭那一区折起，焦点到钉出的那张，不掉到页面上", async () => {
    members = [member("m1", { pinned: false }), member("m2", { pinned: false })];
    await show(lists({ recent: [hair] }));
    await pressed("钉住 第 1 张（主库）");

    members = [member("m1"), member("m2", { pinned: false })];
    await changed(lists({ recent: [hair] }));
    await settle();
    expect(screen.getByRole("button", { name: "已关闭 1 张" }).getAttribute("aria-expanded")).toBe("false");
    expect(focused()).toBe("提到最前 第 1 张（主库）");
  });

  it("钉着的那张提到最前：不挪焦点", async () => {
    members = [member("m1"), member("m2")];
    await show(lists({ recent: [hair] }));
    await pressed("提到最前 第 2 张（主库）");
    expect(ipc.repin).toHaveBeenCalledWith("g1", "m2");
    expect(focused()).toBe("提到最前 第 2 张（主库）");
  });
});

describe("参考组面板：缩略图", () => {
  it("同一张图的两个局部各自显示，点第二张只钉回第二个成员", async () => {
    members = [0, 40].map((y, i) =>
      member(`m${i + 1}`, {
        imageId: "same",
        pinned: false,
        crop: { x: 10, y, width: 80, height: 40 },
      }),
    );
    await show(lists({ favorites: [hair] }));
    const thumbs = [...memberGroup().querySelectorAll("img")];
    expect(thumbs.map((img) => img.style.getPropertyValue("object-view-box"))).toEqual([
      "xywh(10% 0% 80% 50%)",
      "xywh(10% 50% 80% 50%)",
    ]);
    expect(thumbs[0]!.style.width).toBe("100%");
    expect(thumbs[0]!.style.height).toBe("50%");
    expect(thumbs[0]!.src).toEqual(thumbs[1]!.src);
    await pressed("钉住 第 2 张（主库）");
    expect(ipc.repin).toHaveBeenCalledExactlyOnceWith("g1", "m2");
  });

  it("封印的成员画小圆锁，找不到原图的画警示图标，都不出图", async () => {
    members = [member("m1"), member("m2"), member("m3")];
    ipc.lists.mockResolvedValue(lists({ recent: [hair] }));
    ipc.group.mockImplementation((id: string) => {
      const v = view(id);
      v.members[1]!.state = { kind: "available", sealed: true };
      v.members[2]!.state = { kind: "unavailable", reason: { kind: "imageMissing" } };
      return Promise.resolve(v);
    });
    render(
      <SaveDestinationProvider safe>
        <ReferenceGroups />
      </SaveDestinationProvider>,
    );
    await flush();
    const thumbs = [...memberGroup().querySelectorAll(".desk-group-thumb")];
    expect(
      thumbs.map((el) => [
        el.querySelector("img") !== null,
        el.querySelector(".k-seal-lock") !== null,
        el.querySelector(".k-warn-icon") !== null,
      ]),
    ).toEqual([
      [true, false, false],
      [false, true, false],
      [false, false, true],
    ]);
  });
});
