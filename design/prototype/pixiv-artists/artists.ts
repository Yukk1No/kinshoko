import type { DirectoryArtist } from "../../../src/bindings/DirectoryArtist";
import type { Subscription } from "../../../src/bindings/Subscription";

const DAY = 86_400_000;
const now = Date.now();

export const LIBRARIES = [
  { id: "L1", name: "参考库", root: "D:\\参考\\参考库" },
  { id: "L2", name: "人物与服装参考合集", root: "E:\\人物与服装参考合集" },
];

type Row = {
  name: string;
  /** 藏品号，最多三件。 */
  works: string[];
  /** 头像：第几件作品，与裁切位置（占宽的百分比）；没有时用首字。 */
  face?: [number, string];
  /** 订阅了多少天；不写是未订阅。 */
  since?: number;
  /** 几天前收到过新图；不写是一张也没收到过。 */
  last?: number;
  library?: string;
  follow?: "public" | "none";
  failed?: boolean;
};

/** 画师名是虚构的，画是公有领域藏品，只用来看版面；同一行的三件出自同一位作者，画风才连得起来。 */
const ROWS: Row[] = [
  { name: "山田リョウ", works: ["1930.218", "1930.219", "1930.217"], face: [1, "34,30,46"], since: 200, last: 0 },
  { name: "青井ミナト", works: ["1926.1976", "1926.25", "1958.46"], face: [0, "56,14,36"] },
  { name: "春日井とまり@お仕事募集中・新刊委託はじめました。", works: ["1921.318", "1992.73", "1940.986"], face: [0, "14,62,30"], since: 300, last: 63, library: "L2" },
  { name: "Mizuhara Ren", works: ["1958.31", "1947.209", "1958.32"], face: [0, "22,12,50"], since: 90, last: 2 },
  { name: "林もち", works: ["1930.176", "1921.349", "1949.124"], since: 95, follow: "none" },
  { name: "白塔", works: ["1960.81", "1916.1044", "1947.196"], face: [1, "30,30,34"] },
  { name: "灯里", works: ["1942.1065", "1977.167", "1941.14"], face: [0, "28,8,40"], since: 40, last: 5, library: "gone" },
  { name: "ことり屋", works: ["1943.660", "1954.128", "1924.195"], face: [0, "36,20,26"], since: 400, follow: "none" },
  { name: "A. Watanabe (commissions open)", works: ["1942.647", "1954.129", "2010.147"], face: [0, "10,20,40"] },
  { name: "夜凪", works: ["1930.205", "1930.206", "1974.78"], face: [0, "26,16,52"], since: 120, last: 1 },
  { name: "藤宮しずく", works: ["1952.10", "1967.234", "1925.1409"], face: [2, "30,14,34"], since: 60, last: 0 },
  { name: "桜庭いと", works: ["1946.293", "1921.1734", "1998.168"], face: [2, "34,14,42"] },
  { name: "水無瀬かえで", works: ["1956.755", "1921.364.b", "1920.523"], face: [0, "44,20,30"], since: 210, last: 12, failed: true },
  { name: "sora_iro", works: ["1950.89", "1958.41", "1975.83"], face: [1, "28,20,46"] },
  { name: "霧島透", works: ["1930.202", "1985.335", "1943.10.c"], face: [0, "24,8,26"], since: 33, last: 20 },
  { name: "ナツメグ", works: ["1943.7.c", "1940.711", "1940.1013"], face: [0, "34,24,36"], since: 260, last: 34, library: "L2" },
  { name: "Lune Aubert", works: ["1975.263", "1943.392", "1949.439"], face: [2, "22,20,56"] },
  { name: "蓮見ゆう", works: ["1940.1002", "1930.189", "1916.1164"], face: [0, "28,6,40"], since: 12, last: 3 },
  { name: "雪村", works: [], face: [0, "20,20,40"], since: 3 },
  { name: "千景", works: ["1985.330"], face: [0, "30,14,40"] },
  { name: "Harlow & Finch", works: ["1916.1043", "1958.27"], face: [0, "24,16,44"], since: 70, last: 8 },
  { name: "空木", works: [] },
];

const subscriptionOf = (row: Row, userId: string): Subscription | null =>
  row.since === undefined
    ? null
    : {
        id: `s-${userId}`,
        target: { kind: "pixivArtist", userId },
        name: row.name,
        libraryId: row.library ?? "L1",
        includeExplicit: true,
        includeManga: false,
        backlog: { kind: "newOnly" },
        since: null,
        skipped: 0,
        createdAt: now - row.since * DAY,
        lastCheckedAt: now,
        lastError: row.failed ? { code: "network" } : null,
        lastFailedAt: row.failed ? now : null,
      };

const url = (work: string) => `https://i.pximg.net/${work}/work`;

export const ARTISTS: DirectoryArtist[] = ROWS.map((row, index) => {
  const userId = String(1001 + index);
  return {
    userId,
    name: row.name,
    avatar: row.face ? `https://i.pximg.net/${row.works[row.face[0]] ?? "1949.439"}/face/${row.face[1]}` : null,
    follow: row.follow ?? "public",
    followSeenAt: now,
    subscription: subscriptionOf(row, userId),
    received: row.last === undefined ? 0 : 24,
    lastReceivedAt: row.last === undefined ? null : now - row.last * DAY - 1000,
    previewWorks: row.works.map((work) => ({ workId: work, page: 0, url: url(work), rating: "general" })),
  };
});
