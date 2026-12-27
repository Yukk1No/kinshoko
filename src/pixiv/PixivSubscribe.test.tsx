import { describe, expect, it } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import type { NewSubscription } from "../bindings/NewSubscription";
import { fake, list, place, renderHome, setList } from "./PixivSubscribe.fixtures";
import { inspectWork } from "../test/pixiv";

/** 罗盘胶囊里的自动收图：先点开胶囊按钮，再在向上菜单里拨这一项。 */
async function autoMenuItem(label: string) {
  fireEvent.click(await screen.findByRole("button", { name: new RegExp(`^${label}`) }));
  return screen.findByRole("menuitemcheckbox", { name: label });
}

describe("关注与订阅分开（订阅页补充件 D3）", () => {
  it("详情面板里关注只写 pixiv；轻提示上的“订阅”才订阅（只收新作，和已订阅的画师收进同一个库），订阅后能撤销", async () => {
    renderHome();
    const band = await inspectWork("作品1，小林");
    fireEvent.click(within(band).getByRole("button", { name: "关注" }));
    await within(band).findByRole("button", { name: "已关注" });
    expect(fake.calls("subscription_set_follow")[0].args).toEqual({ userId: "77", on: true, private: false });
    expect(fake.calls("subscription_add")).toHaveLength(0);

    await screen.findByText("已关注「小林」");
    fireEvent.click(screen.getByRole("button", { name: "订阅" }));
    await waitFor(() => expect(fake.calls("subscription_add")).toHaveLength(1));
    const [added] = fake.calls("subscription_add")[0].args.subscriptions as NewSubscription[];
    expect(added).toMatchObject({
      target: { kind: "pixivArtist", userId: "77" },
      name: "小林",
      libraryId: "L",
      backlog: { kind: "newOnly" },
    });
    await screen.findByText("已订阅「小林」");
    fireEvent.click(screen.getByRole("button", { name: "撤销" }));
    await waitFor(() => expect(fake.calls("subscription_remove")).toHaveLength(1));
    expect(fake.calls("subscription_remove")[0].args).toEqual({
      id: "new-1",
      expected: { id: "new-1", libraryId: "L", includeExplicit: true, includeManga: false },
    });
  });

  it("墙上右键关注没订阅的画师，照常给带“订阅”的轻提示", async () => {
    renderHome();
    fireEvent.contextMenu(await screen.findByRole("option", { name: "作品1，小林" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "关注" }));
    await screen.findByText("已关注「小林」");
    expect(fake.calls("subscription_set_follow")[0].args).toEqual({ userId: "77", on: true, private: false });
    expect(screen.getByRole("button", { name: "订阅" })).toBeTruthy();
  });

  it("取消关注不退订；已订阅的画师关注时不弹订阅提示", async () => {
    setList([...list, { ...list[0], id: "s-77", name: "小林", target: { kind: "pixivArtist", userId: "77" } }]);
    renderHome();
    const band = await inspectWork("作品1，小林");
    const follow = within(band).getByRole("button", { name: "关注" });
    await waitFor(() => expect(follow).toHaveProperty("disabled", false));
    fireEvent.click(follow);
    const followed = await within(band).findByRole("button", { name: "已关注" });
    expect(screen.queryByText("已关注「小林」")).toBeNull();
    await waitFor(() => expect(followed).toHaveProperty("disabled", false));
    fireEvent.click(followed);
    await within(band).findByRole("button", { name: "关注" });
    expect(fake.calls("subscription_set_follow")[1].args).toEqual({ userId: "77", on: false, private: false });
    expect(fake.calls("subscription_remove")).toHaveLength(0);
    expect(fake.calls("subscription_add")).toHaveLength(0);
  });

  it("订阅名单还没读到时也能关注：关注不等订阅", async () => {
    fake.on("subscriptions", () => new Promise(() => {}));
    renderHome();
    const band = await inspectWork("作品1，小林");
    expect(within(band).getByRole("button", { name: "关注" })).toHaveProperty("disabled", false);
  });

  it("pixiv 上没关注成时不弹订阅提示，也不订阅", async () => {
    fake.on("subscription_set_follow", () => {
      throw { code: "subscriptionSource", reason: { code: "network" } };
    });
    renderHome();
    const band = await inspectWork("作品1，小林");
    fireEvent.click(within(band).getByRole("button", { name: "关注" }));
    await within(band).findByRole("button", { name: "关注" });
    expect(screen.queryByText("已关注「小林」")).toBeNull();
    expect(fake.calls("subscription_add")).toHaveLength(0);
  });
});

describe("就地开关", () => {
  it("没有可收进的图库时，轻提示带新建图库入口", async () => {
    fake.on("workspace_directories", {
      status: { revision: "test", libraries: [] },
      registrationOrder: [],
      providers: [],
    });
    renderHome();
    fireEvent.click(place("榜单"));
    const toggle = await autoMenuItem("自动收日榜");
    fireEvent.click(toggle);
    expect(await screen.findByText("还没有可以收进的图库")).toBeTruthy();
    expect(fake.calls("subscription_add")).toHaveLength(0);
    fireEvent.keyDown(document.body, { key: "Escape" });
    fireEvent.click(screen.getByRole("button", { name: "新建图库…" }));
    const dialog = await screen.findByRole("dialog", { name: "新建图库" });
    fireEvent.click(within(dialog).getByRole("button", { name: "取消" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "新建图库" })).toBeNull());
  });

  it("榜单页顶上“自动收日榜”订阅全年龄日榜前 50；打开后旁边写着收进哪个库，点开能换", async () => {
    renderHome();
    fireEvent.click(place("榜单"));
    const toggle = await autoMenuItem("自动收日榜");
    fireEvent.click(toggle);
    await waitFor(() => expect(toggle.getAttribute("aria-checked")).toBe("true"));
    const [added] = fake.calls("subscription_add")[0].args.subscriptions as NewSubscription[];
    expect(added.target).toEqual({ kind: "pixivRanking", period: "day", top: 50, explicit: false });
    // 还没有订阅榜单：收进这个入口上次亲手选的库。
    expect(added.libraryId).toBe("P");

    fireEvent.click(await screen.findByRole("menuitem", { name: "改收进的库" }));
    fireEvent.click(await screen.findByRole("option", { name: "参考库" }));
    await waitFor(() => expect(fake.calls("subscription_set_libraries")).toHaveLength(1));
    expect(fake.calls("subscription_set_libraries")[0].args).toMatchObject({
      changes: [{ id: "new-1", libraryId: "P", toLibraryId: "L" }],
    });
    await screen.findByRole("button", { name: "自动收日榜，收进「参考库」" });
    // 已收的图不搬：提示里说清楚；能撤销。
    await screen.findByText("日榜 前 50 以后收进「参考库」，已收的图留在「pixiv」");
    fireEvent.click(await screen.findByRole("button", { name: "撤销" }));
    await waitFor(() => expect(fake.calls("subscription_set_libraries")).toHaveLength(2));
    expect(fake.calls("subscription_set_libraries")[1].args).toMatchObject({
      changes: [{ id: "new-1", libraryId: "L", toLibraryId: "P" }],
    });
    await screen.findByRole("button", { name: "自动收日榜，收进「pixiv」" });
  });

  it("我的收藏页一个开关：公开和非公开收藏一起同步，只收之后新收藏的", async () => {
    renderHome();
    fireEvent.click(place("我的收藏"));
    const toggle = await autoMenuItem("同步收藏到图库");
    fireEvent.click(toggle);
    await waitFor(() => expect(fake.calls("subscription_add")).toHaveLength(1));
    const [added] = fake.calls("subscription_add")[0].args.subscriptions as NewSubscription[];
    expect(added).toMatchObject({
      target: { kind: "pixivBookmarks" },
      backlog: { kind: "newOnly" },
      privateBacklog: { kind: "newOnly" },
    });

    // 关掉可以撤销：按原来的库重新订阅，公开和非公开都只收之后的新收藏。
    fireEvent.click(toggle);
    await waitFor(() => expect(fake.calls("subscription_remove")).toHaveLength(1));
    fireEvent.click(await screen.findByRole("button", { name: "撤销" }));
    await waitFor(() => expect(toggle.getAttribute("aria-checked")).toBe("true"));
    const [back] = fake.calls("subscription_add")[1].args.subscriptions as NewSubscription[];
    expect(back).toMatchObject({
      target: { kind: "pixivBookmarks" },
      libraryId: added.libraryId,
      privateBacklog: { kind: "newOnly" },
    });
  });

  it("关掉榜单开关可以撤销，撤销前又打开了就不再加一条", async () => {
    renderHome();
    fireEvent.click(place("榜单"));
    const toggle = await autoMenuItem("自动收日榜");
    fireEvent.click(toggle);
    await waitFor(() => expect(toggle.getAttribute("aria-checked")).toBe("true"));
    fireEvent.click(toggle);
    await waitFor(() => expect(toggle.getAttribute("aria-checked")).toBe("false"));
    const undo = await screen.findByRole("button", { name: "撤销" });
    fireEvent.click(toggle);
    await waitFor(() => expect(toggle.getAttribute("aria-checked")).toBe("true"));
    fireEvent.click(undo);
    expect(fake.calls("subscription_add")).toHaveLength(2);
  });
});
