import { vi } from "vitest";
import type { WorkspaceDirectory } from "../../bindings/WorkspaceDirectory";
import type { CompassDock } from "./CompassDock";
import type { TrayArtist } from "./types";

type Props = Parameters<typeof CompassDock>[0];

/** 一个登记过的图库；`offline` 时不可用。 */
export function library(id: string, name: string, root: string, offline = false): WorkspaceDirectory {
  return {
    registration: {
      library: { id, name, root },
      unavailable: offline ? { code: "libraryNotOpen" } : null,
    },
    sidebar: offline ? null : { folders: [] },
    unassigned: 0,
    descendants: {},
  } as unknown as WorkspaceDirectory;
}

export const NOW = Date.UTC(2026, 11, 3, 12);
const HOUR = 60 * 60 * 1000;

export const TRAY: TrayArtist[] = [
  {
    userId: "11",
    name: "Alice",
    avatar: "https://i.pximg.net/user-profile/a.png",
    lastNewAt: NOW - 2 * HOUR,
    unseen: false,
    failed: false,
  },
  { userId: "22", name: "Bob", avatar: null, lastNewAt: NOW - 3 * 24 * HOUR, unseen: true, failed: false },
  { userId: "33", name: "Carol", avatar: null, lastNewAt: null, unseen: false, failed: true },
];

/** 罗盘 Dock 的全部入参，回调都是 `vi.fn()`；`over` 按块覆盖。 */
export function dockProps(over: Partial<Props> = {}): Props {
  return {
    place: "following",
    onPlace: vi.fn(),
    ranking: {
      period: "day",
      onPeriod: vi.fn(),
      auto: { subscriptionId: null, libraryId: null },
      onToggle: vi.fn(),
      onPickLibrary: vi.fn(),
      onCreateLibrary: vi.fn(),
    },
    bookmarks: {
      visibility: "public",
      onVisibility: vi.fn(),
      onlyUncollected: false,
      onOnlyUncollected: vi.fn(),
      auto: { subscriptionId: null, libraryId: null },
      onToggle: vi.fn(),
      onPickLibrary: vi.fn(),
      onCreateLibrary: vi.fn(),
    },
    artists: {
      current: null,
      kind: "illust",
      onKind: vi.fn(),
      count: TRAY.length,
      tray: TRAY,
      onPick: vi.fn(),
      onOpenDirectory: vi.fn(),
    },
    search: {
      open: false,
      text: "",
      kind: "works",
      onOpen: vi.fn(),
      onText: vi.fn(),
      onKind: vi.fn(),
      onSubmit: vi.fn(),
      onClose: vi.fn(),
    },
    selection: null,
    now: NOW,
    ...over,
  };
}
