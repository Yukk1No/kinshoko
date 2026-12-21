import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { card, db, prepare, renderHome, setup, work } from "./PixivCollect.fixtures";

beforeEach(prepare);
afterEach(cleanup);

const destination = { libraryId: "L", folderId: "F" };

async function ready() {
  renderHome();
  await waitFor(() => expect(within(card("作品1，画师")).getByRole("img", { name: "已收" })).toBeTruthy());
  await waitFor(() => expect(db.fake.calls("workspace_directories").length).toBeGreaterThan(0));
}

function noWrites() {
  expect(db.fake.calls("remember_pixiv_destination")).toHaveLength(0);
  expect(db.fake.calls("subscription_set_bookmark")).toHaveLength(0);
  expect(db.fake.calls("subscription_collect")).toHaveLength(0);
}

describe("收图与 pixiv 收藏的决定分开", () => {
  it("记住的是位置。点心形仍说明公开性，取消没有任何写入", async () => {
    setup(destination);
    await ready();
    fireEvent.click(screen.getByRole("button", { name: /收藏.*“作品2”/ }));
    const dialog = within(await screen.findByRole("dialog"));
    expect(dialog.getByRole("button", { name: "在 pixiv 公开收藏并收图" })).toBeTruthy();
    expect(dialog.getByText("人体")).toBeTruthy();
    noWrites();
    fireEvent.click(dialog.getByRole("button", { name: "取消" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    noWrites();
  });

  it("没有收藏也能从卡片只收进上次的图库，不改 pixiv 收藏", async () => {
    setup(destination);
    await ready();
    fireEvent.click(screen.getByRole("button", { name: /收进图库“作品2”/ }));
    await waitFor(() => expect(db.fake.calls("subscription_collect")).toHaveLength(1));
    expect(db.fake.calls("subscription_collect")[0].args.destination).toEqual(destination);
    expect(db.fake.calls("subscription_set_bookmark")).toHaveLength(0);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("首次只收图说明不更改收藏，缺页收图也一样", async () => {
    setup(null);
    db.stored.push({ workId: "3", libraryId: "L", pages: [0] });
    await ready();
    fireEvent.click(screen.getByRole("button", { name: "补收“作品3”其余 1 页" }));
    const dialog = within(await screen.findByRole("dialog"));
    expect(dialog.getByText(/不更改 pixiv 收藏/)).toBeTruthy();
    expect(dialog.getByRole("button", { name: "收进图库" })).toBeTruthy();
    noWrites();
  });

  it("动图只确认 pixiv 非公开收藏，不选位置，不收图", async () => {
    setup(null);
    db.fake.on("subscription_browse", () => ({
      works: [work("1"), work("4", { kind: "animation", explicit: true })],
      next: null,
    }));
    await ready();
    fireEvent.click(screen.getByRole("button", { name: /收藏.*“作品4”/ }));
    const dialog = within(await screen.findByRole("dialog"));
    expect(dialog.queryByRole("combobox")).toBeNull();
    noWrites();
    fireEvent.click(dialog.getByRole("button", { name: "在 pixiv 非公开收藏" }));
    await waitFor(() => expect(db.fake.calls("subscription_set_bookmark")).toHaveLength(1));
    expect(db.fake.calls("subscription_set_bookmark")[0].args).toEqual({ illustId: "4", on: true, private: true });
    expect(db.fake.calls("subscription_collect")).toHaveLength(0);
    expect(db.fake.calls("remember_pixiv_destination")).toHaveLength(0);
  });

  it("批量把公开、非公开、只收图分开数，取消不写入", async () => {
    setup(destination);
    db.fake.on("subscription_browse", () => ({
      works: [work("1"), work("2", { explicit: true }), work("3", { bookmarked: true })],
      next: null,
    }));
    await ready();
    fireEvent.keyDown(card("作品1，画师"), { key: "a", ctrlKey: true });
    fireEvent.contextMenu(card("作品1，画师"));
    const menu = within(await screen.findByRole("menu", { name: /^已选/ }));
    fireEvent.click(menu.getByRole("menuitem", { name: /收藏/ }));
    const dialog = within(await screen.findByRole("dialog"));
    expect(dialog.getByText(/公开收藏 1 件.*非公开收藏 1 件/)).toBeTruthy();
    expect(dialog.getByText(/收进图库 2 件/)).toBeTruthy();
    noWrites();
    fireEvent.click(dialog.getByRole("button", { name: "取消" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    noWrites();
  });
});
