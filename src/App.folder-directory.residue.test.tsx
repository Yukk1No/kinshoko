// 文件夹跳转（#519）没走完时不该留下东西；目录读不到要说一次。
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { mockConvertFileSrc } from "@tauri-apps/api/mocks";
import { App } from "./App";
import type { WorkspaceCard } from "./bindings/WorkspaceCard";
import type { WorkspacePage } from "./bindings/WorkspacePage";
import {
  backend,
  card,
  inFolder,
  other,
  row,
  scopes,
  select,
  status,
  target,
  tile,
} from "./App.folder-directory.fixtures";

beforeEach(() => {
  localStorage.clear();
  Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get: () => 1000 });
  Object.defineProperty(HTMLElement.prototype, "clientHeight", { configurable: true, get: () => 800 });
  mockConvertFileSrc("windows");
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const key = `kinshoko.wall.workspace.${JSON.stringify(inFolder("L2", "RH"))}`;
const before = JSON.stringify({ id: "sha-m3", delta: 7 });
const page = (cards: WorkspaceCard[]): WorkspacePage => ({ cards, total: cards.length, nextCursor: null, status });
const many = Array.from({ length: 1400 }, (_, i) => (i === 1200 ? target : card(`sha-m${i}`, "L2", `m${i}`)));
const settle = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 60)));

/** 目标图在很后面的文件夹。`first` 决定第一次文件夹请求怎样回答。返回各次请求的游标。 */
function paged(app: ReturnType<typeof backend>, first: (answer: () => WorkspacePage) => Promise<WorkspacePage>) {
  const asked: (string | null)[] = [];
  app.on("workspace_browse", (args) => {
    const query = args.query as { scope: { kind: string }; cursor: string | null; limit: number };
    if (query.scope.kind === "all") return page([other, target]);
    asked.push(query.cursor);
    const from = Number(query.cursor ?? 0);
    const to = from + query.limit;
    const answer = () => ({
      ...page(many.slice(from, to)),
      total: many.length,
      nextCursor: to < many.length ? String(to) : null,
    });
    return asked.length === 1 ? first(answer) : answer();
  });
  return asked;
}

async function jump() {
  localStorage.setItem(key, before);
  render(<App />);
  await select("sha-target");
  fireEvent.click(await row("参考 / 发型"));
}

describe("跳转没走完（#519）", () => {
  it("定位途中切安全模式：新的结果不再为目标图翻页", async () => {
    const app = backend();
    app.on("set_safe_mode", (args) => !!args.on);
    let release = () => {};
    const asked = paged(app, (answer) => new Promise((resolve) => (release = () => resolve(answer()))));
    await jump();
    await waitFor(() => expect(asked).toHaveLength(1));
    fireEvent.click(screen.getByRole("button", { name: /安全模式/ }));
    await waitFor(() => expect(app.calls("set_safe_mode")).toHaveLength(1));
    await act(async () => release());
    await waitFor(() => expect(tile("sha-m0")).toBeTruthy());
    await settle();
    // 首屏之后照常预读一页（35），不再继续翻向目标图。
    expect(asked.filter((cursor) => cursor !== null && cursor !== "35")).toEqual([]);
    expect(localStorage.getItem(key)).toBe(before);
  });

  it("文件夹读取失败：位置换回原来的，之后再进不为目标图翻页", async () => {
    const app = backend();
    const asked = paged(app, () => Promise.reject("读不出"));
    await jump();
    await waitFor(() => expect(localStorage.getItem(key)).toBe(before));
    expect(screen.queryByText(/无法定位/)).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: /全部图片/ }));
    await waitFor(() => expect(tile("sha-other")).toBeTruthy());
    const earlier = asked.length;
    // “全部图片”会收起 L2：收起动画里那棵树还在，但已经 inert、点不到，动画放完就拿掉。照画师的做法先展开，再点文件夹。
    const library = document.querySelector<HTMLElement>('[data-library-id="L2"]')!;
    const expand = library.querySelector<HTMLElement>(".workspace-expand")!;
    expect(expand.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(expand);
    fireEvent.click(library.querySelector<HTMLElement>('.lib-fold:not([inert]) [data-folder-id="RH"]')!);
    await waitFor(() => expect(asked.length).toBeGreaterThan(earlier));
    expect(scopes(app).at(-1)).toEqual(inFolder("L2", "RH"));
    await waitFor(() => expect(tile("sha-m0")).toBeTruthy());
    await settle();
    expect(asked.slice(earlier).filter((cursor) => cursor !== null && cursor !== "35")).toEqual([]);
  });

  it("目录读不到：路径只写名字、不能点；同库换几张图也只提示一次", async () => {
    const app = backend({ cards: [other, target, card("sha-second", "L2", "j2")] });
    app.on("workspace_sidebar", () => Promise.reject("读不出"));
    render(<App />);
    for (const [id, name] of [
      ["sha-target", "L2/j9"],
      ["sha-second", "L2/j2"],
      ["sha-target", "L2/j9"],
    ] as const) {
      await waitFor(() => expect(tile(id)).toBeTruthy());
      fireEvent.click(tile(id));
      await waitFor(() =>
        expect(document.querySelector(".insp-file-name, .insp-file-original")?.textContent).toBe(name),
      );
      await screen.findByText(/无法读取文件夹位置/);
      await settle();
      expect(screen.getAllByText(/无法读取文件夹位置/)).toHaveLength(1);
      expect(document.querySelector("button.insp-dir")).toBeNull();
    }
  });
});
