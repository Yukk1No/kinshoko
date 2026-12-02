import { describe, expect, it } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import type { NewSubscription } from "../bindings/NewSubscription";
import { fake, list, place, renderHome, setList } from "./PixivSubscribe.fixtures";
import { inspectWork } from "../test/pixiv";

describe("关注即订阅", () => {
  it("详情面板里关注：pixiv 上关注，同时订阅这位画师（只收新作，和已订阅的画师收进同一个库）；取消关注同时退订", async () => {
    renderHome();
    const band = await inspectWork("作品1，小林");
    fireEvent.click(within(band).getByRole("button", { name: "关注" }));
    await within(band).findByRole("button", { name: "已关注，自动收" });
    expect(fake.calls("subscription_set_follow")[0].args).toEqual({ userId: "77", on: true });
    const [added] = fake.calls("subscription_add")[0].args.subscriptions as NewSubscription[];
    expect(added).toMatchObject({
      target: { kind: "pixivArtist", userId: "77" },
      name: "小林",
      libraryId: "L",
      backlog: { kind: "newOnly" },
    });

    // 画师页里跟着出现。
    fireEvent.click(place("画师"));
    expect(within(await screen.findByRole("list", { name: "画师" })).getByText("小林")).toBeTruthy();

    fireEvent.click(place("新作"));
    fireEvent.click(within(band).getByRole("button", { name: "已关注，自动收" }));
    await within(band).findByRole("button", { name: "关注" });
    expect(fake.calls("subscription_set_follow")[1].args).toEqual({ userId: "77", on: false });
    expect(fake.calls("subscription_remove")[0].args).toEqual({ id: "new-1" });
  });

  it("取消关注时退订写完之前按钮一直锁着，不会关注了却没订阅", async () => {
    let finish: () => void = () => {};
    renderHome();
    const band = await inspectWork("作品1，小林");
    fireEvent.click(within(band).getByRole("button", { name: "关注" }));
    const followed = await within(band).findByRole("button", { name: "已关注，自动收" });
    await waitFor(() => expect(followed).toHaveProperty("disabled", false));
    fake.on(
      "subscription_remove",
      () =>
        new Promise<unknown>((resolve) => {
          finish = () => {
            setList(list.filter((s) => s.id !== "new-1"));
            resolve(null);
          };
        }),
    );
    fireEvent.click(followed);
    await waitFor(() => expect(fake.calls("subscription_remove")).toHaveLength(1));
    expect(within(band).getByRole("button", { name: /关注/ })).toHaveProperty("disabled", true);
    finish();
    await waitFor(() => expect(within(band).getByRole("button", { name: "关注" })).toHaveProperty("disabled", false));
  });

  it("订阅名单还没读到时关注按钮不能点", async () => {
    fake.on("subscriptions", () => new Promise(() => {}));
    renderHome();
    const band = await inspectWork("作品1，小林");
    expect(within(band).getByRole("button", { name: "关注" })).toHaveProperty("disabled", true);
  });

  it("资料库还没读到时关注按钮不能点（否则会当成没有资料库而只关注不订阅）", async () => {
    fake.on("workspace_directories", () => new Promise(() => {}));
    renderHome();
    const band = await inspectWork("作品1，小林");
    await waitFor(() => expect(fake.calls("subscriptions")).toHaveLength(1));
    expect(within(band).getByRole("button", { name: "关注" })).toHaveProperty("disabled", true);
  });

  it("pixiv 上没关注成时不订阅", async () => {
    fake.on("subscription_set_follow", () => {
      throw { code: "subscriptionSource", reason: { code: "network" } };
    });
    renderHome();
    const band = await inspectWork("作品1，小林");
    fireEvent.click(within(band).getByRole("button", { name: "关注" }));
    await within(band).findByRole("button", { name: "关注" });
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
    const toggle = await screen.findByRole("switch", { name: "自动收日榜" });
    await waitFor(() => expect(toggle.hasAttribute("data-disabled")).toBe(false));
    fireEvent.click(toggle);
    expect(await screen.findByText("还没有可以收进的图库")).toBeTruthy();
    expect(fake.calls("subscription_add")).toHaveLength(0);
    const action = document.querySelector<HTMLElement>('.k-toast[data-tone="error"] .k-toast-action');
    expect(action?.textContent).toBe("新建图库…");
    fireEvent.click(action!);
    const dialog = await screen.findByRole("dialog", { name: "新建图库" });
    fireEvent.click(within(dialog).getByRole("button", { name: "取消" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "新建图库" })).toBeNull());
  });

  it("榜单页顶上“自动收日榜”订阅全年龄日榜前 50；打开后旁边写着收进哪个库，点开能换", async () => {
    renderHome();
    fireEvent.click(place("榜单"));
    const toggle = await screen.findByRole("switch", { name: "自动收日榜" });
    await waitFor(() => expect(toggle.hasAttribute("data-disabled")).toBe(false));
    fireEvent.click(toggle);
    await waitFor(() => expect(toggle.getAttribute("aria-checked")).toBe("true"));
    const [added] = fake.calls("subscription_add")[0].args.subscriptions as NewSubscription[];
    expect(added.target).toEqual({ kind: "pixivRanking", period: "day", top: 50, explicit: false });
    // 还没有订阅榜单：收进这个入口上次亲手选的库。
    expect(added.libraryId).toBe("P");

    fireEvent.click(await screen.findByRole("button", { name: "改收进的库，现在收进「pixiv」" }));
    fireEvent.click(await screen.findByRole("menuitemradio", { name: "参考库" }));
    await waitFor(() => expect(fake.calls("subscription_set_library")).toHaveLength(1));
    expect(fake.calls("subscription_set_library")[0].args).toEqual({ ids: ["new-1"], libraryId: "L" });
    await screen.findByRole("button", { name: "改收进的库，现在收进「参考库」" });
    // 已收的图不搬：提示里说清楚；能撤销。
    await screen.findByText("日榜 前 50 以后收进「参考库」，已收的图留在「pixiv」");
    fireEvent.click(await screen.findByRole("button", { name: "撤销" }));
    await waitFor(() => expect(fake.calls("subscription_set_library")).toHaveLength(2));
    expect(fake.calls("subscription_set_library")[1].args).toEqual({ ids: ["new-1"], libraryId: "P" });
    await screen.findByRole("button", { name: "改收进的库，现在收进「pixiv」" });
  });

  it("我的收藏页一个开关：公开和非公开收藏一起同步，只收之后新收藏的", async () => {
    renderHome();
    fireEvent.click(place("我的收藏"));
    const toggle = await screen.findByRole("switch", { name: "同步收藏到图库" });
    await waitFor(() => expect(toggle.hasAttribute("data-disabled")).toBe(false));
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
    const toggle = await screen.findByRole("switch", { name: "自动收日榜" });
    await waitFor(() => expect(toggle.hasAttribute("data-disabled")).toBe(false));
    fireEvent.click(toggle);
    await waitFor(() => expect(toggle.getAttribute("aria-checked")).toBe("true"));
    fireEvent.click(toggle);
    await waitFor(() => expect(toggle.getAttribute("aria-checked")).toBe("false"));
    const undo = await screen.findByRole("button", { name: "撤销" });
    fireEvent.click(toggle);
    await waitFor(() => expect(toggle.getAttribute("aria-checked")).toBe("true"));
    fireEvent.click(undo);
    await waitFor(() => expect(toggle.hasAttribute("data-disabled")).toBe(false));
    expect(fake.calls("subscription_add")).toHaveLength(2);
  });
});
