import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { db, prepare, setup } from "./PixivCollect.fixtures";
import { PixivHome } from "./PixivHome";

// 标题行放不下五个去处时（最小窗口开着详情面板、200% 界面缩放）：收成下拉按钮，窗口按钮不让（#736 复核遗留）。

/** 标题行排出来要多宽：五个分段时 `full`，收成写着去处的按钮时 `labelled`，只剩箭头时 `bare`。 */
function barNeeds(widths: { full: number; labelled: number; bare: number }) {
  Object.defineProperty(HTMLElement.prototype, "scrollWidth", {
    configurable: true,
    get(this: HTMLElement) {
      if (!this.classList.contains("pw-tabs")) return 0;
      if (this.querySelector(".pw-places")) return widths.full;
      return this.querySelector(".pw-places-menu .k-label") ? widths.labelled : widths.bare;
    },
  });
}

beforeEach(() => {
  prepare();
  setup({ libraryId: "L", folderId: null });
});
afterEach(() => {
  cleanup();
  delete (HTMLElement.prototype as { scrollWidth?: number }).scrollWidth;
});

describe("标题行放不下五个去处", () => {
  it("放得下时是五个分段", async () => {
    barNeeds({ full: 900, labelled: 600, bare: 500 });
    render(<PixivHome safe={false} />);
    expect(await screen.findByRole("group", { name: "订阅去处" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^订阅去处：/ })).toBeNull();
  });

  it("放不下时收成写着眼下去处的下拉按钮，点开换去处；窗口按钮还在", async () => {
    barNeeds({ full: 1200, labelled: 900, bare: 800 });
    render(<PixivHome safe={false} />);
    const menu = await screen.findByRole("button", { name: "订阅去处：新作" });
    expect(menu.textContent).toContain("新作");
    expect(screen.queryByRole("group", { name: "订阅去处" })).toBeNull();
    expect(screen.getByRole("button", { name: "最小化" })).toBeTruthy();
    fireEvent.click(menu);
    // 菜单的名字跟着按钮（aria-labelledby）。
    const list = await screen.findByRole("menu", { name: "订阅去处：新作" });
    fireEvent.click(within(list).getByRole("menuitemradio", { name: "榜单" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "订阅去处：榜单" })).toBeTruthy());
    await waitFor(() => expect(db.fake.calls("subscription_browse").length).toBeGreaterThan(1));
  });

  it("写着去处的按钮也放不下时只留箭头，名字在无障碍名称里", async () => {
    barNeeds({ full: 1400, labelled: 1200, bare: 900 });
    render(<PixivHome safe={false} />);
    const menu = await screen.findByRole("button", { name: "订阅去处：新作" });
    expect(menu.textContent).toBe("");
  });
});
