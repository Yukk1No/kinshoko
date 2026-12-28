import { describe, expect, it } from "vitest";
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import type { ArtistDirectorySnapshot } from "../bindings/ArtistDirectorySnapshot";
import { resize } from "../test/platform";
import type { DirectorySync } from "../bindings/DirectorySync";
import { fake, list, place, renderHome } from "./PixivSubscribe.fixtures";

function directorySnapshot(safeMode = false, sync: DirectorySync | null = null): ArtistDirectorySnapshot {
  return {
    context: { ownerUserId: "1", safeMode },
    revision: 1,
    rows: list.flatMap((subscription) => {
      if (subscription.target.kind !== "pixivArtist") return [];
      return [
        {
          userId: subscription.target.userId,
          name: subscription.name,
          avatar: null,
          follow: "none" as const,
          followSeenAt: null,
          subscription,
          received: 0,
          lastReceivedAt: subscription.lastCheckedAt,
          previewWorks: [],
        },
      ];
    }),
    sync: sync ?? { complete: true, lastFullSyncAt: Date.now(), lastHeadCheckAt: null, running: null, error: null },
  };
}

/** 展开名录顶行，核对同步状态的完整文字和重试操作。 */
function wideDirectory() {
  const { container } = renderHome();
  const page = container.querySelector(".pw-page")!;
  Object.defineProperty(page, "clientWidth", { value: 1280 });
  act(() => resize(page));
  fireEvent.click(place("画师"));
}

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

  it("第一次目录读取失败时退出加载并给出重试", async () => {
    let broken = true;
    fake.on("artist_directory_read", (args) => {
      if (broken) throw { code: "subscriptionSource", reason: { code: "network" } };
      return directorySnapshot(!!args.safeMode);
    });
    renderHome();
    fireEvent.click(place("画师"));

    const retry = await screen.findByRole("button", { name: "重试" });
    expect(screen.queryByRole("listbox", { name: "画师" })).toBeNull();
    expect(screen.queryByText("读取中")).toBeNull();

    broken = false;
    fireEvent.click(retry);
    expect(await screen.findByRole("listbox", { name: "画师" })).toBeTruthy();
    expect(await screen.findByText("山田")).toBeTruthy();
  });

  it("同步状态里的其他来源错误仍显示读取失败，不显示成取消", async () => {
    fake.on("artist_directory_read", (args) =>
      directorySnapshot(!!args.safeMode, {
        complete: false,
        lastFullSyncAt: null,
        lastHeadCheckAt: null,
        running: null,
        error: { code: "subscriptionSource", reason: { code: "network" } },
      }),
    );
    wideDirectory();

    expect(await screen.findByText("无法读取关注")).toBeTruthy();
    expect(screen.queryByText("读取关注已取消")).toBeNull();
  });

  it("主动取消读取关注不显示成读取失败，重试会重新发起完整读取", async () => {
    fake.on("artist_directory_read", (args) =>
      directorySnapshot(!!args.safeMode, {
        complete: false,
        lastFullSyncAt: null,
        lastHeadCheckAt: null,
        running: null,
        error: { code: "subscriptionSource", reason: { code: "cancelled" } },
      }),
    );
    wideDirectory();

    expect(await screen.findByText("读取关注已取消")).toBeTruthy();
    expect(screen.queryByText("无法读取关注")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "重试" }));
    await waitFor(() =>
      expect(
        fake
          .calls("artist_directory_sync")
          .some((call) => (call.args.intent as { kind?: string } | undefined)?.kind === "full"),
      ).toBe(true),
    );
  });
});
