import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PixivWork } from "../bindings/PixivWork";
import { SaveDestinationProvider } from "../library/SaveDestination";
import { ArtistVisit } from "../subscriptions/artistJump";
import { inspectWork, panelAction } from "../test/pixiv";
import { confirmSave, db, prepare, setup, work } from "./PixivCollect.fixtures";
import { PixivHome } from "./PixivHome";
import { queryViewer, viewer, viewerDock, viewerIndex, viewerTitle } from "./PixivViewer.fixtures";

// 直达作品（粘贴链接、从图库跳来）不在墙上，也不改墙上的选择；看着它的时候，详情面板的内容与动作都是它的。

const page2 = { ...work("99").pages[0], sourcePage: 1, original: "https://i.pximg.net/img-original/99_p1.png" };
const direct = (extra: Partial<PixivWork> = {}) =>
  work("99", { artist: { userId: "77", name: "直达画师" }, pages: [work("99").pages[0], page2], ...extra });

beforeEach(() => {
  prepare();
  setup({ libraryId: "L", folderId: null });
  db.stored = [];
  db.fake.on("subscription_work", () => direct());
});
afterEach(() => {
  cleanup();
  document.documentElement.style.removeProperty("--t");
});

type Visit = Parameters<typeof ArtistVisit>[0]["value"];
function renderHome(visit: Visit = null) {
  const page = (safe: boolean) => (
    <ArtistVisit value={visit}>
      <SaveDestinationProvider safe={safe}>
        <PixivHome safe={safe} />
      </SaveDestinationProvider>
    </ArtistVisit>
  );
  const view = render(page(false));
  return { safe: (next: boolean) => view.rerender(page(next)) };
}

async function openLink() {
  fireEvent.click(await screen.findByRole("button", { name: /^搜索/ }));
  const box = screen.getByRole("searchbox", { name: "搜索" });
  fireEvent.change(box, { target: { value: "https://www.pixiv.net/artworks/99" } });
  fireEvent.keyDown(box, { key: "Enter" });
  await waitFor(() => expect(viewerTitle()).toBe("作品99，第 1 页"));
}
const panel = () => screen.getByRole("complementary", { name: "详情" });
/** 面板里写着哪件作品；空态为 null。 */
const shown = () => within(panel()).queryByRole("heading")?.textContent ?? null;
const selected = () =>
  screen
    .getAllByRole("option", { hidden: true })
    .filter((option) => option.getAttribute("aria-selected") === "true")
    .map((option) => option.getAttribute("aria-label"));

describe("直达作品的详情面板", () => {
  it("标称四页只拿到首尾时按两页导航，标题与收图仍用原作页码", async () => {
    const last = { ...page2, sourcePage: 3, original: "https://i.pximg.net/img-original/99_p3.png" };
    db.fake.on("subscription_work", () =>
      direct({ kind: "manga", pageCount: 4, pagesComplete: false, pages: [work("99").pages[0], last] }),
    );
    renderHome();
    await openLink();
    expect(viewerIndex()).toBe("1 / 2");
    fireEvent.keyDown(viewer(), { key: "ArrowRight" });
    fireEvent.keyDown(viewer(), { key: "ArrowRight", repeat: true });
    expect(viewerIndex()).toBe("2 / 2");
    expect(viewerTitle()).toBe("作品99，第 4 页");
    const collect = within(viewerDock()).getByRole("button", { name: "只收这一页" });
    await waitFor(() => expect(collect).toHaveProperty("disabled", false));
    fireEvent.click(collect);
    await waitFor(() => expect(db.fake.calls("subscription_collect")).toHaveLength(1));
    expect(db.fake.calls("subscription_collect")[0].args.selection).toEqual({
      kind: "pages",
      pages: [3],
      again: false,
    });
    fireEvent.keyDown(viewer(), { key: "ArrowLeft" });
    expect(viewerTitle()).toBe("作品99，第 1 页");
  });

  it("墙上选着一件时：标题与画师都是直达的作品，翻页不变，墙上的选择不动；关上当帧换回原来那件", async () => {
    document.documentElement.style.setProperty("--t", "2000ms");
    renderHome();
    await inspectWork("作品1，画师");
    expect(shown()).toBe("作品1");
    await openLink();
    expect(shown()).toBe("作品99");
    expect(within(panel()).getByRole("button", { name: "直达画师" })).toBeTruthy();
    expect(selected()).toEqual(["作品1，画师"]);

    fireEvent.keyDown(viewer(), { key: "ArrowRight" });
    expect(viewerTitle()).toBe("作品99，第 2 页");
    expect(shown()).toBe("作品99");
    expect(within(panel()).getByText("2 页")).toBeTruthy();

    fireEvent.keyDown(viewer(), { key: "Escape" });
    // 查看器还在淡出，面板已经是墙上那件。
    expect(viewer().dataset.flight).toBe("fade-out");
    expect(shown()).toBe("作品1");
    expect(selected()).toEqual(["作品1，画师"]);
  });

  it("关注、收藏、收图与再收一次都写直达的整件作品", async () => {
    db.fake.on("subscription_set_follow", null);
    renderHome();
    await inspectWork("作品1，画师");
    await openLink();
    fireEvent.click(within(panel()).getByRole("button", { name: "关注" }));
    expect(db.fake.calls("subscription_set_follow").map((c) => c.args)).toEqual([
      { userId: "77", on: true, private: false },
    ]);

    fireEvent.click(within(panel()).getByRole("button", { name: "在 pixiv 收藏" }));
    expect(within(await screen.findByRole("dialog", { name: "在 pixiv 收藏" })).getByText(/作品99/)).toBeTruthy();
    await confirmSave("在 pixiv 公开收藏");
    await waitFor(() => expect(db.fake.calls("subscription_set_bookmark")).toHaveLength(1));
    expect(db.fake.calls("subscription_set_bookmark")[0].args.illustId).toBe("99");
    expect(db.fake.calls("subscription_collect")).toHaveLength(0);

    const collect = await within(panel()).findByRole("button", { name: "收进图库" });
    await waitFor(() => expect(collect).toHaveProperty("disabled", false));
    fireEvent.click(collect);
    await waitFor(() => expect(db.fake.calls("subscription_collect")).toHaveLength(1));
    const whole = { work: expect.objectContaining({ id: "99" }), selection: expect.objectContaining({ kind: "all" }) };
    expect(db.fake.calls("subscription_collect")[0].args).toMatchObject(whole);
    await within(panel()).findByText("已收");

    await panelAction(panel(), "再收一次");
    await waitFor(() => expect(db.fake.calls("subscription_collect")).toHaveLength(2));
    expect(db.fake.calls("subscription_collect")[1].args).toMatchObject({ work: { id: "99" } });
  });

  it("墙上没选时：显示直达的作品，关上回到空态", async () => {
    renderHome();
    await screen.findByRole("option", { name: "作品1，画师" });
    await openLink();
    fireEvent.keyDown(viewer(), { key: "i" });
    expect(shown()).toBe("作品99");
    fireEvent.keyDown(viewer(), { key: "Escape" });
    await waitFor(() => expect(queryViewer()).toBeNull());
    expect(shown()).toBeNull();
    expect(within(panel()).getByRole("note")).toBeTruthy();
  });

  it("从图库跳来：显示跳来的作品，关上只回图库一次", async () => {
    const back = vi.fn();
    renderHome({
      visitId: 1,
      ownerUserId: "1",
      artist: { userId: "77", name: "直达画师" },
      work: direct(),
      from: { via: "work", libraryId: "L", imageId: "i", cardId: "c", expectedWorkId: "99" },
      back,
      tile: () => null,
    });
    fireEvent.keyDown(viewer(), { key: "i" });
    expect(shown()).toBe("作品99");
    fireEvent.keyDown(viewer(), { key: "Escape" });
    expect(back).toHaveBeenCalledOnce();
  });

  it("开启安全模式时 R-18 的直达作品当帧离开面板，换回墙上那件；关掉安全模式也不回来", async () => {
    db.fake.on("subscription_work", () => direct({ explicit: true }));
    const home = renderHome();
    await inspectWork("作品1，画师");
    await openLink();
    expect(shown()).toBe("作品99");
    home.safe(true);
    expect(queryViewer()).toBeNull();
    expect(shown()).toBe("作品1");
    home.safe(false);
    expect(queryViewer()).toBeNull();
    expect(shown()).toBe("作品1");
  });
});
