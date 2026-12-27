import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import {
  bad,
  capture,
  changed,
  closed,
  DAY,
  desk,
  flush,
  focused,
  group,
  hair,
  ipc,
  lists,
  member,
  memberGroup,
  MISSING,
  SEALED,
  mount,
  NOV_18,
  pane,
  plates,
  press,
  pressed,
  settle,
  setupPanel,
  show,
  view,
} from "./DeskGroupsPanel.fixtures";
import { tipText } from "../test/tip";

// 参考组侧栏，一页一组：标题、日期、桌面上与不在桌面上两块、全部钉上、移出不在桌面上的（#592）。
vi.mock("../ipc", async () => (await import("./DeskGroupsPanel.fixtures")).ipcModule);
setupPanel();

const repinAll = () => within(pane()).queryByRole("button", { name: "全部钉上" });
/** 页标题旁 `⋯` 里的一项。 */
async function menu(item: string) {
  await press(within(pane()).getByRole("button", { name: "头发 的更多操作" }));
  await press(await screen.findByRole("menuitem", { name: item }));
}

describe("参考组页：标题与日期", () => {
  it("标题是桌面上那组的名称；没有名称时写“未命名”，旁边的日期分得清是哪一组", async () => {
    await show();
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("头发");
    await changed(lists({ onDesk: "g2", recent: [hair, group("g2", "")] }));
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("未命名");
    expect(pane().querySelector(".desk-line")!.textContent).toBe("11月18日");
    expect(screen.getByRole("button", { name: "未命名 11月18日 10:00 的更多操作" })).toBeTruthy();
  });

  it("只有一天：只写日期，不能点；跨几天：写起止，点它按天分开", async () => {
    await show();
    expect(screen.queryByRole("button", { name: /按天分开/ })).toBeNull();
    desk.members = [member("m1", { addedAt: NOV_18 + DAY }), member("m2", { addedAt: NOV_18 })];
    await changed();
    expect(screen.getByRole("button", { name: "按天分开：11月18日 – 19日" }).textContent).toBe("11月18日 – 19日");
  });

  it("读不懂的参考组在桌面上：写明原因，没有图与批量按钮", async () => {
    const broken = group("g1", "头发", { problem: { code: "groupInvalid", cause: { code: "notAGroup" } } });
    await show(lists({ recent: [broken] }));
    expect(within(memberGroup()).getByText("参考组文件已损坏：不是 Kinshoko 参考组")).toBeTruthy();
    expect(ipc.group).not.toHaveBeenCalled();
  });
});

describe("参考组页：桌面上与不在桌面上", () => {
  it("两块各写张数；没有圆点、折叠与说明；读屏按位置分清同一图库的几张", async () => {
    desk.members = [member("m1"), member("m2"), closed("m3")];
    await show();
    expect(
      within(memberGroup())
        .getAllByRole("heading")
        .map((h) => h.textContent),
    ).toEqual(["桌面上2", "不在桌面上1"]);
    expect(plates("pinned")).toEqual(["提到最前 第 1 张（主库）", "提到最前 第 2 张（主库）"]);
    expect(plates("closed")).toEqual(["钉住 第 3 张（主库）"]);
    expect(within(memberGroup()).getByRole("button", { name: "移出 第 3 张（主库）" })).toBeTruthy();
    expect(memberGroup().querySelector("[aria-expanded]:not([aria-haspopup])")).toBeNull();
    expect(memberGroup().querySelector("p")).toBeNull();
  });

  it("还有图在桌面上时，刚关的在前；整组都不在时照参考组里的先后", async () => {
    desk.members = [member("m1"), closed("m2", { closedAt: 1 }), closed("m3", { closedAt: 2 })];
    await show();
    expect(plates("closed")).toEqual(["钉住 第 3 张（主库）", "钉住 第 2 张（主库）"]);
    desk.members = [closed("m1", { closedAt: 3 }), closed("m2", { closedAt: 1 }), closed("m3", { closedAt: 2 })];
    await changed();
    expect(plates("closed")).toEqual(["钉住 第 1 张（主库）", "钉住 第 2 张（主库）", "钉住 第 3 张（主库）"]);
  });

  it("正文在滚动区里；空组一行空状态，没有批量按钮", async () => {
    desk.members = [];
    await show();
    expect(memberGroup().hasAttribute("data-k-scroll-viewport")).toBe(true);
    expect(within(memberGroup()).getByText("还没有参考图。")).toBeTruthy();
    expect(repinAll()).toBeNull();
  });

  it("成员读不出来：正文里写原因，“重试”再读", async () => {
    ipc.lists.mockResolvedValue(lists());
    ipc.group.mockRejectedValueOnce({ code: "io", message: "读不出" });
    ipc.group.mockImplementation((id) => Promise.resolve(view(id)));
    await mount();
    await press(within(memberGroup()).getByRole("button", { name: "重试" }));
    expect(plates("pinned")).toHaveLength(1);
  });

  it("参考组变化时重读桌面上那组的成员，钉回后“不在桌面上”立即消失（#778）", async () => {
    await show();
    expect(plates("closed")).toHaveLength(1);
    const reads = ipc.group.mock.calls.length;
    desk.members = [member("m1"), member("m2")];
    await changed();
    expect(ipc.group.mock.calls.length).toBe(reads + 1);
    expect(plates("closed")).toEqual([]);
    expect(within(memberGroup()).queryByText("不在桌面上")).toBeNull();
  });
});

describe("参考组页：全部钉上", () => {
  it("只有图标，悬停提示和读屏名称写“全部钉上”；整组都不在桌面上时是实底，其余时候是纸面", async () => {
    await show();
    const button = repinAll()!;
    expect(button.textContent).toBe("");
    expect(button.querySelector("svg")).not.toBeNull();
    expect(button.classList.contains("is-primary")).toBe(false);
    expect(await tipText(button)).toContain("全部钉上");
    desk.members = [closed("m1"), closed("m2")];
    await changed();
    expect(repinAll()!.classList.contains("is-primary")).toBe(true);
    desk.members = [member("m1"), member("m2")];
    await changed();
    expect(repinAll()).toBeNull();
  });

  it("带着桌面上那组；有钉不出来的给一条汇总提示；焦点落到钉上的第一张", async () => {
    desk.members = [closed("m1"), closed("m2")];
    ipc.repinAll.mockResolvedValueOnce({ opened: 1, failed: 1 });
    await show();
    await press(repinAll()!);
    expect(ipc.repinAll).toHaveBeenCalledExactlyOnceWith("g1");
    expect(await screen.findByText("有 1 张无法钉住")).toBeTruthy();
    desk.members = [member("m1"), member("m2")];
    await changed();
    await settle();
    expect(focused()).toBe("提到最前 第 1 张（主库）");
  });
});

describe("参考组页：排布", () => {
  it("桌面上 2 到 4 张才有“排布”", async () => {
    await show();
    expect(screen.queryByRole("button", { name: "排布钉图" })).toBeNull();
    desk.members = ["m1", "m2", "m3", "m4"].map((id) => member(id));
    await changed();
    expect(screen.getByRole("button", { name: "排布钉图" }).textContent).toBe("排布");
    desk.members = [...desk.members, member("m5")];
    await changed();
    expect(screen.queryByRole("button", { name: "排布钉图" })).toBeNull();
  });

  it("只在打开排布时预览，沿用本次预览，连点不重复摆，重读之后可以还原", async () => {
    desk.members = [member("m1"), member("m2"), closed("m3")];
    const column = (x: number) => [0, 100].map((y) => ({ x, y, width: 100, height: 80 }));
    const original = column(350);
    const preview = {
      token: "old",
      width: 800,
      height: 600,
      left: column(18),
      right: column(682),
      current: original,
      restore: null,
    };
    ipc.preview.mockResolvedValue(preview);
    let finish!: () => void;
    ipc.place
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finish = () => resolve({ kind: "applied" });
          }),
      )
      .mockResolvedValue({ kind: "applied" });
    await show();
    expect(ipc.preview).not.toHaveBeenCalled();
    fireEvent.click(within(memberGroup()).getByRole("button", { name: "排布钉图" }));
    const right = await screen.findByRole("button", { name: "靠右排" });
    expect(screen.getByText("钉图排在屏幕一侧，可能挡住较宽或靠边的画布。")).toBeTruthy();
    expect(ipc.preview).toHaveBeenCalledWith("g1");
    expect(ipc.place).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "还原排布" })).toBeNull();
    fireEvent.click(right);
    fireEvent.click(right);
    expect(ipc.place).toHaveBeenCalledExactlyOnceWith("g1", "old", "right");
    ipc.preview.mockResolvedValue({ ...preview, token: "new", current: preview.right, restore: original });
    await act(async () => finish());
    fireEvent.click(await screen.findByRole("button", { name: "还原排布" }));
    await flush();
    expect(ipc.place).toHaveBeenLastCalledWith("g1", "new", "restore");
  });
});

describe("参考组页：移出不在桌面上的", () => {
  it("不先确认：提示移出几张、含几张截图，能撤销；提示关掉没撤销就放掉撤销记录", async () => {
    desk.members = [closed("m1"), capture("m2", { pinned: false }), member("m3")];
    ipc.prune.mockResolvedValueOnce({ count: 2, token: "t9" });
    await show();
    await menu("移出不在桌面上的");
    expect(ipc.prune).toHaveBeenCalledWith("g1");
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(await screen.findByText("已移出 2 张")).toBeTruthy();
    expect(screen.getByText("含 1 张未收藏的截图")).toBeTruthy();
    await press(screen.getByRole("button", { name: "撤销" }));
    expect(ipc.undoPrune).toHaveBeenCalledWith("t9");
    expect(ipc.forgetPrune).not.toHaveBeenCalled();

    ipc.prune.mockResolvedValueOnce({ count: 2, token: "t10" });
    await menu("移出不在桌面上的");
    await press((await screen.findAllByRole("button", { name: "关闭提示", hidden: true })).at(-1)!);
    await waitFor(() => expect(ipc.forgetPrune).toHaveBeenCalledWith("t10"));
  });

  it("什么都没做（那组已不在桌面上）：不给提示；都在桌面上时这一项不能点", async () => {
    ipc.prune.mockResolvedValueOnce({ count: 0, token: null });
    await show();
    await menu("移出不在桌面上的");
    expect(ipc.prune).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("button", { name: "撤销" })).toBeNull();
    desk.members = [member("m1"), member("m2")];
    await changed();
    await menu("移出不在桌面上的");
    expect(ipc.prune).toHaveBeenCalledTimes(1);
  });
});

describe("参考组页：底边", () => {
  it("“新参考组”清空桌面；桌面空着时标题写“新参考组”、下面写“桌面已空”，正文是名单，底边换成导入，焦点到第一组", async () => {
    await show();
    await pressed("新参考组");
    expect(ipc.newDesk).toHaveBeenCalled();
    // 读不懂的组排在第一行：它点不了，焦点跳过它。
    await changed(lists({ onDesk: null, favorites: [bad] }));
    await settle();
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("新参考组");
    expect(screen.getByText("桌面已空")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "新参考组" })).toBeNull();
    expect(screen.getByRole("button", { name: "导入参考组包" })).toBeTruthy();
    expect(focused()).toBe("头发");
    expect(document.activeElement!.getAttribute("aria-current")).toBeNull();
    // 点一组就摆回桌面，焦点到页标题。
    await press(document.activeElement as HTMLElement);
    expect(ipc.switchTo).toHaveBeenCalledWith("g1");
    await changed();
    await settle();
    expect(document.activeElement?.className).toContain("desk-title");
  });
});

it("缺图时只重读当前组，保留两块和成员位置，恢复后封印不触发重试", async () => {
  desk.members = [member("m1"), closed("m2"), closed("m3")];
  desk.states = { m1: MISSING, m2: MISSING, m3: SEALED };
  await show();
  const tiles = () => [...memberGroup().querySelectorAll<HTMLElement>(".desk-plate")];
  const before = tiles();
  const layout = before.map((tile) => tile.style.cssText);
  ipc.group.mockClear();
  ipc.lists.mockClear();
  desk.states = { m3: SEALED };
  await pressed("重试");
  expect(ipc.group).toHaveBeenCalledExactlyOnceWith("g1");
  expect(ipc.lists).not.toHaveBeenCalled();
  expect(screen.queryByRole("button", { name: "重试" })).toBeNull();
  expect(tiles().map((tile) => tile.style.cssText)).toEqual(layout);
  expect(tiles().every((tile, i) => tile === before[i])).toBe(true);
  expect(memberGroup().querySelectorAll("img")).toHaveLength(2);
  await settle();
  expect(focused()).toBe("提到最前 第 1 张（主库）");
});

it("只有托盘缺图时也能重试，读取失败保留原图格和重试入口", async () => {
  desk.members = [member("m1"), closed("m2")];
  desk.states = { m2: MISSING };
  await show();
  const tile = screen.getByRole("button", { name: "钉住 第 2 张（主库）" });
  ipc.group.mockRejectedValueOnce({ code: "io", message: "读不出" });
  await pressed("重试");
  expect(tile.isConnected).toBe(true);
  expect(tile.getAttribute("aria-description")).toBe("参考图已从图库中删除");
  desk.states = {};
  await pressed("重试");
  expect(tile.getAttribute("aria-description")).toBeNull();
  await settle();
  expect(document.activeElement === tile).toBe(true);
  expect(repinAll()).toBeTruthy();
});

it("等重试时已移到别处，恢复后不抢回焦点", async () => {
  desk.members = [member("m1"), closed("m2")];
  desk.states = { m2: MISSING };
  await show();
  const read = Promise.withResolvers<ReturnType<typeof view>>();
  ipc.group.mockReturnValueOnce(read.promise);
  await pressed("重试");
  const other = screen.getByRole("button", { name: "提到最前 第 1 张（主库）" });
  act(() => other.focus());
  desk.states = {};
  await act(async () => read.resolve(view("g1")));
  await settle();
  expect(screen.queryByRole("button", { name: "重试" })).toBeNull();
  expect(document.activeElement === other).toBe(true);
});
