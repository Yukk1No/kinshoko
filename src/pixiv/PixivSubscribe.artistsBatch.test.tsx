import { describe, expect, it, vi } from "vitest";
import * as compass from "./compass/CompassDock";
import { pickOption } from "../test/picker";
import type { MoveReport } from "../bindings/MoveReport";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { fake, list, place, renderHome, setExtraDirectoryArtists, setList, stored } from "./PixivSubscribe.fixtures";

// 批量订阅与批量退订的撤销都仍走一次 `artist_subscriptions_set`；大目录上不能一位画师发一次整目录写入。
// 批量改库与随之搬图是同一段写入，这段时间 Dock 不再接受第二次写入。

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

describe("统一画师目录的批量撤销", () => {
  it("批量订阅的撤销仍合成一次批量退订", async () => {
    setExtraDirectoryArtists([followedRow("88", "白塔"), followedRow("99", "青柳")]);
    renderHome();
    const cards = await artistCards();
    fireEvent.click(screen.getByRole("button", { name: "选择" }));
    fireEvent.keyDown(cards, { key: "a", ctrlKey: true });
    const dock = await screen.findByRole("toolbar", { name: "已选 3 位" });
    await pickOption(within(dock).getByRole("button", { name: "订阅到图库" }), "pixiv");
    await waitFor(() => expect(fake.calls("artist_subscriptions_set")).toHaveLength(1));
    fireEvent.click(await screen.findByRole("button", { name: "撤销" }));
    await waitFor(() => expect(fake.calls("artist_subscriptions_set")).toHaveLength(2));
    const { desired } = fake.calls("artist_subscriptions_set")[1].args as {
      desired: { userId: string; expected: { id: string } | null; subscription: unknown }[];
    };
    expect(desired.map((row) => row.userId).sort()).toEqual(["88", "99"]);
    expect(desired.find((row) => row.userId === "88")?.expected).toMatchObject({ id: "new-88" });
    expect(desired.find((row) => row.userId === "99")?.expected).toMatchObject({ id: "new-99" });
    expect(desired.every((row) => row.subscription === null)).toBe(true);
    await act(async () => {});
    expect(fake.calls("artist_subscriptions_set")).toHaveLength(2);
  });

  it("别窗已退订其中一位，批量退订只统计并恢复本窗移除的画师", async () => {
    const other = { ...list[0], id: "s-3", name: "青柳", target: { kind: "pixivArtist" as const, userId: "3" } };
    setList([...list, other]);
    renderHome();
    const cards = await artistCards();
    fireEvent.click(screen.getByRole("button", { name: "选择" }));
    fireEvent.keyDown(cards, { key: "a", ctrlKey: true });
    const dock = await screen.findByRole("toolbar", { name: "已选 2 位" });
    setList([other]);
    fireEvent.click(within(dock).getByRole("button", { name: "取消订阅" }));
    const undo = await screen.findByRole("button", { name: "撤销" });
    expect(undo.closest(".k-toast")?.textContent).toContain("已取消订阅 1 位画师");
    fireEvent.click(undo);
    await waitFor(() => expect(fake.calls("artist_subscriptions_set")).toHaveLength(2));
    expect(fake.calls("artist_subscriptions_set")[1].args.desired).toMatchObject([
      { userId: "3", expected: null, subscription: { libraryId: "L" } },
    ]);
  });

  it("批量退订的撤销按原来范围恢复，也合成一次批量订阅", async () => {
    const make = (userId: string, name: string, id: string, includeManga: boolean) =>
      stored(
        {
          target: { kind: "pixivArtist", userId },
          name,
          libraryId: "L",
          includeExplicit: true,
          includeManga,
          backlog: { kind: "newOnly" },
        },
        id,
      );
    setList([make("2", "A 画师", "s-2", false), make("3", "B 画师", "s-3", true)]);
    renderHome();
    const cards = await artistCards();
    fireEvent.click(screen.getByRole("button", { name: "选择" }));
    fireEvent.keyDown(cards, { key: "a", ctrlKey: true });
    const dock = await screen.findByRole("toolbar", { name: "已选 2 位" });
    fireEvent.click(within(dock).getByRole("button", { name: "取消订阅" }));
    await waitFor(() => expect(fake.calls("artist_subscriptions_set")).toHaveLength(1));
    await waitFor(() => expect(screen.queryByRole("listbox", { name: "画师" })).toBeNull());
    fireEvent.click(await screen.findByRole("button", { name: "撤销" }));
    await waitFor(() => expect(fake.calls("artist_subscriptions_set")).toHaveLength(2));
    const { desired } = fake.calls("artist_subscriptions_set")[1].args as {
      desired: { userId: string; subscription: { libraryId: string; includeManga: boolean } | null }[];
    };
    expect(desired.map((row) => row.userId).sort()).toEqual(["2", "3"]);
    expect(desired.find((row) => row.userId === "2")?.subscription).toMatchObject({
      libraryId: "L",
      includeManga: false,
    });
    expect(desired.find((row) => row.userId === "3")?.subscription).toMatchObject({
      libraryId: "L",
      includeManga: true,
    });
    await act(async () => {});
    expect(fake.calls("artist_subscriptions_set")).toHaveLength(2);
  });
  it("批量改库走目录 CAS，搬图还没完时 Dock 的写入动作保持禁用", async () => {
    let release = () => {};
    fake.on(
      "subscription_move_old",
      () =>
        new Promise<MoveReport>((resolve) => {
          release = () => resolve({ moved: 0, kept: 0, works: [] });
        }),
    );
    renderHome();
    const cards = await artistCards();
    fireEvent.click(screen.getByRole("button", { name: "选择" }));
    fireEvent.keyDown(cards, { key: "a", ctrlKey: true });
    const dock = await screen.findByRole("toolbar", { name: "已选 1 位" });
    await pickOption(within(dock).getByRole("button", { name: "改收进的库" }), "pixiv");
    await waitFor(() => expect(fake.calls("artist_subscriptions_set")).toHaveLength(1));
    const { desired } = fake.calls("artist_subscriptions_set")[0].args as {
      desired: {
        userId: string;
        expected: { id: string; libraryId: string } | null;
        subscription: { libraryId: string } | null;
      }[];
    };
    expect(desired).toHaveLength(1);
    expect(desired[0].expected).toMatchObject({ id: "s-2", libraryId: "L" });
    expect(desired[0].subscription).toMatchObject({ libraryId: "P" });
    expect(fake.calls("subscription_set_libraries")).toHaveLength(0);
    expect((within(dock).getByRole("button", { name: "改收进的库" }) as HTMLButtonElement).disabled).toBe(true);
    expect((within(dock).getByRole("button", { name: "取消订阅" }) as HTMLButtonElement).disabled).toBe(true);
    await act(async () => release());
    await waitFor(() =>
      expect((within(dock).getByRole("button", { name: "取消订阅" }) as HTMLButtonElement).disabled).toBe(false),
    );
  });

  it("批量改库的撤销以改完后的记录做 expected", async () => {
    renderHome();
    const cards = await artistCards();
    fireEvent.click(screen.getByRole("button", { name: "选择" }));
    fireEvent.keyDown(cards, { key: "a", ctrlKey: true });
    const dock = await screen.findByRole("toolbar", { name: "已选 1 位" });
    await pickOption(within(dock).getByRole("button", { name: "改收进的库" }), "pixiv");
    await waitFor(() => expect(fake.calls("artist_subscriptions_set")).toHaveLength(1));
    fireEvent.click(await screen.findByRole("button", { name: "撤销" }));
    await waitFor(() => expect(fake.calls("artist_subscriptions_set")).toHaveLength(2));
    const { desired } = fake.calls("artist_subscriptions_set")[1].args as {
      desired: {
        expected: { id: string; libraryId: string } | null;
        subscription: { libraryId: string } | null;
      }[];
    };
    expect(desired[0].expected).toMatchObject({ id: "s-2", libraryId: "P" });
    expect(desired[0].subscription).toMatchObject({ libraryId: "L" });
    expect(fake.calls("subscription_set_libraries")).toHaveLength(0);
  });

  it("来自多个原图库的批量改库撤销仍合成一次异质目标写入", async () => {
    const make = (userId: string, name: string, id: string, libraryId: string) =>
      stored(
        {
          target: { kind: "pixivArtist", userId },
          name,
          libraryId,
          includeExplicit: true,
          includeManga: false,
          backlog: { kind: "newOnly" },
        },
        id,
      );
    setList([make("2", "A 画师", "s-2", "L"), make("3", "B 画师", "s-3", "old-x")]);
    renderHome();
    const cards = await artistCards();
    fireEvent.click(screen.getByRole("button", { name: "选择" }));
    fireEvent.keyDown(cards, { key: "a", ctrlKey: true });
    const dock = await screen.findByRole("toolbar", { name: "已选 2 位" });
    await pickOption(within(dock).getByRole("button", { name: "改收进的库" }), "pixiv");
    await waitFor(() => expect(fake.calls("artist_subscriptions_set")).toHaveLength(1));
    fireEvent.click(await screen.findByRole("button", { name: "撤销" }));
    await waitFor(() => expect(fake.calls("artist_subscriptions_set")).toHaveLength(2));
    const { desired } = fake.calls("artist_subscriptions_set")[1].args as {
      desired: {
        userId: string;
        expected: { id: string; libraryId: string } | null;
        subscription: { libraryId: string } | null;
      }[];
    };
    expect(desired).toHaveLength(2);
    expect(desired.find((row) => row.userId === "2")).toMatchObject({
      expected: { id: "s-2", libraryId: "P" },
      subscription: { libraryId: "L" },
    });
    expect(desired.find((row) => row.userId === "3")).toMatchObject({
      expected: { id: "s-3", libraryId: "P" },
      subscription: { libraryId: "old-x" },
    });
    await act(async () => {});
    expect(fake.calls("artist_subscriptions_set")).toHaveLength(2);
  });

  it("批量改库冲突时不落旧命令也不搬图，并重读目录", async () => {
    fake.on("artist_subscriptions_set", () => {
      throw { code: "subscriptionUnknown" };
    });
    renderHome();
    const cards = await artistCards();
    fireEvent.click(screen.getByRole("button", { name: "选择" }));
    fireEvent.keyDown(cards, { key: "a", ctrlKey: true });
    const dock = await screen.findByRole("toolbar", { name: "已选 1 位" });
    await pickOption(within(dock).getByRole("button", { name: "改收进的库" }), "pixiv");
    await waitFor(() => expect(fake.calls("artist_subscriptions_set")).toHaveLength(1));
    await waitFor(() => expect(fake.calls("artist_directory_read").length).toBeGreaterThan(1));
    expect(fake.calls("subscription_set_libraries")).toHaveLength(0);
    expect(fake.calls("subscription_move_old")).toHaveLength(0);
  });

  it("登录失效改库的本机 CAS 被拒时重读名单，不做部分覆盖", async () => {
    const expired = { code: "subscriptionSource", reason: { code: "loginExpired" } };
    fake.on("artist_subscriptions_set", () => {
      throw expired;
    });
    fake.on("subscription_set_libraries", () => {
      throw { code: "subscriptionUnknown" };
    });
    renderHome();
    const cards = await artistCards();
    const readsBefore = fake.calls("subscriptions").length;
    fireEvent.click(screen.getByRole("button", { name: "选择" }));
    fireEvent.keyDown(cards, { key: "a", ctrlKey: true });
    const dock = await screen.findByRole("toolbar", { name: "已选 1 位" });
    await pickOption(within(dock).getByRole("button", { name: "改收进的库" }), "pixiv");
    await waitFor(() => expect(fake.calls("subscription_set_libraries")).toHaveLength(1));
    await waitFor(() => expect(fake.calls("subscriptions").length).toBeGreaterThan(readsBefore));
    expect(list.find((subscription) => subscription.id === "s-2")?.libraryId).toBe("L");
    await screen.findByText(/^无法更改图库/);
  });

  it("登录失效时批量改库退回本机改库命令", async () => {
    const expired = { code: "subscriptionSource", reason: { code: "loginExpired" } };
    fake.on("artist_subscriptions_set", () => {
      throw expired;
    });
    renderHome();
    const cards = await artistCards();
    fireEvent.click(screen.getByRole("button", { name: "选择" }));
    fireEvent.keyDown(cards, { key: "a", ctrlKey: true });
    const dock = await screen.findByRole("toolbar", { name: "已选 1 位" });
    await pickOption(within(dock).getByRole("button", { name: "改收进的库" }), "pixiv");
    await waitFor(() => expect(fake.calls("subscription_set_libraries")).toHaveLength(1));
    expect(fake.calls("artist_subscriptions_set")).toHaveLength(1);
    expect(fake.calls("subscription_set_libraries")[0].args).toMatchObject({
      changes: [{ id: "s-2", libraryId: "L", toLibraryId: "P" }],
    });
  });
});

it("筛掉全部已选时交还罗盘，恢复部分匹配只订阅看得到的画师", async () => {
  setExtraDirectoryArtists([followedRow("88", "白塔"), followedRow("99", "青柳")]);
  const dock = vi.spyOn(compass, "CompassDock");
  try {
    renderHome();
    const cards = await artistCards();
    fireEvent.click(screen.getByRole("button", { name: "选择" }));
    fireEvent.keyDown(cards, { key: "a", ctrlKey: true });
    await screen.findByRole("toolbar", { name: "已选 3 位" });
    const search = screen.getByRole("searchbox", { name: "按名字筛选画师" });
    fireEvent.change(search, { target: { value: "无匹配" } });
    expect(dock.mock.calls.at(-1)?.[0].selection).toBeNull();
    fireEvent.change(search, { target: { value: "白塔" } });
    const toolbar = await screen.findByRole("toolbar", { name: "已选 1 位" });
    await pickOption(within(toolbar).getByRole("button", { name: "订阅到图库" }), "pixiv");
    await waitFor(() =>
      expect(fake.calls("artist_subscriptions_set")[0]?.args).toMatchObject({
        desired: [{ userId: "88" }],
      }),
    );
  } finally {
    dock.mockRestore();
  }
});
