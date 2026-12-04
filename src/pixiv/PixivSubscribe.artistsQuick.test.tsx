import { describe, expect, it } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { fake, renderHome } from "./PixivSubscribe.fixtures";

// 单画师页的就地订阅走统一画师目录写入口；没有可用图库时也要留下恢复入口。
describe("单画师页的就地订阅", () => {
  it("没有可收进的图库时，轻提示保留新建图库入口", async () => {
    fake.on("workspace_directories", {
      status: { revision: "test", libraries: [] },
      registrationOrder: [],
      providers: [],
    });
    fake.on("subscription_find_artist", () => ({ userId: "88", name: "白塔" }));
    renderHome();
    fireEvent.click(within(screen.getByRole("toolbar", { name: "订阅去处" })).getByRole("button", { name: /^搜索/ }));
    fireEvent.click(within(screen.getByRole("group", { name: "找什么" })).getByRole("button", { name: "画师" }));
    const box = screen.getByRole("searchbox", { name: "搜索" });
    fireEvent.change(box, { target: { value: "88" } });
    fireEvent.keyDown(box, { key: "Enter" });

    const heading = await screen.findByRole("heading", { name: "白塔" });
    const hero = heading.closest("section") as HTMLElement;
    const subscribe = within(hero).getByRole("button", { name: "订阅" }) as HTMLButtonElement;
    await waitFor(() => expect(subscribe.disabled).toBe(false));
    fireEvent.click(subscribe);

    expect(await screen.findByText("还没有可以收进的图库")).toBeTruthy();
    expect(fake.calls("artist_subscriptions_set")).toHaveLength(0);
    fireEvent.click(screen.getByRole("button", { name: "新建图库…" }));
    expect(await screen.findByRole("dialog", { name: "新建图库" })).toBeTruthy();
  });
});
