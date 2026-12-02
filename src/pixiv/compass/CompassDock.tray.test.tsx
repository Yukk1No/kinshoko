import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CompassDock } from "./CompassDock";
import { dockProps, nav, renderDock, setUpDock } from "./compass.fixtures";

vi.mock("../../library/SaveDestination", async () =>
  (await import("./compassLibraries.fixtures")).saveDestinationMock(),
);

beforeEach(setUpDock);
afterEach(() => vi.restoreAllMocks());

describe("速切托盘的开合", () => {
  const tray = () => screen.queryByRole("region", { name: "速切画师" });
  const gone = () => waitFor(() => expect(tray()).toBeNull());

  it("Dock 上的“画师”再点一次、或在它上面按上键，拉出托盘；再点收起", async () => {
    const { root } = renderDock({ place: "artists" });
    const artists = within(nav()).getByRole("button", { name: "画师" });
    fireEvent.click(artists);
    expect(tray()).not.toBeNull();
    expect(root().dataset.mode).toBe("artistTray");
    expect(screen.getByRole("button", { name: "速切画师" }).getAttribute("aria-expanded")).toBe("true");
    fireEvent.click(artists);
    expect(root().dataset.mode).toBe("cruise");
    await gone();
    fireEvent.keyDown(artists, { key: "ArrowUp" });
    expect(tray()).not.toBeNull();
  });

  it("换去处、进多选或搜索时收起，回来时不再自己弹出", async () => {
    const { props, rerender, root } = renderDock({ place: "artists" });
    fireEvent.click(screen.getByRole("button", { name: "速切画师" }));
    expect(tray()).not.toBeNull();
    rerender({ place: "artists", search: { ...props.search, open: true } });
    await gone();
    rerender({ place: "artists" });
    expect(root().dataset.mode).toBe("cruise");
    expect(tray()).toBeNull();
  });

  it("焦点在胶囊上时按 Esc 也收起，焦点回到开它的按钮", async () => {
    const { root } = renderDock({ place: "artists" });
    const toggle = screen.getByRole("button", { name: "速切画师" });
    toggle.focus();
    fireEvent.click(toggle);
    toggle.focus();
    fireEvent.keyDown(toggle, { key: "Escape", isComposing: true });
    expect(root().dataset.mode).toBe("artistTray");
    fireEvent.keyDown(toggle, { key: "Escape" });
    expect(root().dataset.mode).toBe("cruise");
    await gone();
    await waitFor(() => expect(document.activeElement).toBe(toggle));
  });

  it("在托盘里换画师或回名录：页面换了画师，焦点回到还在的那个按钮", async () => {
    const props = dockProps({ place: "artists" });
    const view = render(
      <div className="host">
        <CompassDock {...props} />
      </div>,
    );
    const toggle = screen.getByRole("button", { name: "速切画师" });
    toggle.focus();
    fireEvent.click(toggle);
    fireEvent.click(within(screen.getByRole("region", { name: "速切画师" })).getByRole("button", { name: /Bob/ }));
    expect(props.artists.onPick).toHaveBeenCalledWith({ userId: "22", name: "Bob", avatar: null });
    view.rerender(
      <div className="host">
        <CompassDock {...props} artists={{ ...props.artists, current: { userId: "22", name: "Bob" } }} />
      </div>,
    );
    const named = screen.getByRole("button", { name: "Bob" });
    expect(named).toBe(toggle);
    await waitFor(() => expect(document.activeElement).toBe(named));

    fireEvent.click(named);
    fireEvent.click(within(screen.getByRole("region", { name: "速切画师" })).getByRole("button", { name: "完整名录" }));
    view.rerender(
      <div className="host">
        <CompassDock {...props} />
      </div>,
    );
    await gone();
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("button", { name: "速切画师" })));
    expect(document.activeElement?.isConnected).toBe(true);
  });

  it("点到 Dock 外面收起，焦点留在点到的地方", async () => {
    const { root } = renderDock({ place: "artists" });
    fireEvent.click(screen.getByRole("button", { name: "速切画师" }));
    fireEvent.pointerDown(document.body);
    expect(root().dataset.mode).toBe("cruise");
    await gone();
  });
});

describe("搜索", () => {
  it("凹槽搜索条换掉 Dock；关键词回车提交，链接写“打开”", () => {
    const { props, root, rerender } = renderDock({ search: { ...dockProps().search, open: true, text: "miku" } });
    expect(root().dataset.mode).toBe("search");
    expect(screen.queryByRole("toolbar", { name: "订阅去处" })).toBeNull();
    const input = screen.getByRole("searchbox", { name: "搜索" });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(props.search.onSubmit).toHaveBeenCalledWith({ kind: "works", word: "miku" });

    rerender({ search: { ...props.search, open: true, text: "https://www.pixiv.net/users/678" } });
    const open = screen.getByRole("button", { name: "打开画师 678" });
    expect(open.textContent).toBe("打开");
    fireEvent.click(open);
    expect(props.search.onSubmit).toHaveBeenLastCalledWith({ kind: "artist", id: "678" });
  });

  it("Esc 收起；输入法选字时的 Esc 不收起", () => {
    const { props } = renderDock({ search: { ...dockProps().search, open: true, text: "mi" } });
    const input = screen.getByRole("searchbox", { name: "搜索" });
    fireEvent.keyDown(input, { key: "Escape", isComposing: true });
    fireEvent.keyDown(input, { key: "Escape", keyCode: 229 });
    expect(props.search.onClose).not.toHaveBeenCalled();
    fireEvent.keyDown(input, { key: "Escape" });
    expect(props.search.onClose).toHaveBeenCalledTimes(1);
  });

  it("切换作品或画师", () => {
    const { props } = renderDock({ search: { ...dockProps().search, open: true } });
    fireEvent.click(screen.getByRole("button", { name: "画师" }));
    expect(props.search.onKind).toHaveBeenCalledWith("artists");
  });
});
