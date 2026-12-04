import { describe, expect, it } from "vitest";
import { fireEvent, screen } from "@testing-library/react";
import { fake, list, place, renderHome } from "./PixivSubscribe.fixtures";

// 统一目录可以先读到，本机订阅名单第一次读不到时，名录不能把订阅事实当成空白；
// 恢复失败状态与“重试”，读到名单后再显示卡片。
describe("统一画师目录的本机名单失败", () => {
  it("第一次读不到本机订阅名单时说明原因，重试后恢复名录", async () => {
    let broken = true;
    fake.on("subscriptions", () => {
      if (broken) throw { code: "subscriptionsUnavailable" };
      return list;
    });
    renderHome();
    fireEvent.click(place("画师"));

    expect(await screen.findByText(/无法打开订阅记录/)).toBeTruthy();
    expect(screen.queryByRole("listbox", { name: "画师" })).toBeNull();

    broken = false;
    fireEvent.click(screen.getByRole("button", { name: "重试" }));
    expect(await screen.findByRole("listbox", { name: "画师" })).toBeTruthy();
    expect(await screen.findByText("山田")).toBeTruthy();
  });
});
