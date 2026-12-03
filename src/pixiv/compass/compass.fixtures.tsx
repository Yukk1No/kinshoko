import { mockConvertFileSrc } from "@tauri-apps/api/mocks";
import { render, screen } from "@testing-library/react";
import { vi } from "vitest";
import { CompassDock } from "./CompassDock";
import { libraries, library } from "./compassLibraries.fixtures";

export { libraries, library };
import type { TrayArtist } from "./types";

type Props = Parameters<typeof CompassDock>[0];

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

/** 主区（`.host`）的宽度，用例可以改。 */
export const hostBox = { width: 900 };

/** 每个用例前：两个图库、900 px 主区、pximg 地址可换算。 */
export function setUpDock() {
  mockConvertFileSrc("windows");
  hostBox.width = 900;
  libraries.list = [library("lib-a", "参考", "D:/refs"), library("lib-b", "照片", "D:/photos")];
  libraries.ready = true;
  const base = Object.getOwnPropertyDescriptor(Element.prototype, "clientWidth")!.get!;
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(function (this: HTMLElement) {
    return this.classList.contains("host") ? hostBox.width : base.call(this);
  });
}

/** 把罗盘 Dock 放进主区渲染；`rerender` 按块覆盖入参。 */
export function renderDock(over: Partial<Props> = {}) {
  const props = dockProps(over);
  const view = render(
    <div className="host pw-main">
      <CompassDock {...props} />
    </div>,
  );
  const rerender = (next: Partial<Props>) =>
    view.rerender(
      <div className="host pw-main">
        <CompassDock {...props} {...next} />
      </div>,
    );
  return { props, rerender, unmount: view.unmount, root: () => document.querySelector<HTMLElement>(".pw-dock")! };
}

export const nav = () => screen.getByRole("toolbar", { name: "订阅去处" });
