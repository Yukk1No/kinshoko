import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { mockConvertFileSrc } from "@tauri-apps/api/mocks";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { overlayOpen } from "../../keymap/overlay";
import { fakeBackend } from "../../test/backend";
import { CompassDock } from "./CompassDock";
import { dockProps } from "./compass.fixtures";

vi.mock("../../library/SaveDestination", () => ({ useSaveDestination: () => ({ providers: [], ready: true }) }));

let backend: ReturnType<typeof fakeBackend.typed>;
beforeEach(() => {
  backend = fakeBackend.typed();
  mockConvertFileSrc("windows");
});
afterEach(() => vi.restoreAllMocks());

function openTray(over: Parameters<typeof dockProps>[0] = {}) {
  const props = dockProps({ place: "artists", ...over });
  render(<CompassDock {...props} />);
  // 托盘从 Dock 上再点“画师”拉出。
  const toggle = screen.getByRole("button", { name: "画师" });
  fireEvent.click(toggle);
  return { props, toggle, tray: screen.getByRole("region", { name: "速切画师" }) };
}

describe("速切托盘", () => {
  it("是页面上的一块区域，不是对话框：开着时页面快捷键照常响应", () => {
    const { toggle } = openTray();
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(overlayOpen()).toBe(false);
  });

  it("头像、收图动态：一天内有新图或有没看过的亮圆点，没完成检查的示警", () => {
    const { tray } = openTray();
    const rows = within(tray).getAllByRole("button", { name: /Alice|Bob|Carol/ });
    expect(rows.map((r) => r.textContent)).toEqual(["Alice今天", "BBob3 天前", "CCarol上次检查未完成"]);
    expect(rows[0].querySelector("img")?.getAttribute("src")).toContain("user-profile/a.png");
    expect(rows[1].querySelector("img")).toBeNull();
    expect(rows.map((r) => !!within(r).queryByRole("img", { name: "有新图" }))).toEqual([true, true, false]);
    expect(rows[2].querySelector(".k-warn-icon")).not.toBeNull();
  });

  it("打开、筛选与切换都不读 pixiv：不为单个画师请求资料", async () => {
    const { props, tray } = openTray();
    fireEvent.change(within(tray).getByRole("searchbox", { name: "按名字筛选画师" }), { target: { value: "bo" } });
    fireEvent.click(within(tray).getByRole("button", { name: /Bob/ }));
    expect(props.artists.onPick).toHaveBeenCalledWith({ userId: "22", name: "Bob", avatar: null });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(backend.calls()).toEqual([]);
  });

  it("筛选：没有匹配时说明，清空后回到全部", () => {
    const { tray } = openTray();
    const filter = within(tray).getByRole("searchbox", { name: "按名字筛选画师" });
    expect(document.activeElement).toBe(filter);
    fireEvent.change(filter, { target: { value: "zzz" } });
    expect(tray.textContent).toContain("没有匹配的画师");
    fireEvent.click(within(tray).getByRole("button", { name: "清空筛选" }));
    expect(within(tray).getAllByRole("listitem")).toHaveLength(3);
    expect(document.activeElement).toBe(filter);
  });

  it("Esc 收起并把焦点还给开它的按钮；输入法选字时的 Esc 不收起", async () => {
    const { toggle, tray } = openTray();
    const filter = within(tray).getByRole("searchbox");
    toggle.focus();
    fireEvent.click(toggle);
    fireEvent.click(toggle);
    const reopened = screen.getByRole("region", { name: "速切画师" });
    const input = within(reopened).getByRole("searchbox");
    fireEvent.keyDown(input, { key: "Escape", isComposing: true });
    expect(screen.queryByRole("region", { name: "速切画师" })).not.toBeNull();
    fireEvent.keyDown(input, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("region", { name: "速切画师" })).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(toggle));
    expect(filter.isConnected).toBe(false);
  });

  it("上下键在筛选框与名单之间走", () => {
    const { tray } = openTray();
    const filter = within(tray).getByRole("searchbox");
    filter.focus();
    fireEvent.keyDown(filter, { key: "ArrowDown", isComposing: true });
    expect(document.activeElement).toBe(filter);
    fireEvent.keyDown(filter, { key: "ArrowDown" });
    const rows = within(tray)
      .getAllByRole("listitem")
      .map((li) => li.querySelector("button")!);
    expect(document.activeElement).toBe(rows[0]);
    fireEvent.keyDown(rows[0], { key: "ArrowDown" });
    expect(document.activeElement).toBe(rows[1]);
    fireEvent.keyDown(rows[1], { key: "ArrowUp" });
    fireEvent.keyDown(rows[0], { key: "ArrowUp" });
    expect(document.activeElement).toBe(filter);
  });

  it("正在看的画师标为当前；完整名录交给页面并收起", async () => {
    const { props, tray } = openTray({
      artists: { ...dockProps().artists, current: { userId: "22", name: "Bob" } },
    });
    expect(within(tray).getByRole("button", { name: /Bob/ }).getAttribute("aria-current")).toBe("true");
    fireEvent.click(within(tray).getByRole("button", { name: "完整名录" }));
    expect(props.artists.onOpenDirectory).toHaveBeenCalled();
    await waitFor(() => expect(screen.queryByRole("region", { name: "速切画师" })).toBeNull());
  });

  it("没订阅画师时写还没有订阅画师", () => {
    const { tray } = openTray({ artists: { ...dockProps().artists, tray: [], count: 0 } });
    expect(tray.textContent).toContain("还没有订阅画师");
  });
});
