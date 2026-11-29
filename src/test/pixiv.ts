import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { expect } from "vitest";

/**
 * 订阅页：选中墙上的一件作品，按 I 打开详情面板（#733，面板只由画师亲手打开），返回面板。面板已开着时再按会收起，
 * 所以一个用例里只调一次；之后换选择时面板跟着换。
 */
export async function inspectWork(name: string | RegExp): Promise<HTMLElement> {
  fireEvent.click(await screen.findByRole("option", { name }));
  // 结束这一下的双击判定：jsdom 里随后的点按都落在同一点，会被墙当成双击的第二下。
  fireEvent.pointerDown(document.body, { button: 2 });
  if (!screen.queryByRole("complementary", { name: "详情" })) fireEvent.keyDown(document.body, { key: "i" });
  return screen.getByRole("complementary", { name: "详情" });
}

/** 订阅页详情面板里的“⋯”：点开，返回菜单。 */
export async function openPanelMenu(panel: HTMLElement): Promise<HTMLElement> {
  fireEvent.click(within(panel).getByRole("button", { name: "更多操作" }));
  return screen.findByRole("menu", { name: "更多操作" });
}

/** 在详情面板的“⋯”里点一项，等菜单收起。 */
export async function panelAction(panel: HTMLElement, name: string) {
  const menu = await openPanelMenu(panel);
  fireEvent.click(within(menu).getByRole("menuitem", { name }));
  await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
}
