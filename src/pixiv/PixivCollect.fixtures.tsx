import { fireEvent, render, screen, within } from "@testing-library/react";
import { mockConvertFileSrc } from "@tauri-apps/api/mocks";
import type { CollectSelection } from "../bindings/CollectSelection";
import type { Received } from "../bindings/Received";
import type { WorkPages } from "../bindings/WorkPages";
import type { PixivWork } from "../bindings/PixivWork";
import type { SaveDestination } from "../bindings/SaveDestination";
import { SaveDestinationProvider } from "../library/SaveDestination";
import { fakeBackend } from "../test/backend";
import { PixivHome } from "./PixivHome";

// 订阅页收图测试的共用数据：假后端、作品与渲染。

export function work(id: string, extra: Partial<PixivWork> = {}): PixivWork {
  const page = (p: number) => ({
    preview: `https://i.pximg.net/c/540x540_70/img-master/${id}_p${p}.jpg`,
    large: `https://i.pximg.net/c/600x1200_90/img-master/${id}_p${p}.jpg`,
    sourcePage: p,
    original: `https://i.pximg.net/img-original/${id}_p${p}.png`,
  });
  return {
    id,
    kind: "illustration",
    title: `作品${id}`,
    artist: { userId: "9", name: "画师" },
    tags: [],
    explicit: false,
    width: 1000,
    height: 1400,
    pagesComplete: true,
    pages: [page(0)],
    postedAt: 0,
    bookmarked: false,
    followed: false,
    pageUrl: `https://www.pixiv.net/artworks/${id}`,
    ...extra,
    pageCount: extra.pageCount ?? extra.pages?.length ?? 1,
  };
}

const library = { id: "L", name: "参考库", root: "C:/l" };
const libraries = [{ library, unavailable: null }];

/**
 * 账本里的一行：这件作品的这几页收在这个库里。`unverified` 是旧版（v4）多页历史记录：页号不可信。
 * 库名按登记表给：`L` 参考库、`B` 草稿库（离线也照样有名字）；不在登记表里的（已移除）没有名字。
 */
export type StoredPages = { workId: string; libraryId: string; pages: number[]; unverified?: boolean };

const NAMES: Record<string, string> = { L: "参考库", B: "草稿库" };

export function received(works: WorkPages[], stored: StoredPages[]): Received[] {
  return works.map(({ workId, pageCount }) => {
    const rows = stored.filter((row) => row.workId === workId);
    const byLibrary = new Map<string, Set<number>>();
    for (const row of rows) {
      const pages = byLibrary.get(row.libraryId) ?? new Set<number>();
      for (const page of row.pages) pages.add(page);
      byLibrary.set(row.libraryId, pages);
    }
    const libraries = [...byLibrary].map(([libraryId, pages]) => ({
      libraryId,
      name: NAMES[libraryId] ?? null,
      pages: [...pages].sort((a, b) => a - b),
    }));
    const have = new Set(libraries.flatMap((library) => library.pages));
    const missing = Array.from({ length: pageCount }, (_, page) => page).filter((page) => !have.has(page));
    const unverified = rows.some((row) => row.unverified) && missing.length > 0;
    return { workId, libraries, coverage: unverified ? { kind: "unverified" } : { kind: "known", missing } };
  });
}

export function selectedPages(work: PixivWork, selection: CollectSelection): number[] {
  if (selection.kind === "pages") return selection.pages;
  const all = work.pages.map((page) => page.sourcePage);
  if (selection.kind !== "missing") return all;
  const have = new Set(db.stored.filter((row) => row.workId === work.id).flatMap((row) => row.pages));
  return all.filter((page) => !have.has(page));
}

/** 每个用例的假后端与它记着的状态（几个测试文件共用，所以放在一个对象里）。 */
export const db = {
  fake: undefined as unknown as ReturnType<typeof fakeBackend.typed>,
  stored: [] as StoredPages[],
  remembered: null as SaveDestination | null,
};

export function setup(memory: SaveDestination | null) {
  db.stored = [{ workId: "1", libraryId: "L", pages: [0] }];
  db.remembered = memory;
  db.fake = fakeBackend.typed({
    workspace_directories: {
      status: { revision: "test", libraries },
      registrationOrder: [],
      providers: libraries.map((registration) => ({
        registration,
        sidebar: { all: 0, trash: 0, folders: [{ id: "F", name: "人体", count: 0, children: [] }] },
        unassigned: 0,
        descendants: {},
      })),
    },
    save_memory: () => ({
      importDestination: null,
      newLibraryParent: null,
      pixivDestination: db.remembered,
      subscriptionDestination: null,
      captureDestination: null,
    }),
    remember_pixiv_destination: (args) => {
      db.remembered = args.destination as SaveDestination;
      return null;
    },
    subscription_browse: (args) =>
      (args.feed as { kind: string }).kind === "following"
        ? {
            works: [
              work("1"),
              work("2"),
              work("3", {
                pages: [
                  work("3").pages[0],
                  { ...work("3").pages[0], sourcePage: 1, original: "https://i.pximg.net/img-original/3_p1.png" },
                ],
              }),
              work("4", { kind: "animation", pages: [{ ...work("4").pages[0], original: null }] }),
            ],
            next: null,
          }
        : (args.feed as { kind: string }).kind === "ranking"
          ? { works: [work("2")], next: null }
          : { works: [], next: null },
    subscription_collected: (args) => received(args.works as WorkPages[], db.stored),
    subscription_set_bookmark: null,
    subscription_collect: (args) => {
      const w = args.work as PixivWork;
      const pages = selectedPages(w, args.selection as CollectSelection);
      db.stored.push({ workId: w.id, libraryId: (args.destination as SaveDestination).libraryId, pages });
      return { collected: pages.length, already: 0, failed: 0, skipped: false };
    },
  });
}

export function renderHome() {
  return render(
    <SaveDestinationProvider safe={false}>
      <PixivHome safe={false} />
    </SaveDestinationProvider>,
  );
}

export async function confirmSave(name = "在 pixiv 公开收藏并收图") {
  const dialog = within(await screen.findByRole("dialog", { name: /^(收进哪里|在 pixiv 收藏)$/ }));
  fireEvent.click(dialog.getByRole("button", { name }));
}

export const card = (name: string) => screen.getByRole("option", { name });

/** 每个用例之前：jsdom 里的尺寸与资源地址。 */
export function prepare() {
  Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get: () => 1000 });
  Object.defineProperty(HTMLElement.prototype, "clientHeight", { configurable: true, get: () => 800 });
  mockConvertFileSrc("windows");
  HTMLElement.prototype.scrollTo = () => {};
}
