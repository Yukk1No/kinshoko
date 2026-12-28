import { describe, expect, it } from "vitest";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { fake, homeElement, place, pushStatus, renderHome } from "./PixivSubscribe.fixtures";

// 收图概况只在登录失效、又没有目录快照时补数量与时间；目录读得到时不读。
// 旧库图与概况听同一个收图信号，用它的读取次数确认信号已经到了。

describe("画师目录读得到时不读收图概况", () => {
  it("打开画师页与一轮检查结束都不读", async () => {
    renderHome();
    fireEvent.click(place("画师"));
    await screen.findByRole("listbox", { name: "画师" });
    await waitFor(() => expect(fake.calls("subscription_old_images").length).toBeGreaterThan(0));

    for (const [checking, newCount] of [
      [true, 0],
      [false, 3],
    ] as const) {
      const before = fake.calls("subscription_old_images").length;
      await pushStatus(checking, newCount);
      await waitFor(() => expect(fake.calls("subscription_old_images").length).toBeGreaterThan(before));
    }
    expect(fake.calls("subscription_previews")).toHaveLength(0);
  });

  it("切换安全模式也不读", async () => {
    const view = renderHome();
    fireEvent.click(place("画师"));
    await screen.findByRole("listbox", { name: "画师" });

    view.rerender(homeElement(true));
    await waitFor(() =>
      expect(fake.calls("artist_directory_read").some((call) => call.args.safeMode === true)).toBe(true),
    );
    await screen.findByRole("listbox", { name: "画师" });
    expect(fake.calls("subscription_previews")).toHaveLength(0);
  });
});
