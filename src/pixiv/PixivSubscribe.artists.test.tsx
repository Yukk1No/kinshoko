import { describe, expect, it } from "vitest";
import { ToastProvider } from "../ui/Toast";
import { PixivDensityContext } from "./density";
import { useFeedback } from "./useFeedback";
import { pickOption } from "../test/picker";
import type { Subscription } from "../bindings/Subscription";
import { act, fireEvent, render, renderHook, screen, waitFor, within } from "@testing-library/react";
import {
  fake,
  homeElement,
  list,
  place,
  renderHome,
  setDirectoryFollow,
  setExtraDirectoryArtists,
  setList,
  stored,
} from "./PixivSubscribe.fixtures";
import { chooseOption } from "../test/select";

// 统一画师目录（M3）：卡片与列表都读 `artist_directory_read`，订阅写入都走 `artist_subscriptions_set`。

const followedRow = (userId: string, name: string) => ({
  userId,
  name,
  avatar: null,
  follow: "public" as const,
  followSeenAt: Date.now(),
  subscription: null,
  received: 0,
  lastReceivedAt: null,
  previewWorks: [],
});

async function artistCards() {
  fireEvent.click(place("画师"));
  return screen.findByRole("listbox", { name: "画师" });
}

// 1000 px 的主区先给拖窗留位，图库与新图筛选都在浮层里。
const toggleFilters = () => fireEvent.click(screen.getByRole("button", { name: "筛选" }));

const cardOf = (cards: HTMLElement, name: string) =>
  within(cards).getByText(name).closest("[data-user-id]") as HTMLElement;

/** 卡片上改库在“⋯”里：点开菜单里的“改收进的库”，等图库名单出现。 */
async function openLibraries(card: HTMLElement, name = "山田") {
  fireEvent.click(within(card).getByRole("button", { name: `更多操作：${name}` }));
  fireEvent.click(await screen.findByRole("menuitem", { name: /^改收进的库/ }));
  return screen.findByRole("dialog", { name: "收进哪个图库" });
}

const useList = () => fireEvent.click(screen.getByRole("button", { name: "列表" }));

describe("统一画师目录", () => {
  it("已订阅画师的卡片写着近况与图库，操作都在 ⋯ 里；列表上另有图库按钮", async () => {
    renderHome();
    const cards = await artistCards();
    const card = cardOf(cards, "山田");
    expect(within(card).getByText("未关注").closest(".k-pill")).toBeNull();
    expect(within(card).getByText("参考库").closest("button")).toBeNull();
    expect(within(card).queryByRole("button", { name: /^改收进的库/ })).toBeNull();
    expect(card.closest(".is-subscribed")).toBeTruthy();
    fireEvent.click(within(card).getByRole("button", { name: "更多操作：山田" }));
    expect((await screen.findByRole("menuitem", { name: /^改收进的库/ })).textContent).toBe("改收进的库参考库");
    fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" });
    useList();
    const row = cardOf(cards, "山田");
    expect(within(row).getByRole("button", { name: "改收进的库，现在收进「参考库」" })).toBeTruthy();
    fireEvent.click(within(row).getByRole("button", { name: "更多操作：山田" }));
    await screen.findByRole("menu");
    expect(screen.queryByRole("menuitem", { name: /^改收进的库/ })).toBeNull();
  });

  it("卡片与列表是一组两段的切换：按下的那段说得出名字，点另一段换样子", async () => {
    renderHome();
    const cards = await artistCards();
    const mode = screen.getByRole("group", { name: "显示方式" });
    const grid = within(mode).getByRole("button", { name: "卡片" });
    const list = within(mode).getByRole("button", { name: "列表" });
    expect([grid, list].map((b) => b.getAttribute("aria-pressed"))).toEqual(["true", "false"]);
    expect(cards.dataset.mode).toBe("grid");
    const avatar = (size: string) =>
      cardOf(cards, "山田").querySelector<HTMLElement>(`.pw-identity[data-size=${size}] .pw-avatar`)!;
    expect(avatar("card").textContent).toBe("山");
    const tone = avatar("card").dataset.tone;
    expect(tone).toBeTruthy();
    fireEvent.click(list);
    expect(avatar("list").dataset.tone).toBe(tone);
    expect([grid, list].map((b) => b.getAttribute("aria-pressed"))).toEqual(["false", "true"]);
    expect(screen.getByRole("listbox", { name: "画师" }).dataset.mode).toBe("list");
  });

  it("作品最多三件，各占屏风的一扇；一件也没有时是三扇空屏", async () => {
    const preview = (n: number) => ({ workId: String(n), page: 0, url: `https://i.pximg.net/${n}.jpg` });
    setExtraDirectoryArtists([
      { ...followedRow("88", "白塔"), previewWorks: [1, 2, 3].map(preview) } as never,
      { ...followedRow("89", "千景"), previewWorks: [preview(4)] } as never,
      followedRow("90", "空木"),
    ]);
    renderHome();
    const cards = await artistCards();
    const works = (name: string) => cardOf(cards, name).querySelector<HTMLElement>(".pw-dir-works")!;
    expect(works("白塔").dataset.count).toBe("3");
    expect(works("白塔").querySelectorAll(":scope > img")).toHaveLength(3);
    expect(works("千景").dataset.count).toBe("1");
    expect(works("空木").dataset.count).toBe("0");
    expect(works("空木").querySelectorAll(":scope > .pw-dir-blank")).toHaveLength(3);
    // 坏掉的那张让出位置，剩下的重新铺开。
    fireEvent.error(works("白塔").querySelector("img")!);
    expect(works("白塔").dataset.count).toBe("2");
  });

  it("未订阅的只写名字和“订阅”；已订阅而未关注的写在近况后面", async () => {
    setExtraDirectoryArtists([followedRow("88", "白塔")]);
    renderHome();
    const cards = await artistCards();
    for (const mode of ["卡片", "列表"]) {
      fireEvent.click(screen.getByRole("button", { name: mode }));
      const quiet = within(cardOf(cards, "白塔"));
      expect(quiet.getByRole("button", { name: "订阅" })).toBeTruthy();
      expect(quiet.queryByText("未订阅")).toBeNull();
      expect(within(cardOf(cards, "山田")).getByText("未关注").closest(".pw-dir-meta")).toBeTruthy();
    }
  });

  it("画师大小变了，卡高跟着变", async () => {
    setExtraDirectoryArtists([followedRow("88", "白塔")]);
    const home = (density: number) => <PixivDensityContext value={density}>{homeElement()}</PixivDensityContext>;
    const { rerender } = render(home(240));
    const cards = await artistCards();
    const height = () => cards.style.getPropertyValue("--pw-dir-card-h");
    const wide = height();
    rerender(home(160));
    await waitFor(() => expect(height()).not.toBe(wide));
  });

  it("目录晚到时，虚拟窗口仍按挂上的名录元素测量", async () => {
    let release = () => {};
    fake.on(
      "artist_directory_read",
      (args) =>
        new Promise((resolve) => {
          release = () =>
            resolve({
              context: { ownerUserId: "1", safeMode: !!args.safeMode },
              revision: 1,
              rows: [followedRow("88", "白塔")],
              sync: { complete: true, lastFullSyncAt: Date.now(), lastHeadCheckAt: null, running: null, error: null },
            });
        }),
    );
    renderHome();
    fireEvent.click(place("画师"));
    await waitFor(() => expect(fake.calls("artist_directory_read")).toHaveLength(1));
    await act(async () => release());
    const cards = await screen.findByRole("listbox", { name: "画师" });
    await waitFor(() => expect(Number(cards.style.getPropertyValue("--pw-dir-columns"))).toBeGreaterThan(1));
  });

  it("未订阅的pixiv关注也列在目录里；单卡订阅走统一批量写入口", async () => {
    setExtraDirectoryArtists([followedRow("88", "白塔")]);
    renderHome();
    const cards = await artistCards();
    const card = cardOf(cards, "白塔");
    expect(card.closest(".is-quiet")).toBeTruthy();
    fireEvent.click(within(card).getByRole("button", { name: "订阅" }));
    await waitFor(() => expect(fake.calls("artist_subscriptions_set")).toHaveLength(1));
    const { desired } = fake.calls("artist_subscriptions_set")[0].args as {
      desired: { userId: string; expected: unknown; subscription: { name: string; libraryId: string } | null }[];
    };
    expect(desired).toHaveLength(1);
    expect(desired[0].userId).toBe("88");
    expect(desired[0].expected).toBeNull();
    expect(desired[0].subscription).toMatchObject({ name: "白塔", libraryId: "L" });
    expect(fake.calls("subscription_add")).toHaveLength(0);
  });

  it("上次检查没完成时，卡片先说这件事", async () => {
    setList([{ ...list[0], lastError: { code: "network" } }]);
    renderHome();
    const cards = await artistCards();
    const card = cardOf(cards, "山田");
    expect(within(card).getByText("上次检查未完成")).toBeTruthy();
    expect(within(card).queryByText("订阅后还没有新图")).toBeNull();
  });

  it("订阅几个月都没有新图时，说出订阅了多久", async () => {
    setList([{ ...list[0], createdAt: Date.now() - 150 * 86_400_000 }]);
    renderHome();
    const cards = await artistCards();
    expect(within(cardOf(cards, "山田")).getByText("订阅 5 个月，还没有新图")).toBeTruthy();
  });

  it.each(["public", "private"] as const)("取消 %s 关注不动订阅，撤销恢复原可见性", async (follow) => {
    setDirectoryFollow("2", follow);
    renderHome();
    const cards = await artistCards();
    const card = cardOf(cards, "山田");
    fireEvent.click(within(card).getByRole("button", { name: "更多操作：山田" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "在 pixiv 上取消关注" }));
    await waitFor(() => expect(fake.calls("subscription_set_follow")).toHaveLength(1));
    expect(fake.calls("subscription_set_follow")[0].args).toEqual({ userId: "2", on: false, private: false });
    expect(fake.calls("artist_subscriptions_set")).toHaveLength(0);
    fireEvent.click(await screen.findByRole("button", { name: "撤销" }));
    await waitFor(() => expect(fake.calls("subscription_set_follow")).toHaveLength(2));
    expect(fake.calls("subscription_set_follow")[1].args).toEqual({
      userId: "2",
      on: true,
      private: follow === "private",
    });
  });

  it("只知道已关注时，撤销按非公开恢复", async () => {
    const { result } = renderHook(() => useFeedback(), { wrapper: ToastProvider });
    await act(async () => {
      await result.current.unfollow({ userId: "2", name: "山田" }, "unknown");
    });
    fireEvent.click(await screen.findByRole("button", { name: "撤销" }));
    expect(fake.calls("subscription_set_follow")[1].args).toEqual({ userId: "2", on: true, private: true });
  });

  it("手动重新关注后，旧撤销不能覆盖新的关注", async () => {
    const { result } = renderHook(() => useFeedback(), { wrapper: ToastProvider });
    const artist = { userId: "2", name: "山田" };
    await act(async () => {
      await result.current.unfollow(artist, "private");
    });
    const undo = await screen.findByRole("button", { name: "撤销" });
    await act(async () => {
      await result.current.setFollow(artist, true);
    });
    fireEvent.click(undo);
    expect(fake.calls("subscription_set_follow")).toHaveLength(2);
  });

  it("⋯ 里取消订阅也走统一写入口，不动 pixiv 上的关注", async () => {
    renderHome();
    const cards = await artistCards();
    const card = cardOf(cards, "山田");
    fireEvent.click(within(card).getByRole("button", { name: "更多操作：山田" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "取消订阅" }));
    await waitFor(() => expect(fake.calls("artist_subscriptions_set")).toHaveLength(1));
    const { desired } = fake.calls("artist_subscriptions_set")[0].args as {
      desired: { userId: string; expected: { id: string } | null; subscription: unknown }[];
    };
    expect(desired[0]).toMatchObject({ userId: "2", subscription: null });
    expect(desired[0].expected).toMatchObject({ id: "s-2" });
    expect(fake.calls("subscription_remove")).toHaveLength(0);
    expect(fake.calls("subscription_set_follow")).toHaveLength(0);
  });

  it("目录快照在手里时改库，卡片也按本机订阅名单换成新图库", async () => {
    renderHome();
    const cards = await artistCards();
    const card = cardOf(cards, "山田");
    fireEvent.click(within(await openLibraries(card)).getByRole("option", { name: "pixiv" }));
    await within(card).findByText("pixiv");
    useList();
    await pickOption(
      within(cardOf(cards, "山田")).getByRole("button", { name: "改收进的库，现在收进「pixiv」" }),
      "参考库",
    );
    await within(cardOf(cards, "山田")).findByRole("button", { name: "改收进的库，现在收进「参考库」" });
  });

  it("多选时在卡片上改库，点名单里的图库不算点卡片", async () => {
    renderHome();
    const cards = await artistCards();
    fireEvent.click(screen.getByRole("button", { name: "选择" }));
    const card = cardOf(cards, "山田");
    fireEvent.click(within(await openLibraries(card)).getByRole("option", { name: "pixiv" }));
    await within(card).findByText("pixiv");
    expect(card.getAttribute("aria-selected")).toBe("false");
    fireEvent.click(card);
    expect(card.getAttribute("aria-selected")).toBe("true");
  });

  it("图库名单里的按键只归名单：回车选中图库，Esc 只收起名单，不动卡片与多选", async () => {
    renderHome();
    const cards = await artistCards();
    fireEvent.click(screen.getByRole("button", { name: "选择" }));
    const card = cardOf(cards, "山田");
    const press = (key: string) => fireEvent.keyDown(document.activeElement!, { key });
    const picker = await openLibraries(card);
    await waitFor(() => expect(picker.contains(document.activeElement)).toBe(true));
    press(" ");
    press("ArrowDown");
    press("Enter");
    await within(card).findByText("pixiv");
    expect(card.getAttribute("aria-selected")).toBe("false");

    fireEvent.click(card);
    const dock = await screen.findByRole("toolbar", { name: "已选 1 位" });
    const change = within(dock).getByRole("button", { name: "改收进的库" });
    await waitFor(() => expect((change as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(change);
    const again = await screen.findByRole("dialog", { name: "收进哪个图库" });
    await waitFor(() => expect(again.contains(document.activeElement)).toBe(true));
    press("Escape");
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "收进哪个图库" })).toBeNull());
    expect(screen.getByRole("toolbar", { name: "已选 1 位" })).toBeTruthy();
    expect(document.activeElement).toBe(change);
  });

  it("名单开着时再点同一个按钮就收起，不会又打开", async () => {
    renderHome();
    const cards = await artistCards();
    useList();
    fireEvent.click(screen.getByRole("button", { name: "选择" }));
    const card = cardOf(cards, "山田");
    fireEvent.click(card);
    const dock = await screen.findByRole("toolbar", { name: "已选 1 位" });
    for (const trigger of [
      within(card).getByRole("button", { name: "改收进的库，现在收进「参考库」" }),
      within(dock).getByRole("button", { name: "改收进的库" }),
    ]) {
      fireEvent.click(trigger);
      const picker = await screen.findByRole("dialog", { name: "收进哪个图库" });
      await waitFor(() => expect(picker.contains(document.activeElement)).toBe(true));
      // 真实的一次按下：先按、焦点移到按钮，再抬起成点击。
      fireEvent.pointerDown(trigger);
      fireEvent.mouseDown(trigger);
      act(() => trigger.focus());
      await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
      fireEvent.pointerUp(trigger);
      fireEvent.mouseUp(trigger);
      fireEvent.click(trigger);
      await waitFor(() => expect(screen.queryByRole("dialog", { name: "收进哪个图库" })).toBeNull());
      await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
      expect(screen.queryByRole("dialog", { name: "收进哪个图库" })).toBeNull();
    }
  });

  it("改库后旧图还没移完时，⋯ 里保留“移过来”", async () => {
    fake.on("subscription_old_images", () => [{ subscriptionId: "s-2", libraryId: "P", movable: 2, kept: 0 }]);
    renderHome();
    const cards = await artistCards();
    fireEvent.click(within(cardOf(cards, "山田")).getByRole("button", { name: "更多操作：山田" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "把 山田 已收的 2 张移到「参考库」" }));
    await waitFor(() => expect(fake.calls("subscription_move_old")).toHaveLength(1));
    expect(fake.calls("subscription_move_old")[0].args).toEqual({ ids: ["s-2"] });
  });

  it("还没收到图的新订阅不算已经安静了一个月", async () => {
    setList([
      {
        ...stored(
          {
            target: { kind: "pixivArtist", userId: "2" },
            name: "山田",
            libraryId: "L",
            includeExplicit: true,
            includeManga: false,
            backlog: { kind: "newOnly" },
          },
          "s-2",
        ),
        createdAt: Date.now() - 15 * 86_400_000,
      },
    ]);
    renderHome();
    await artistCards();
    toggleFilters();
    await chooseOption(screen.getByRole("combobox", { name: "按新图筛选" }), "1 个月以上没有新图");
    expect(screen.queryByRole("listbox", { name: "画师" })).toBeNull();
    expect(screen.getByText("没有符合筛选的画师")).toBeTruthy();
  });

  it("看未订阅匹配时，同时清掉只描述订阅的图库与新图筛选", async () => {
    setExtraDirectoryArtists([followedRow("88", "白塔")]);
    renderHome();
    await artistCards();
    toggleFilters();
    await chooseOption(screen.getByRole("combobox", { name: "按图库筛选" }), "参考库");
    await chooseOption(screen.getByRole("combobox", { name: "按新图筛选" }), "1 个月以上没有新图");
    toggleFilters();
    fireEvent.change(screen.getByRole("searchbox", { name: "按名字筛选画师" }), { target: { value: "白" } });
    fireEvent.click(await screen.findByRole("button", { name: "看未订阅的 1 位" }));
    const again = await screen.findByRole("listbox", { name: "画师" });
    expect(cardOf(again, "白塔")).toBeTruthy();
    toggleFilters();
    expect(screen.getByRole("combobox", { name: "按图库筛选" }).dataset.value).toBe("");
    expect(screen.getByRole("combobox", { name: "按新图筛选" }).dataset.value).toBe("0");
  });

  it("多选能混在一起：批量订阅只写未订阅的，已订阅的留着改库或退订", async () => {
    setExtraDirectoryArtists([followedRow("88", "白塔"), followedRow("99", "青柳")]);
    renderHome();
    const cards = await artistCards();
    fireEvent.click(screen.getByRole("button", { name: "选择" }));
    fireEvent.keyDown(cards, { key: "A", ctrlKey: true, shiftKey: true });
    expect(screen.queryByRole("toolbar", { name: /已选/ })).toBeNull();
    fireEvent.keyDown(cards, { key: "a", ctrlKey: true });
    const dock = await screen.findByRole("toolbar", { name: "已选 3 位" });
    await pickOption(within(dock).getByRole("button", { name: "订阅到图库" }), "pixiv");
    await waitFor(() => expect(fake.calls("artist_subscriptions_set")).toHaveLength(1));
    const { desired } = fake.calls("artist_subscriptions_set")[0].args as {
      desired: { userId: string; subscription: unknown }[];
    };
    expect(desired.map((row) => row.userId).sort()).toEqual(["88", "99"]);
  });

  it("本地订阅名单还没读到时，目录卡上的订阅先不点亮", async () => {
    setExtraDirectoryArtists([followedRow("88", "白塔")]);
    let release = () => {};
    fake.on(
      "subscriptions",
      () =>
        new Promise<Subscription[]>((resolve) => {
          release = () => resolve(list);
        }),
    );
    renderHome();
    const cards = await artistCards();
    const button = within(cardOf(cards, "白塔")).getByRole("button", { name: "订阅" }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    fireEvent.click(button);
    expect(fake.calls("artist_subscriptions_set")).toHaveLength(0);
    await waitFor(() => expect(fake.calls("subscriptions")).toHaveLength(1));
    await act(async () => release());
    await waitFor(() =>
      expect((within(cardOf(cards, "白塔")).getByRole("button", { name: "订阅" }) as HTMLButtonElement).disabled).toBe(
        false,
      ),
    );
  });

  it("选择态按 Ctrl+Space 会累加选择，不会清掉之前选中的画师", async () => {
    setExtraDirectoryArtists([followedRow("88", "白塔"), followedRow("99", "青柳")]);
    renderHome();
    const cards = await artistCards();
    fireEvent.click(screen.getByRole("button", { name: "选择" }));
    fireEvent.keyDown(cardOf(cards, "白塔"), { key: " ", ctrlKey: true });
    expect(await screen.findByRole("toolbar", { name: "已选 1 位" })).toBeTruthy();
    fireEvent.keyDown(cardOf(cards, "青柳"), { key: " ", ctrlKey: true });
    expect(await screen.findByRole("toolbar", { name: "已选 2 位" })).toBeTruthy();
  });

  it("筛选为空再恢复时，重新挂上的目录回到顶部窗口", async () => {
    setExtraDirectoryArtists(Array.from({ length: 160 }, (_, index) => followedRow(`u${index}`, `画师${index}`)));
    renderHome();
    const cards = await artistCards();
    await waitFor(() => expect(cards.querySelectorAll("[data-user-id]").length).toBeGreaterThan(0));
    cards.scrollTop = 5000;
    fireEvent.scroll(cards);
    await waitFor(() => {
      const first = cards.querySelector<HTMLElement>(".pw-dir-row");
      expect(first?.style.transform).not.toBe("translateY(0px)");
    });
    const search = screen.getByRole("searchbox", { name: "按名字筛选画师" });
    fireEvent.change(search, { target: { value: "没有这位画师" } });
    await waitFor(() => expect(screen.queryByRole("listbox", { name: "画师" })).toBeNull());
    fireEvent.change(search, { target: { value: "" } });
    const again = await screen.findByRole("listbox", { name: "画师" });
    await waitFor(() => {
      const first = again.querySelector<HTMLElement>(".pw-dir-row");
      expect(first?.style.transform).toBe("translateY(0px)");
    });
  });

  it("目录窗口化渲染：上百位画师不同时挂进文档", async () => {
    setExtraDirectoryArtists(Array.from({ length: 160 }, (_, index) => followedRow(`u${index}`, `画师${index}`)));
    renderHome();
    const cards = await artistCards();
    await waitFor(() => expect(cards.querySelectorAll("[data-user-id]").length).toBeGreaterThan(0));
    expect(cards.querySelectorAll("[data-user-id]").length).toBeLessThan(160);
  });
});
