import { describe, expect, it } from "vitest";
import type { ArtistIndexCard } from "../artistIndexShared";
import { isFresh, trayArtists, trayRows } from "./ArtistQuickTray";
import { compassMode } from "./CompassDock";
import { parseSearchQuery } from "./CompassSearch";
import { libraryRows } from "./libraries";
import { library, NOW, TRAY } from "./compass.fixtures";

describe("罗盘 Dock 的四种样子", () => {
  const works = {
    kind: "works" as const,
    count: 2,
    onFavorite() {},
    onCollect() {},
    onCollectElsewhere() {},
    onClear() {},
  };

  it("多选先于搜索，搜索先于托盘，都没有时是巡航", () => {
    expect(compassMode({ selection: works, searching: true, trayOpen: true })).toBe("selection");
    expect(compassMode({ selection: null, searching: true, trayOpen: true })).toBe("search");
    expect(compassMode({ selection: null, searching: false, trayOpen: true })).toBe("artistTray");
    expect(compassMode({ selection: null, searching: false, trayOpen: false })).toBe("cruise");
  });

  it("选了 0 件不算多选", () => {
    expect(compassMode({ selection: { ...works, count: 0 }, searching: false, trayOpen: false })).toBe("cruise");
  });
});

describe("全站搜索认出的内容", () => {
  it("关键词按“作品｜画师”搜", () => {
    expect(parseSearchQuery("  初音ミク ", "works")).toEqual({ kind: "works", word: "初音ミク" });
    expect(parseSearchQuery("alice", "artists")).toEqual({ kind: "artists", word: "alice" });
    expect(parseSearchQuery("   ", "works")).toBeNull();
  });

  it("作品与画师的链接直接打开，不看“作品｜画师”", () => {
    for (const link of [
      "https://www.pixiv.net/artworks/12345",
      "https://www.pixiv.net/en/artworks/12345",
      "https://www.pixiv.net/member_illust.php?mode=medium&illust_id=12345",
    ])
      expect(parseSearchQuery(link, "artists")).toEqual({ kind: "work", id: "12345" });
    for (const link of [
      "https://www.pixiv.net/users/678",
      "pixiv.net/en/users/678/illustrations",
      "https://www.pixiv.net/member.php?id=678",
    ])
      expect(parseSearchQuery(link, "works")).toEqual({ kind: "artist", id: "678" });
  });

  it("只有数字时按“作品｜画师”当 ID", () => {
    expect(parseSearchQuery("12345", "works")).toEqual({ kind: "work", id: "12345" });
    expect(parseSearchQuery("678", "artists")).toEqual({ kind: "artist", id: "678" });
  });
});

describe("收进哪个图库（#739）", () => {
  it("只列能用的图库；同名的带上能分开的最短路径", () => {
    const rows = libraryRows(
      [
        library("a", "参考", "D:/work/one/refs/参考"),
        library("b", "参考", "D:/work/two/refs/参考"),
        library("c", "照片", "D:/photos"),
        library("d", "离线库", "E:/gone", true),
      ],
      "c",
    );
    expect(rows.map((r) => [r.id, r.hint, r.offline || r.missing])).toEqual([
      ["a", "…/one/refs/参考", false],
      ["b", "…/two/refs/参考", false],
      ["c", null, false],
    ]);
  });

  it("正在用的图库离线或不见了时也列出，但不能选", () => {
    const providers = [library("a", "参考", "D:/refs"), library("d", "离线库", "E:/gone", true)];
    expect(libraryRows(providers, "d")[0]).toEqual({
      id: "d",
      name: "离线库",
      hint: null,
      offline: true,
      missing: false,
    });
    expect(libraryRows(providers, "zzz")[0]).toEqual({
      id: "zzz",
      name: "",
      hint: null,
      offline: false,
      missing: true,
    });
    expect(libraryRows(providers, null).map((r) => r.id)).toEqual(["a"]);
  });
});

describe("速切托盘的名单", () => {
  it("按名字或 pixiv ID 筛选，不分大小写", () => {
    expect(trayRows(TRAY, "ali", null).map((a) => a.name)).toEqual(["Alice"]);
    expect(trayRows(TRAY, "22", null).map((a) => a.name)).toEqual(["Bob"]);
    expect(trayRows(TRAY, " ", null)).toHaveLength(3);
  });

  it("正在看的画师不在订阅里时排在最前，带着它自己的头像", () => {
    const rows = trayRows(TRAY, "", { userId: "99", name: "Zed", avatar: "https://i.pximg.net/z.png" });
    expect(rows[0]).toMatchObject({ userId: "99", name: "Zed", avatar: "https://i.pximg.net/z.png", failed: false });
    expect(trayRows(TRAY, "", { userId: "11", name: "Alice" })).toHaveLength(3);
  });

  it("由名录卡片与画师概况拼出：不列已取消订阅的，名字与头像取概况，检查没完成的示警", () => {
    const card = (userId: string, name: string, extra: object = {}) =>
      ({
        artist: { userId, name },
        subscription: { lastError: null },
        preview: { lastReceivedAt: NOW },
        gone: false,
        ...extra,
      }) as unknown as ArtistIndexCard;
    const rows = trayArtists(
      [
        card("1", "旧名"),
        card("2", "B", { subscription: { lastError: { kind: "network" } }, preview: undefined }),
        card("3", "C", { gone: true }),
      ],
      [
        { userId: "1", name: "新名", avatar: "https://i.pximg.net/1.png" },
        { userId: "2", name: null, avatar: null },
      ],
    );
    expect(rows).toEqual([
      { userId: "1", name: "新名", avatar: "https://i.pximg.net/1.png", lastNewAt: NOW, failed: false },
      { userId: "2", name: "B", avatar: null, lastNewAt: null, failed: true },
    ]);
  });

  it("一天之内有新图或有没看过的图时亮圆点", () => {
    expect(TRAY.map((a) => isFresh(a, NOW))).toEqual([true, true, false]);
  });
});
