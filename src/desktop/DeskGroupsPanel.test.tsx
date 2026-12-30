import { act, cleanup, fireEvent, render, renderHook, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { DeskLists } from "../bindings/DeskLists";
import { pushStateChanged } from "../test/stateChanged";
import {
  bad,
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
  MISSING,
  mount,
  NOV_18,
  openSwitcher,
  pane,
  plates,
  press,
  pressed,
  SEALED,
  settle,
  setupPanel,
  show,
  topics,
  view,
} from "./DeskGroupsPanel.fixtures";

// 参考组侧栏：点页标题换组的名单与封面、按天分开（#592、#588、#595），以及读取与订阅（#716）。
vi.mock("../ipc", async () => ({
  ...(await import("./DeskGroupsPanel.fixtures")).ipcModule,
  safeMode: (await import("../ipc/tagsAndSearch")).safeMode,
  onSafeModeSetting: (await import("../ipc/tagsAndSearch")).onSafeModeSetting,
}));
setupPanel();

const hands = group("g2", "手部");
const row = (box: HTMLElement, id: string) => box.querySelector<HTMLElement>(`.desk-group[data-id="${id}"]`)!;

describe("参考组侧栏：换组", () => {
  it("收藏、最近、更早三段；更早折着，点开才列出；未命名的带日期，每行写张数", async () => {
    const old = group("g3", "旧的衣褶", { memberCount: 7 });
    await show(lists({ favorites: [hair], recent: [group("g2", "")], older: [old] }));
    const box = await openSwitcher();
    expect(within(box).getByRole("button", { name: "头发" }).getAttribute("aria-current")).toBe("true");
    const unnamed = within(box).getByRole("button", { name: "未命名 11月18日 10:00" });
    expect(unnamed.getAttribute("aria-current")).toBeNull();
    expect(unnamed.querySelector(".desk-group-text")!.textContent).toBe("未命名11月18日");
    expect(
      within(box)
        .getAllByRole("list")
        .map((l) => l.getAttribute("aria-label")),
    ).toEqual(["收藏", "最近"]);
    const older = within(box).getByRole("button", { name: /^更早\s*1$/ });
    expect(older.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(older);
    await flush();
    const shown = within(box).getByRole("list", { name: "更早" });
    expect(row(shown, "g3").querySelector(".sidebar-count")!.textContent).toBe("7");
    expect(within(box).getByRole("button", { name: "导入参考组包" })).toBeTruthy();
  });

  it("点一组就换过去、名单收起；点桌面上那组只收起", async () => {
    await show(lists({ recent: [hair, hands] }));
    await press(within(await openSwitcher()).getByRole("button", { name: "手部" }));
    expect(ipc.switchTo).toHaveBeenCalledExactlyOnceWith("g2");
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "参考组" })).toBeNull());
    await changed(lists({ onDesk: "g2", recent: [hair, hands] }));
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("手部");
    await press(within(await openSwitcher("手部")).getByRole("button", { name: "手部" }));
    expect(ipc.switchTo).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "参考组" })).toBeNull());
  });

  it("Esc 只收起名单，外层收不到", async () => {
    const outer = vi.fn();
    document.addEventListener("keydown", outer);
    await show(lists({ recent: [hair, hands] }));
    const box = await openSwitcher();
    fireEvent.keyDown(within(box).getByRole("button", { name: "手部" }), { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "参考组" })).toBeNull());
    expect(outer).not.toHaveBeenCalled();
    document.removeEventListener("keydown", outer);
  });

  it("封面只在名单打开时读；取第一张看得见的，都看不见时是小圆锁或警示图标，一张都没有时留白", async () => {
    const sealed = group("g3", "封印");
    const missing = group("g4", "缺图");
    const none = group("g5", "空组", { memberCount: 0 });
    desk.others = {
      g2: [member("a1"), closed("a2", { imageId: "cover" })],
      g3: [member("b1")],
      g4: [member("c1")],
    };
    desk.states = { a1: SEALED, b1: SEALED, c1: MISSING };
    await show(lists({ recent: [none, hair, bad, hands, sealed, missing] }));
    expect(ipc.group.mock.calls.map(([id]) => id)).toEqual(["g1"]);
    const box = await openSwitcher();
    expect(new Set(ipc.group.mock.calls.map(([id]) => id))).toEqual(new Set(["g1", "g2", "g3", "g4"]));
    expect(row(box, "g2").querySelector("img")!.src).toBe("thumb://lib-a/cover/128");
    expect(row(box, "g3").querySelector(".desk-cover .k-seal-lock")).not.toBeNull();
    expect(row(box, "g4").querySelector(".desk-cover .k-warn-icon")).not.toBeNull();
    for (const id of ["bad", "g3", "g4", "g5"]) expect(row(box, id).querySelector("img")).toBeNull();
  });

  it("名单开着时打开安全模式：重读，封印的封面不再出图", async () => {
    desk.others = { g2: [member("a1")] };
    await show(lists({ recent: [hair, hands] }));
    const box = await openSwitcher();
    expect(row(box, "g2").querySelector("img")).not.toBeNull();
    desk.states = { a1: SEALED, m1: SEALED };
    await act(async () => {
      await pushStateChanged(["safe-mode"]);
    });
    await flush();
    expect(row(box, "g2").querySelector("img")).toBeNull();
    expect(row(box, "g2").querySelector(".k-seal-lock")).not.toBeNull();
    expect(pane().querySelector('[data-member="m1"] img')).toBeNull();
  });

  it("快速关闭再开启，开关和旧确认都是开，也要等这一轮确认", async () => {
    const { useDeskViewGeneration } = await import("./desktopMirrors");
    const { acceptSafeMode } = await import("../state/settings");
    const { result, rerender } = renderHook(({ lens, toggles }) => useDeskViewGeneration(lens, toggles), {
      initialProps: { lens: true as boolean | null, toggles: 0 },
    });
    expect(result.current).toBeNull();
    await flush();
    expect(result.current).toBe(0);
    rerender({ lens: null, toggles: 1 });
    expect(result.current).toBeNull();
    rerender({ lens: true, toggles: 2 });
    expect(result.current).toBeNull();
    act(() => acceptSafeMode(true, true));
    expect(result.current).toBe(1);
  });

  it("收紧视角的同一帧清空两处，确认前不读图，同值新代次也不能复用旧结果", async () => {
    const { ReferenceGroups } = await import("./DeskGroupsPanel");
    const { DeskViewGeneration } = await import("./desktopMirrors");
    const { SaveDestinationProvider } = await import("../library/SaveDestination");
    const panel = (generation: number | null) => (
      <DeskViewGeneration value={generation}>
        <SaveDestinationProvider safe>
          <ReferenceGroups collapse={null} />
        </SaveDestinationProvider>
      </DeskViewGeneration>
    );
    ipc.lists.mockResolvedValue(lists({ recent: [hair, hands] }));
    ipc.group.mockImplementation((id) => Promise.resolve(view(id)));
    const { rerender } = render(panel(0));
    await flush();
    const box = await openSwitcher();
    const count = () =>
      pane().querySelectorAll("[data-member] img").length + box.querySelectorAll(".desk-cover img").length;
    expect(count()).toBe(4);
    expect(ipc.group).toHaveBeenCalledTimes(2);
    rerender(panel(null));
    expect(count()).toBe(0);
    await act(() => pushStateChanged(["reference-groups"]));
    expect(ipc.group).toHaveBeenCalledTimes(2);
    const late = Promise.withResolvers<void>();
    ipc.group.mockImplementation((id) => late.promise.then(() => view(id)));
    rerender(panel(1));
    expect(ipc.group).toHaveBeenCalledTimes(4);
    expect(count()).toBe(0);
    ipc.group.mockRejectedValue({ code: "groupIo" });
    rerender(panel(2));
    await flush();
    expect(ipc.group).toHaveBeenCalledTimes(6);
    await act(async () => late.resolve());
    expect(count()).toBe(0);
    ipc.group.mockImplementation((id) => Promise.resolve(view(id)));
    rerender(panel(3));
    await flush();
    expect(count()).toBe(4);
    ipc.group.mockRejectedValue({ code: "groupIo" });
    rerender(panel(4));
    expect(count()).toBe(0);
    await flush();
    expect(count()).toBe(0);
  });

  it("安全模式主题到达就撤下成员和封面，重读失败、旧请求晚到都不复现", async () => {
    desk.others = { g2: [member("a1")] };
    await show(lists({ recent: [hair, hands] }));
    const box = await openSwitcher();
    const pictures = () => [
      pane().querySelector('[data-member="m1"] img'),
      row(box, "g1").querySelector("img"),
      row(box, "g2").querySelector("img"),
    ];
    expect(pictures().every(Boolean)).toBe(true);
    const old = Promise.withResolvers<void>();
    ipc.group.mockImplementation((id) => old.promise.then(() => view(id)));
    await act(() => pushStateChanged(["reference-groups"]));
    const pending = Promise.withResolvers<ReturnType<typeof view>>();
    ipc.group.mockReturnValue(pending.promise);
    await act(() => pushStateChanged(["safe-mode"]));
    expect(pictures()).toEqual([null, null, null]);
    await act(async () => {
      pending.reject({ code: "groupIo" });
      old.resolve();
    });
    expect(pictures()).toEqual([null, null, null]);
    ipc.group.mockImplementation((id) => Promise.resolve(view(id)));
    await act(() => pushStateChanged(["library-safe-mode"]));
    expect(pictures().every(Boolean)).toBe(true);
  });

  it("封面读不出来：几张一起失败、重读后还是失败都只提示一次；刚删掉的组不提示", async () => {
    await show(lists({ recent: [hair, hands, group("g3", "衣褶"), group("g4", "删掉的")] }));
    ipc.group.mockImplementation((id) =>
      id === "g1"
        ? Promise.resolve(view(id))
        : Promise.reject(id === "g4" ? { code: "unknownGroup" } : { code: "groupIo", detail: `磁盘忙 ${id}` }),
    );
    const dismiss = () => screen.queryAllByRole("button", { name: "知道了", hidden: true });
    const box = await openSwitcher();
    expect(dismiss()).toHaveLength(1);
    expect(screen.getAllByText("无法读写参考组").length).toBeGreaterThan(0);
    expect(row(box, "g2").querySelector(".desk-cover.is-blank")).not.toBeNull();
    await act(async () => {
      await pushStateChanged(["reference-groups"]);
    });
    await flush();
    expect(dismiss()).toHaveLength(1);
  });
});

describe("参考组侧栏：按天分开", () => {
  const twoDays = () => {
    desk.members = [member("m1", { addedAt: NOV_18 }), member("m2", { addedAt: NOV_18 + DAY })];
  };
  const openDays = () => pressed("按天分开：11月18日 – 19日");

  it("每天一段，早的在前；较晚的才有“移到新参考组”；焦点到“返回”，Esc 或返回回到正文，焦点回到日期", async () => {
    twoDays();
    await show();
    await openDays();
    await settle();
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("按天分开");
    expect(screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent)).toEqual(["11月18日1", "昨天1"]);
    const split = screen.getAllByRole("button", { name: "移到新参考组" });
    expect(split).toHaveLength(1);
    expect(screen.getByRole("region", { name: "昨天" }).contains(split[0]!)).toBe(true);
    expect(focused()).toBe("返回");

    const outer = vi.fn();
    document.addEventListener("keydown", outer);
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    document.removeEventListener("keydown", outer);
    await settle();
    expect(outer).not.toHaveBeenCalled();
    expect(focused()).toBe("按天分开：11月18日 – 19日");
    await openDays();
    await pressed("返回");
    expect(plates("pinned")).toHaveLength(2);
  });

  it("`⋯` 里也能进；只有一天时没有这一项", async () => {
    await show();
    await pressed("头发 的更多操作");
    await screen.findByRole("menuitem", { name: "复制" });
    expect(screen.queryByRole("menuitem", { name: "按天分开" })).toBeNull();
    cleanup();
    twoDays();
    await show();
    await pressed("头发 的更多操作");
    await press(await screen.findByRole("menuitem", { name: "按天分开" }));
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("按天分开");
    await waitFor(async () => {
      await settle();
      expect(focused()).toBe("返回");
    });
  });

  it("移走较晚的一段：提示里能撤销；换到新的那组后回到正文，焦点在页标题", async () => {
    twoDays();
    await show();
    await openDays();
    await pressed("移到新参考组");
    expect(ipc.split).toHaveBeenCalledWith("2026-11-19");
    expect(await screen.findByText("已移到新参考组")).toBeTruthy();
    desk.others = { g9: [member("m2", { addedAt: NOV_18 + DAY })] };
    await changed(lists({ onDesk: "g9", recent: [group("g9", ""), hair] }));
    await settle();
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("未命名");
    expect(focused()).toBe("未命名");
    await press(screen.getByRole("button", { name: "撤销" }));
    expect(ipc.undoSplit).toHaveBeenCalled();
    expect(ipc.undoPrune).not.toHaveBeenCalled();
  });

  it("接连移走两次：只留最近那次的“撤销”，撤销写不进时错误提示上能再撤销", async () => {
    twoDays();
    await show();
    await openDays();
    await pressed("移到新参考组");
    await pressed("移到新参考组");
    await waitFor(() => expect(screen.getAllByRole("button", { name: "撤销" })).toHaveLength(1));
    ipc.undoSplit.mockRejectedValueOnce({ code: "io", message: "写不进" });
    await press(screen.getByRole("button", { name: "撤销" }));
    const retry = (await screen.findAllByRole("button", { name: "撤销", hidden: true })).find(
      (b) => b.getAttribute("data-type") === "error",
    )!;
    await press(retry);
    expect(ipc.undoSplit).toHaveBeenCalledTimes(2);
  });

  it("移走后没能摆上桌面：错误提示说成员已移过去，上面照样能撤销；只剩一天时自己回到正文", async () => {
    twoDays();
    ipc.split.mockResolvedValueOnce({ to: "g9", switchError: { code: "io", message: "换不过去" } });
    await show();
    await openDays();
    await pressed("移到新参考组");
    expect(await screen.findByText("已移到新参考组，但没能摆上桌面")).toBeTruthy();
    expect(screen.queryByText("已移到新参考组")).toBeNull();
    desk.members = [member("m1", { addedAt: NOV_18 })];
    await changed();
    await settle();
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("头发");
    expect(document.activeElement?.className).toContain("desk-title");
    const undo = (await screen.findAllByRole("button", { name: "撤销", hidden: true })).find(
      (b) => b.getAttribute("data-type") === "error",
    )!;
    await press(undo);
    expect(ipc.undoSplit).toHaveBeenCalled();
  });
});

describe("参考组侧栏：读取与订阅", () => {
  it("名单第一次就读不出来：写出原因，“重试”再读", async () => {
    ipc.lists.mockRejectedValueOnce({ code: "io", message: "读不出" });
    ipc.lists.mockResolvedValueOnce(lists());
    ipc.group.mockImplementation((id) => Promise.resolve(view(id)));
    await mount();
    // 原因与“重试”和名单一样在面板的滚动区里，面板只做外框。
    expect(pane().querySelector(":scope > .k-scroll > [data-k-scroll-viewport] .k-error-text")).not.toBeNull();
    await pressed("重试");
    expect(ipc.lists).toHaveBeenCalledTimes(2);
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("头发");
  });

  it("全部卸载后重置快照并退订，再挂载时重新订阅；各主题镜像只有一份订阅（#716）", async () => {
    await show();
    expect(ipc.lists).toHaveBeenCalledTimes(1);
    // 工作区目录、保存记忆、桌面名单与成员视图各一份。
    expect(topics.now.active()).toBe(4);
    cleanup();
    expect(topics.now.active()).toBe(0);

    let resolveLists: (value: DeskLists) => void = () => {};
    ipc.lists.mockImplementation(
      () =>
        new Promise<DeskLists>((resolve) => {
          resolveLists = resolve;
        }),
    );
    await mount();
    expect(pane().getAttribute("aria-busy")).toBe("true");
    expect(screen.queryByText("头发")).toBeNull();
    // 名单还没读回来时成员镜像还没挂上；另两份是保存入口的工作区目录与记忆。
    expect(topics.now.active()).toBe(3);
    await act(async () => {
      resolveLists(lists());
    });
    await flush();
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("头发");
    expect(topics.now.active()).toBe(4);
  });
});

it("indexes the first cover slot once even for repeated ids", async () => {
  const { coverPositions } = await import("./DeskGroupList");
  const ids = Array.from({ length: 5000 }, (_, i) => String(i));
  const positions = coverPositions([...ids, "1"]);
  expect(ids.every((id, i) => positions.get(id) === i)).toBe(true);
  expect(positions.has("missing")).toBe(false);
});

it("离窗放掉封面，行仍可聚焦，焦点与桌面组保活", async () => {
  const { intersect } = await import("../test/platform");
  await show(lists({ recent: [hair], older: [hands] }));
  const box = await openSwitcher();
  await press(within(box).getByRole("button", { name: /^更早/ }));
  const old = row(box, "g2");
  await waitFor(() => expect(old.querySelector("img")).toBeTruthy());
  act(() => {
    intersect(old, false);
    intersect(row(box, "g1"), false);
  });
  expect(old.querySelector("img")).toBeNull();
  expect(row(box, "g1").querySelector("img")).toBeTruthy();
  act(() => old.querySelector("button")!.focus());
  await waitFor(() => expect(old.querySelector("img")).toBeTruthy());
});

it("展开更早保留全部行，只为预扫窗口与桌面组读取封面", async () => {
  const older = Array.from({ length: 80 }, (_, i) => group("old-" + i, "历史" + i));
  const observe = IntersectionObserver.prototype.observe;
  const spy = vi.spyOn(IntersectionObserver.prototype, "observe").mockImplementation(function (
    this: IntersectionObserver,
    target,
  ) {
    const id = target.getAttribute("data-id");
    if (id?.startsWith("old-") && Number(id.slice(4)) >= 8) return;
    observe.call(this, target);
  });
  try {
    await show(lists({ older }));
    const box = await openSwitcher();
    await press(within(box).getByRole("button", { name: /^更早/ }));
    expect(box.querySelectorAll(".desk-group")).toHaveLength(81);
    expect(new Set(ipc.group.mock.calls.map(([id]) => id)).size).toBe(9);
    act(() => row(box, "old-79").querySelector("button")!.focus());
    await waitFor(() => expect(row(box, "old-79").querySelector("img")).toBeTruthy());
    expect(new Set(ipc.group.mock.calls.map(([id]) => id)).size).toBe(10);
  } finally {
    spy.mockRestore();
  }
});
