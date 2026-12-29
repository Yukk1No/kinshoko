import { act, fireEvent, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { group, hair, lists, openSwitcher, pane, press, settle, setupPanel, show } from "./DeskGroupsPanel.fixtures";

vi.mock("../ipc", async () => (await import("./DeskGroupsPanel.fixtures")).ipcModule);
setupPanel();
afterEach(() => {
  vi.restoreAllMocks();
});

it.each([
  [640, 480],
  [1280, 800],
])("%i × %i 展开“更早”后名单留在标题下方，Esc 回到标题", async (width, height) => {
  const recent = ["光影", "衣褶", "山林", "水面"].map((name) => group(name, name));
  const older = ["雾港", "衣纹", "旧街", "留白"].map((name) => group(name, name));
  await show(lists({ favorites: [hair], recent, older }));

  // jsdom 不排版。只给出窗口、标题和浮层的尺寸，交给真实浮层决定朝向。
  vi.spyOn(document.documentElement, "clientWidth", "get").mockReturnValue(width);
  vi.spyOn(document.documentElement, "clientHeight", "get").mockReturnValue(height);
  const title = within(pane()).getByRole("button", { name: hair.name });
  vi.spyOn(title, "getBoundingClientRect").mockReturnValue(new DOMRect(64, 20, 188, 32));
  const popup = await openSwitcher();
  const positioner = popup.closest<HTMLElement>(".k-positioner")!;
  vi.spyOn(positioner, "offsetWidth", "get").mockReturnValue(264);
  const measure = async (px: number) => {
    vi.spyOn(positioner, "offsetHeight", "get").mockReturnValue(px);
    await act(async () => {
      fireEvent.resize(window);
    });
  };

  // 折叠时能放下。展开后在 480 高的窗口中，标题下只剩 410 px，右侧却能放下 455 px。
  await measure(367);
  expect(popup.dataset.side).toBe("bottom");
  const toggle = within(popup).getByRole("button", { name: /^更早/ });
  await press(toggle);
  expect(within(popup).getByRole("list", { name: "更早" })).toBeTruthy();
  await measure(455);
  expect(popup.dataset.side).toBe("bottom");

  fireEvent.keyDown(toggle, { key: "Escape" });
  await settle();
  expect(document.activeElement).toBe(title);
});
