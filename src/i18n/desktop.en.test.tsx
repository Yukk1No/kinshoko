import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { i18n } from "./instance";
import type { PinMenu } from "../bindings/PinMenu";
import type { DeskLists } from "../bindings/DeskLists";
import type { GroupSummary } from "../bindings/GroupSummary";
import type { ReferenceGroupView } from "../bindings/ReferenceGroupView";
import { expectNoChinese } from "../test/noChinese";

// 英文界面下桌面（钉图菜单、截图框选、截图、参考组）没有中文界面文案（#357）。
// 中文界面的文案由各组件自己的测试核对；参考组名、图库名是画师的数据。
//
// 卡片写“时刻”还是“日期加时刻”看它和今天是不是同一天，所以时间都从这个固定时刻算起，不读真实时钟：
// 写成“现在减 5 分钟”时，每天零点后的 5 分钟里那张截图是昨天的，断言必败。
const NOON = new Date(2026, 9, 10, 12, 0).getTime();
const ipc = vi.hoisted(() => ({
  groups: vi.fn(),
  group: vi.fn(),
  lists: vi.fn((): Promise<DeskLists> => Promise.resolve({ onDesk: null, favorites: [], recent: [], older: [] })),
  remove: vi.fn(() => Promise.resolve({ groupId: "g1", name: "Hair" })),
  /** 截图侧栏的列表；不另设时是两张（见下面 captureHistory）。 */
  captures: vi.fn((): Promise<unknown[] | null> => Promise.resolve(null)),
}));
vi.mock("../ipc", () => ({
  saveMemory: () => Promise.resolve({ importDestination: null, newLibraryParent: null, pixivDestination: null }),
  referenceGroups: ipc.groups,
  referenceGroup: ipc.group,
  deleteReferenceGroup: ipc.remove,
  restoreReferenceGroup: () => Promise.resolve(),
  purgeDeletedReferenceGroup: () => Promise.resolve(),
  deskReferenceGroups: ipc.lists,
  captureHistory: async () =>
    (await ipc.captures()) ?? [
      {
        id: "c1",
        width: 412,
        height: 380,
        createdAt: Date.now() - 5 * 60_000,
        pinned: true,
        collected: [],
        collectionState: "uncollected",
      },
      {
        id: "c2",
        width: 200,
        height: 100,
        createdAt: Date.now() - 3 * 86_400_000,
        pinned: false,
        collected: [{ libraryId: "lib-a", imageId: "img-a" }],
        collectionState: "collected",
      },
    ],
  shellSettings: () =>
    Promise.resolve({
      shortcuts: [
        { action: "capture", accelerator: "F1", problem: null },
        { action: "pinClipboard", accelerator: "F3", problem: null },
      ],
    }),
  captureUrl: (id: string) => `capture://${id}`,
  captureThumbUrl: (id: string, px: number) => `capture://${id}/thumb?w=${px}`,
  thumbnailUrl: (address: string) => `thumb://${address}`,
  onWorkspaceChanged: () => Promise.resolve(() => {}),
  workspaceDirectories: () =>
    Promise.resolve({
      status: { revision: "test", libraries: [] },
      providers: [
        {
          registration: { library: { id: "lib-a", name: "主库", root: "D:/a" }, unavailable: null },
          sidebar: { all: 0, trash: 0, folders: [] },
          unassigned: 0,
          descendants: {},
        },
      ],
    }),
  registeredLibraries: () =>
    Promise.resolve([
      { library: { id: "lib-a", name: "主库", root: "D:/a" }, unavailable: null },
      {
        library: { id: "lib-b", name: "移动盘库", root: "E:/b" },
        unavailable: { code: "system" as const, detail: "unplugged" },
      },
    ]),
}));

import { Menu } from "../ui/Menu";
import { PinMenuItems } from "../desktop/PinMenu";
import { CaptureHistoryPanel } from "../desktop/CaptureHistoryPanel";
import { ReferenceGroups } from "../desktop/DeskGroupsPanel";
import { SaveDestinationProvider } from "../library/SaveDestination";
import { ago } from "../desktop/relativeTime";

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: NOON });
  await act(async () => {
    await i18n.changeLanguage("en");
  });
});
afterEach(async () => {
  cleanup();
  vi.clearAllMocks();
  vi.useRealTimers();
  await act(async () => {
    await i18n.changeLanguage("zh-CN");
  });
});

const settle = () =>
  act(async () => {
    for (let i = 0; i < 8; i++) await Promise.resolve();
  });
const data = ["主库", "移动盘库", "头发参考", "光影"];

const pin = (extra: Partial<PinMenu>): PinMenu => ({
  pin: "P1",
  capture: false,
  opacity: 70,
  locked: false,
  actualSize: false,
  veiled: true,
  copyBlocked: true,
  canCollect: false,
  confirmReveal: false,
  ...extra,
});

function pinMenu(menu: PinMenu, onAction = vi.fn()) {
  render(
    <Menu.Root open>
      <Menu.Portal>
        <Menu.Positioner>
          <Menu.Popup aria-label="menu">
            <PinMenuItems menu={menu} act={onAction} />
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>,
  );
  return screen.getByRole("menu");
}

const summary: GroupSummary = {
  id: "g1",
  name: "头发参考",
  memberCount: 2,
  libraryIds: ["lib-a", "lib-x"],
  createdAt: 0,
  updatedAt: NOON,
  problem: null,
};
const placement = { x: 0, y: 0, scale: 1, flipH: false, flipV: false, rotation: 0 };
const view: ReferenceGroupView = {
  group: {
    id: "g1",
    name: "头发参考",
    createdAt: 0,
    updatedAt: summary.updatedAt,
    members: [
      {
        id: "m1",
        libraryId: "lib-a",
        imageId: "i1",
        sourceWidth: 100,
        sourceHeight: 80,
        crop: { x: 0, y: 0, width: 40, height: 30 },
        placement,
      },
      {
        id: "m2",
        libraryId: "lib-a",
        imageId: "i2",
        sourceWidth: 100,
        sourceHeight: 80,
        crop: null,
        placement,
        pinned: false,
      },
    ],
  },
  members: [
    { memberId: "m1", libraryId: "lib-a", imageId: "i1", state: { kind: "available", sealed: false } },
    { memberId: "m2", libraryId: "lib-a", imageId: "i2", state: { kind: "available", sealed: true } },
  ],
} as ReferenceGroupView;

describe("英文界面：桌面", () => {
  it("钉图菜单：资料库钉图、截图钉图与“显示这张图？”", async () => {
    expectNoChinese(pinMenu(pin({})), data);
    cleanup();
    expectNoChinese(pinMenu(pin({ capture: true, veiled: false, copyBlocked: false, canCollect: false })));
    cleanup();
    expectNoChinese(pinMenu(pin({ veiled: false })));
    expect(screen.getAllByRole("note").map((note) => note.textContent)).toEqual([
      "Can't copy this image in Safe mode",
      "Can't open this image in Safe mode",
    ]);
    cleanup();
    expectNoChinese(pinMenu(pin({ confirmReveal: true })));
    expect(screen.getByRole("menuitem", { name: "Show" })).toBeTruthy();
  });

  it.each([
    { state: "veiled reference", menu: pin({}), disabled: true },
    { state: "revealed reference", menu: pin({ veiled: false }), disabled: true },
    { state: "unsealed reference", menu: pin({ veiled: false, copyBlocked: false }), disabled: false },
    { state: "capture", menu: pin({ capture: true, veiled: false, copyBlocked: false }), disabled: false },
  ])("Open in Kinshoko: $state", ({ menu, disabled }) => {
    const onAction = vi.fn();
    pinMenu(menu, onAction);
    const open = screen.getByRole("menuitem", { name: "Open in Kinshoko" });
    expect(open.getAttribute("aria-disabled")).toBe(disabled ? "true" : null);
    fireEvent.click(open);
    if (disabled) expect(onAction).not.toHaveBeenCalled();
    else expect(onAction).toHaveBeenCalledWith("openInKinshoko");
  });

  it("截图卡片、底条与它的右键菜单", async () => {
    render(
      <SaveDestinationProvider safe={false}>
        <CaptureHistoryPanel />
      </SaveDestinationProvider>,
    );
    await settle();
    // 图库名是资料，不是界面文字。
    const data = ["主库"];
    const cards = [...document.querySelectorAll<HTMLElement>(".capture-tile-open")];
    expect(cards).toHaveLength(2);
    expect(cards[0]!.getAttribute("aria-label")).toMatch(/^\d{1,2}:\d{2}( [AP]M)?, 412 × 380, Pinned$/);
    await waitFor(() => expect(cards[1]!.getAttribute("aria-label")).toContain("Collected to “主库”"));
    expect(screen.getAllByRole("button", { name: "Copy" })).toHaveLength(2);
    expect(screen.getByRole("button", { name: "Collect" }).getAttribute("aria-disabled")).toBeNull();
    expect(screen.getByRole("button", { name: "Collect elsewhere…" })).toBeTruthy();
    expectNoChinese(document.body, data);
    fireEvent.contextMenu(cards[0]!);
    expect(await screen.findByRole("menu", { name: "Screenshot menu" })).toBeTruthy();
    expectNoChinese(document.body, data);
  });

  it("零点刚过：几分钟前的截图已是昨天的，卡片带上日期", async () => {
    vi.setSystemTime(new Date(2026, 9, 10, 0, 2));
    render(
      <SaveDestinationProvider safe={false}>
        <CaptureHistoryPanel />
      </SaveDestinationProvider>,
    );
    await settle();
    const [latest] = document.querySelectorAll<HTMLElement>(".capture-tile-open");
    expect(latest!.getAttribute("aria-label")).toMatch(/^Oct 9, \d{1,2}:\d{2}( [AP]M)?, 412 × 380, Pinned$/);
    expect(screen.getByRole("heading", { name: "Yesterday" })).toBeTruthy();
    expectNoChinese(document.body, ["主库"]);
  });

  it("截图侧栏空着时：标题、说明、“框选屏幕”与快捷键一行", async () => {
    ipc.captures.mockResolvedValueOnce([]);
    render(
      <SaveDestinationProvider safe={false}>
        <CaptureHistoryPanel />
      </SaveDestinationProvider>,
    );
    await settle();
    const empty = document.querySelector<HTMLElement>(".capture-empty")!;
    expect(empty.querySelector(".capture-empty-title")!.textContent).toBe("Nothing captured yet");
    expect(empty.querySelector(".capture-empty-desc")!.textContent).toBe("Capture an area to pin or collect");
    expect(screen.getByRole("button", { name: "Capture screen" })).toBeTruthy();
    expect(empty.querySelector(".capture-empty-shortcut")!.textContent).toBe("PressF1anytime");
    expectNoChinese(document.body);
  });

  it("参考组：两块成员、换组的名单、按天分开、更多操作与删除可撤销", async () => {
    const other = { ...summary, id: "g2", name: "" };
    ipc.lists.mockResolvedValue({ onDesk: "g1", favorites: [], recent: [summary, other], older: [] });
    const dated = structuredClone(view);
    dated.group.members[0]!.addedAt = NOON - 86_400_000;
    dated.group.members[1]!.addedAt = NOON;
    ipc.group.mockResolvedValue(dated);
    render(
      <SaveDestinationProvider safe>
        <ReferenceGroups collapse={null} />
      </SaveDestinationProvider>,
    );
    await settle();
    expectNoChinese(document.body, data);

    expect(screen.getByRole("group", { name: /members/i })).toBeTruthy();
    expect(screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent)).toEqual([
      "On desktop1",
      "Off desktop1",
    ]);
    expect(screen.getByRole("button", { name: "Pin all" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /^Split by day: Oct 9\s–\s10$/ }));
    await settle();
    expect(screen.getByRole("button", { name: "Move to new group" })).toBeTruthy();
    expectNoChinese(document.body, data);
    fireEvent.click(screen.getByRole("button", { name: "Back" }));

    fireEvent.click(screen.getByRole("button", { name: "头发参考" }));
    expect(await screen.findByRole("button", { name: /^Untitled [A-Z][a-z]{2} / })).toBeTruthy();
    expectNoChinese(document.body, data);
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    fireEvent.click(screen.getByRole("button", { name: /More actions/ }));
    expect(await screen.findByRole("menuitem", { name: "Remove those off desktop" })).toBeTruthy();
    fireEvent.click(await screen.findByRole("menuitem", { name: "Delete" }));
    expect(await screen.findByText("Reference group deleted")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Undo" })).toBeTruthy();
    expectNoChinese(document.body, data);
  });

  it("侧栏卡片上的相对时间", () => {
    const now = new Date(2026, 9, 10, 14, 40).getTime();
    expect(ago(now - 30_000, now)).toBe("Just now");
    expect(ago(now - 60_000, now)).toBe("1 minute ago");
    expect(ago(now - 120 * 60_000, now)).toBe("2 hours ago");
    expect(ago(new Date(2026, 9, 2).getTime(), now)).toBe("Oct 2");
    expect(ago(new Date(2025, 11, 30).getTime(), now)).toBe("Dec 30, 2025");
  });
});
