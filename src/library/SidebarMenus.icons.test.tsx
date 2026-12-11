import { within } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { forest, openOn, section, show } from "./SidebarMenus.fixtures";

it("图库标题：每个菜单项都有图标，包括未连接时的重新连接", async () => {
  const offline = forest();
  offline.providers[1].registration.unavailable = { code: "system", detail: "未连接" };
  offline.providers[1].sidebar = null;
  await show({ kind: "all" }, offline, { onRecheck: vi.fn() });

  const head = within(section("B")).getByRole("button", { name: "风景参考（未连接）" });
  const menu = await openOn(head, "风景参考 的操作");
  const missingIcons = within(menu)
    .getAllByRole("menuitem")
    .filter((item) => !item.querySelector(".k-item-ind svg"))
    .map((item) => item.textContent);
  expect(missingIcons).toEqual([]);
});
