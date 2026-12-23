import { act, cleanup, render, screen, within } from "@testing-library/react";
import { afterAll, afterEach, beforeAll, beforeEach, vi } from "vitest";
import type { DeskLists } from "../bindings/DeskLists";
import type { GroupMember } from "../bindings/GroupMember";
import type { GroupSummary } from "../bindings/GroupSummary";
import type { MemberState } from "../bindings/MemberState";
import type { ReferenceGroupView } from "../bindings/ReferenceGroupView";
import { fakeBackend } from "../test/backend";
import { pushStateChanged, trackTopicSubscriptions } from "../test/stateChanged";

// 参考组侧栏（#592）测试共用的替身：IPC、名单与成员。各测试文件用
// `vi.mock("../ipc", async () => (await import("./DeskGroupsPanel.fixtures")).ipcModule)` 接上，再调一次 `setupPanel()`。
// 整桌换钉图的效果见 #591 的真机检查。

export const DAY = 24 * 60 * 60 * 1000;
export const NOV_18 = new Date(2026, 10, 18, 10).getTime();
/** “现在”固定在同一年：不在今年的日期带年份（“2026年11月18日”），读真实时钟的话一跨年断言就不成立。 */
const NOW = new Date(2026, 10, 20, 12).getTime();

export const ipc = {
  lists: vi.fn<() => Promise<DeskLists>>(),
  group: vi.fn<(id: string) => Promise<ReferenceGroupView>>(),
  preview: vi.fn(),
  place: vi.fn(),
  switchTo: vi.fn((_id: string) => Promise.resolve()),
  newDesk: vi.fn(() => Promise.resolve()),
  favorite: vi.fn((_id: string, _favorite: boolean) => Promise.resolve()),
  duplicate: vi.fn((_id: string, _name: string) => Promise.resolve("copy")),
  repin: vi.fn((_groupId: string, _memberId: string) => Promise.resolve()),
  repinAll: vi.fn((_id: string) => Promise.resolve({ opened: 1, failed: 0 })),
  prune: vi.fn(
    (_id: string): Promise<{ count: number; token: string | null }> => Promise.resolve({ count: 1, token: "t1" }),
  ),
  undoPrune: vi.fn((_token: string) => Promise.resolve()),
  forgetPrune: vi.fn((_token: string) => Promise.resolve()),
  split: vi.fn(
    (_day: string): Promise<{ to: string; switchError: unknown } | null> =>
      Promise.resolve({ to: "g9", switchError: null }),
  ),
  undoSplit: vi.fn(() => Promise.resolve()),
  rename: vi.fn((_id: string, _name: string) => Promise.resolve()),
  remove: vi.fn((id: string) => Promise.resolve({ groupId: id, name: id, unlinkedPins: [] })),
  restore: vi.fn((_deleted: unknown) => Promise.resolve()),
  purge: vi.fn((_id: string) => Promise.resolve()),
  removeMember: vi.fn((_groupId: string, _memberId: string): Promise<string | null> => Promise.resolve("t2")),
  exportPackage: vi.fn((_id: string): Promise<string | null> => Promise.resolve("D:/导出/头发.kinshoko-group")),
  importPackage: vi.fn((_library: string, _to: unknown): Promise<unknown> => Promise.resolve({ name: "别人的参考组" })),
  rememberImport: vi.fn((_to: unknown) => Promise.resolve()),
};

const library = { library: { id: "lib-a", name: "主库", root: "D:/a" }, unavailable: null };

export const ipcModule = {
  saveMemory: () => Promise.resolve({ importDestination: null, newLibraryParent: null }),
  deskReferenceGroups: ipc.lists,
  referenceGroups: () => Promise.resolve([]),
  referenceGroup: ipc.group,
  previewDeskLayout: ipc.preview,
  placeDeskLayout: ipc.place,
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
  rememberImportDestination: ipc.rememberImport,
  onWorkspaceChanged: () => Promise.resolve(() => {}),
  workspaceDirectories: () =>
    Promise.resolve({
      status: { revision: "test", libraries: [] },
      registrationOrder: ["lib-a"],
      providers: [
        {
          registration: library,
          sidebar: { all: 0, trash: 0, folders: [] },
          unassigned: 0,
          descendants: {},
        },
      ],
    }),
  registeredLibraries: () => Promise.resolve([library]),
};

export const group = (id: string, name: string, extra: Partial<GroupSummary> = {}): GroupSummary => ({
  id,
  name,
  memberCount: 2,
  libraryIds: ["lib-a"],
  createdAt: NOV_18,
  updatedAt: 0,
  problem: null,
  ...extra,
});
export const hair = group("g1", "头发");
export const bad = group("bad", "bad", {
  memberCount: 0,
  problem: { code: "groupInvalid", cause: { code: "notAGroup" } },
});

const placement = { x: 0, y: 0, scale: 1, flipH: false, flipV: false, rotation: 0 };
export const member = (id: string, extra: Partial<GroupMember> = {}): GroupMember => ({
  id,
  libraryId: "lib-a",
  imageId: `img-${id}`,
  sourceWidth: 100,
  sourceHeight: 80,
  crop: null,
  placement,
  ...extra,
});
export const closed = (id: string, extra: Partial<GroupMember> = {}) => member(id, { pinned: false, ...extra });
export const capture = (id: string, extra: Partial<GroupMember> = {}): GroupMember => {
  const { libraryId: _library, imageId: _image, ...rest } = member(id, extra) as GroupMember & Record<string, unknown>;
  return { ...rest, captureFile: `${id}.png` } as unknown as GroupMember;
};

export const SEALED: MemberState = { kind: "available", sealed: true };
export const MISSING: MemberState = { kind: "unavailable", reason: { kind: "imageMissing" } };

/** 后端此刻的成员：`members` 是桌面上那组（也是没另写的组）的，`states` 按成员 id 改能不能看。 */
export const desk: {
  members: GroupMember[];
  others: Record<string, GroupMember[]>;
  states: Record<string, MemberState>;
} = { members: [], others: {}, states: {} };

export const view = (id: string): ReferenceGroupView => {
  const members = desk.others[id] ?? desk.members;
  return {
    group: { id, name: "头发", createdAt: NOV_18, updatedAt: 0, members },
    members: members.map((m) => ({
      memberId: m.id,
      ...("captureFile" in m ? { captureFile: m.captureFile } : { libraryId: m.libraryId, imageId: m.imageId }),
      state: desk.states[m.id] ?? { kind: "available", sealed: false },
    })) as ReferenceGroupView["members"],
  };
};

export const lists = (extra: Partial<DeskLists> = {}): DeskLists => ({
  onDesk: "g1",
  favorites: [],
  recent: [hair],
  older: [],
  ...extra,
});

export const flush = () =>
  act(async () => {
    for (let i = 0; i < 6; i++) await Promise.resolve();
  });

/** 等焦点回退落定（deskFocus.ts 在下一帧补一次）。 */
export const settle = () =>
  act(async () => {
    await new Promise((resolve) => requestAnimationFrame(resolve));
  });

/** 只渲染，不设替身：名单与成员的读取由测试自己定。 */
export async function mount() {
  // 组件会读 `../ipc`，而它的替身就是本文件：等替身接上再载入。
  const { ReferenceGroups } = await import("./DeskGroupsPanel");
  const { SaveDestinationProvider } = await import("../library/SaveDestination");
  render(
    <SaveDestinationProvider safe>
      <ReferenceGroups
        collapse={
          <button type="button" className="k-icon-btn">
            收起侧栏
          </button>
        }
      />
    </SaveDestinationProvider>,
  );
  await flush();
}

export async function show(now: DeskLists = lists()) {
  ipc.lists.mockResolvedValue(now);
  ipc.group.mockImplementation((id) => Promise.resolve(view(id)));
  await mount();
}

/** 参考组变了（例如切换之后）：后端按主题广播，面板重读。 */
export async function changed(now: DeskLists = lists()) {
  ipc.lists.mockResolvedValue(now);
  await act(async () => {
    await pushStateChanged(["reference-groups"]);
  });
  await flush();
}

export const pane = () => screen.getByRole("region", { name: "参考组" });
export const memberGroup = () => screen.getByRole("group", { name: "头发 的成员" });
/** 一块里的图，按先后写读屏名称。 */
export const plates = (region: "pinned" | "closed") =>
  [...pane().querySelectorAll<HTMLElement>(`[data-region="${region}"] .desk-plate-body`)].map((el) =>
    el.getAttribute("aria-label"),
  );
export const focused = () =>
  document.activeElement?.getAttribute("aria-label") ?? document.activeElement?.textContent ?? null;

/** 先聚焦再点，等操作做完：核对按钮随操作消失后焦点去哪。 */
export async function press(button: HTMLElement) {
  button.focus();
  await act(async () => {
    button.click();
  });
  await flush();
}
export const pressed = (name: string) => press(within(pane()).getByRole("button", { name }));

/** 点开页标题，返回换组的浮层。 */
export async function openSwitcher(name = "头发") {
  await press(within(pane()).getByRole("button", { name }));
  return screen.findByRole("dialog", { name: "参考组" });
}

export const topics: { now: ReturnType<typeof trackTopicSubscriptions> } = {
  now: undefined as unknown as ReturnType<typeof trackTopicSubscriptions>,
};

/** 每个测试文件调一次：固定今天、接上状态主题总线，做完还原。 */
export function setupPanel() {
  // jsdom 没有 ResizeObserver；悬停高亮块（FluidList）与图的排版（PlateRows）用它跟随尺寸。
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
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"], now: NOW });
    desk.members = [member("m1"), closed("m2")];
    desk.others = {};
    desk.states = {};
    // 组件的 IPC 在上面逐条替换；假后端只提供 Tauri 事件循环给状态主题总线。
    fakeBackend.typed();
    topics.now = trackTopicSubscriptions();
  });
  afterEach(() => {
    cleanup();
    topics.now.restore();
    vi.clearAllMocks();
    vi.useRealTimers();
  });
}
