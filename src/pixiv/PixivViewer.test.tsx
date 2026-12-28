import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SaveDestinationProvider } from "../library/SaveDestination";
import { status } from "../subscriptions/subscriptions.fixtures";
import { acceptSubscriptionStatus } from "../subscriptions/useSubscriptionStatus";
import { ToastProvider } from "../ui/Toast";
import { card, confirmSave, db, prepare, renderHome, setup, work } from "./PixivCollect.fixtures";
import { PixivHome } from "./PixivHome";
import { SubscriptionsMain } from "./SubscriptionsMain";
import { ORIGINAL_DWELL_MS } from "./pixivViewerSource";
import { queryViewer, viewer, viewerDock, viewerImage, viewerTitle } from "./PixivViewer.fixtures";

// 订阅页的查看器（#735）：与图片页同一个外壳，图像来源是经后端转发的 pixiv 图，Dock 与菜单只有订阅动作。

beforeEach(prepare);
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

/** 作品1 未收未收藏，作品2 已收未收藏，作品3 未收已收藏，作品4 已收已收藏。 */
function quadrants(memory = { libraryId: "L", folderId: null }) {
  setup(memory);
  db.stored = [
    { workId: "2", libraryId: "L", pages: [0] },
    { workId: "4", libraryId: "L", pages: [0] },
  ];
  db.fake.on("subscription_browse", (args) =>
    args.feed.kind === "following"
      ? {
          works: [work("1"), work("2"), work("3", { bookmarked: true }), work("4", { bookmarked: true })],
          next: null,
        }
      : { works: [], next: null },
  );
  return renderHome();
}

async function open(name: string) {
  const target = await screen.findByRole("option", { name });
  fireEvent.keyDown(target, { key: "Enter" });
  return viewer();
}

const dockButtons = () =>
  within(viewerDock())
    .getAllByRole("button")
    .map((button) => button.getAttribute("aria-label"));
const primaries = () => [...viewerDock().querySelectorAll(".k-dock-item.is-primary")];

describe("订阅页查看器的作品流末尾", () => {
  const cursor = "https://app-api.pixiv.net/v1/illust/follow?offset=2";
  const requests = () => db.fake.calls("subscription_browse").filter(({ args }) => args.next === cursor);
  const holdRight = (root: HTMLElement) => {
    for (let i = 0; i < 8; i++) fireEvent.keyDown(root, { key: "ArrowRight", repeat: true });
  };

  it("只在最后一张提示读取中，长按不重复请求；原地重试后接着翻，回墙仍选中新作品", async () => {
    setup(null);
    const pending = Promise.withResolvers<void>();
    const retry = Promise.withResolvers<void>();
    db.fake.on("subscription_browse", async ({ next }) => {
      if (!next) return { works: [work("1"), work("2")], next: cursor };
      if (requests().length === 1) {
        await pending.promise;
        throw { code: "subscriptionSource", reason: { code: "network" } };
      }
      await retry.promise;
      return { works: [work("3")], next: null };
    });
    renderHome();
    const root = await open("作品1，画师");
    const bar = within(root.querySelector("header")!);
    expect(bar.queryByText("正在读取下一页")).toBeNull();
    fireEvent.keyDown(root, { key: "ArrowRight" });
    expect(bar.getByText("正在读取下一页")).toBeTruthy();
    holdRight(root);
    expect(requests()).toHaveLength(1);
    await act(async () => pending.resolve());
    expect(bar.getByText("下一页读取失败")).toBeTruthy();
    holdRight(root);
    expect(requests()).toHaveLength(1);
    const button = bar.getByRole("button", { name: "重试读取下一页" });
    button.focus();
    fireEvent.click(button);
    expect(bar.getByText("正在读取下一页")).toBeTruthy();
    expect(document.activeElement).toBe(root);
    holdRight(root);
    expect(requests()).toHaveLength(2);
    await act(async () => retry.resolve());
    expect(viewerTitle()).toBe("作品2");
    expect(bar.queryByText("正在读取下一页")).toBeNull();
    expect(bar.queryByText("已到最后一张")).toBeNull();
    fireEvent.click(bar.getByRole("button", { name: "下一张" }));
    expect(viewerTitle()).toBe("作品3");
    expect(bar.getByText("已到最后一张")).toBeTruthy();
    holdRight(root);
    fireEvent.keyDown(root, { key: "Escape" });
    expect(queryViewer()).toBeNull();
    expect(card("作品3，画师").getAttribute("aria-selected")).toBe("true");
    expect(screen.queryByRole("button", { name: "重试" })).toBeNull();
    expect(requests()).toHaveLength(2);
  });

  it("真正读完才提示最后一张，往回翻就收起", async () => {
    quadrants();
    const root = await open("作品4，画师");
    expect(within(root).getByText("已到最后一张")).toBeTruthy();
    expect(within(root).getByRole("button", { name: "下一张" })).toHaveProperty("disabled", true);
    fireEvent.keyDown(root, { key: "ArrowLeft" });
    expect(within(root).queryByText("已到最后一张")).toBeNull();
  });

  it("窄窗翻页收进更多工具后仍能重试同一页", async () => {
    setup(null);
    db.fake.on("subscription_browse", ({ next }) => {
      if (!next) return { works: [work("1")], next: cursor };
      if (requests().length === 1) throw { code: "subscriptionSource", reason: { code: "network" } };
      return { works: [work("2")], next: null };
    });
    Object.defineProperty(HTMLElement.prototype, "clientWidth", {
      configurable: true,
      get() {
        return this.classList.contains("viewer-stage") ? 320 : 1000;
      },
    });
    renderHome();
    const root = await open("作品1，画师");
    await within(root).findByText("下一页读取失败");
    fireEvent.click(within(root).getByRole("button", { name: "更多工具" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "重试读取下一页" }));
    await waitFor(() => expect(within(root).queryByText("正在读取下一页")).toBeNull());
    expect(requests()).toHaveLength(2);
    fireEvent.keyDown(root, { key: "ArrowRight" });
    expect(viewerTitle()).toBe("作品2");
  });

  it("限流时与墙同步等待，时间到了只解锁重试", async () => {
    setup(null);
    db.fake.on("subscription_status", status());
    db.fake.on("subscription_browse", ({ next }) => {
      if (!next) return { works: [work("1")], next: cursor };
      throw { code: "subscriptionSource", reason: { code: "rateLimited" } };
    });
    renderHome();
    const root = await open("作品1，画师");
    const retry = await within(root).findByRole("button", { name: "重试读取下一页" });
    vi.useFakeTimers({ now: new Date(2026, 11, 28, 23, 59, 59) });
    act(() => acceptSubscriptionStatus(status({ backoffUntil: Date.now() + 1250 })));
    expect(root.textContent).toContain("00:00:01");
    expect(retry).toHaveProperty("disabled", true);
    fireEvent.click(retry);
    act(() => vi.advanceTimersByTime(1250));
    expect(retry).toHaveProperty("disabled", false);
    expect(requests()).toHaveLength(1);
    fireEvent.keyDown(root, { key: "Escape" });
    expect(screen.getByRole("button", { name: "重试" })).toHaveProperty("disabled", false);
    expect(requests()).toHaveLength(1);
  });
});

describe("订阅页查看器的 Dock", () => {
  it("四种组合下动作准确，至多一个实底主按钮；“在 pixiv 打开”一直在", async () => {
    quadrants();
    await waitFor(() => expect(within(card("作品2，画师")).queryByRole("img", { name: "已收" })).toBeTruthy());

    await open("作品1，画师");
    // 未收未收藏：唯一的实底是“收藏”，收进图库在菜单里。
    expect(primaries().map((b) => b.getAttribute("aria-label"))).toEqual(["在 pixiv 收藏并收图"]);
    expect(dockButtons()).toContain("在 pixiv 打开");
    expect(dockButtons()).not.toContain("收进图库");

    fireEvent.keyDown(viewer(), { key: "ArrowRight" });
    // 已收未收藏：只在 pixiv 收藏是主操作，图库一格是勾形。
    expect(viewerTitle()).toBe("作品2");
    expect(primaries().map((b) => b.getAttribute("aria-label"))).toEqual(["在 pixiv 收藏"]);
    expect(dockButtons()).toContain("已收进图库");

    fireEvent.keyDown(viewer(), { key: "ArrowRight" });
    // 未收已收藏：心形是按下的“取消 pixiv 收藏”，主操作是收进图库。
    expect(primaries().map((b) => b.getAttribute("aria-label"))).toEqual(["收进图库"]);
    const heart = within(viewerDock()).getByRole("button", { name: "取消 pixiv 收藏" });
    expect(heart.getAttribute("aria-pressed")).toBe("true");

    fireEvent.keyDown(viewer(), { key: "ArrowRight" });
    // 已收已收藏：什么都做完了，没有实底。
    expect(primaries()).toHaveLength(0);
    // 翻到本来就是这样的作品时不跳。
    expect(viewerDock().querySelector(".is-new")).toBeNull();
    expect(dockButtons()).toEqual(expect.arrayContaining(["取消 pixiv 收藏", "已收进图库", "在 pixiv 打开"]));
  });

  it("只看画右键打开详情，面板收起后直接翻页和返回", async () => {
    quadrants();
    const root = await open("作品1，画师");
    fireEvent.keyDown(root, { key: "f" });
    fireEvent.contextMenu(root.querySelector(".viewer-stage")!);
    fireEvent.click(await screen.findByRole("menuitemcheckbox", { name: /^详情/ }));
    expect(root.hasAttribute("data-focus")).toBe(false);
    const collapse = await screen.findByRole("button", { name: "收起详情" });
    collapse.focus();
    fireEvent.click(collapse);
    expect(document.activeElement).toBe(root);
    fireEvent.keyDown(document.activeElement!, { key: "ArrowRight" });
    expect(viewerTitle()).toBe("作品2");
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    expect(queryViewer()?.hasAttribute("inert") ?? true).toBe(true);
  });

  it("没有资料库参考图的动作：钉住、复制、在资源管理器中显示、回收站都不在 Dock 与右键菜单里", async () => {
    quadrants();
    await open("作品1，画师");
    const names = dockButtons().join("|");
    for (const word of ["钉住", "复制", "框选", "资源管理器", "回收站"]) expect(names).not.toContain(word);
    // Ctrl+C 不复制（没有资料库里的文件可复制），也不关掉查看器。
    fireEvent.keyDown(viewer(), { key: "c", ctrlKey: true });
    expect(db.fake.calls("copy_reference_image")).toHaveLength(0);
    expect(viewerTitle()).toBe("作品1");
    fireEvent.contextMenu(viewer().querySelector(".viewer-stage") as HTMLElement);
    const menu = await screen.findByRole("menu", { name: "查看器菜单" });
    const items = within(menu)
      .getAllByRole("menuitem")
      .map((item) => item.textContent ?? "")
      .join("|");
    for (const word of ["钉住", "复制", "资源管理器", "回收站"]) expect(items).not.toContain(word);
    fireEvent.click(within(menu).getByRole("menuitemcheckbox", { name: /^黑白预览/ }));
    expect(viewer().hasAttribute("data-monochrome")).toBe(true);
    fireEvent.keyDown(viewer(), { key: "f" });
    expect(viewer().hasAttribute("data-focus")).toBe(true);
    fireEvent.keyDown(viewer(), { key: "Escape" });
    expect(viewer().hasAttribute("data-focus")).toBe(false);
    expect(items).toContain("在 pixiv 收藏并收图");
    expect(items).toContain("收进图库");
    expect(items).toContain("收到别处…");
    expect(items).toContain("在 pixiv 打开");
    expect(items).toContain("适应窗口");
  });

  it("“收藏”写 pixiv 收藏并收进图库，查看器不关；取消 pixiv 收藏不删已收的图", async () => {
    quadrants();
    await open("作品1，画师");
    await waitFor(() => expect(db.fake.calls("save_memory").length).toBeGreaterThan(0));
    fireEvent.click(within(viewerDock()).getByRole("button", { name: "在 pixiv 收藏并收图" }));
    await confirmSave();
    await waitFor(() => expect(db.fake.calls("subscription_collect")).toHaveLength(1));
    await waitFor(() => expect(db.fake.calls("subscription_set_bookmark")).toHaveLength(1));
    expect(db.fake.calls("subscription_set_bookmark")[0].args).toMatchObject({ on: true });
    await waitFor(() => expect(dockButtons()).toContain("取消 pixiv 收藏"));
    expect(viewerTitle()).toBe("作品1");
    // 刚收藏的心形与刚收好的勾形轻轻一跳。
    expect(viewerDock().querySelector(".pw-viewer-heart.is-new")).not.toBeNull();
    await waitFor(() => expect(viewerDock().querySelector(".pw-viewer-check.is-new")).not.toBeNull());

    fireEvent.click(within(viewerDock()).getByRole("button", { name: "取消 pixiv 收藏" }));
    await waitFor(() => expect(db.fake.calls("subscription_set_bookmark")).toHaveLength(2));
    expect(db.fake.calls("subscription_set_bookmark")[1].args).toMatchObject({ on: false });
    // 已收的图留着：勾形还在，也没有删除命令。
    await waitFor(() => expect(dockButtons()).toContain("已收进图库"));
    expect(db.fake.calls("workspace_edit_sources")).toHaveLength(0);
  });

  it("没记住保存目标时“收藏”先问收进哪里；取消时两样都不做", async () => {
    quadrants({ libraryId: "gone", folderId: null });
    db.remembered = null;
    await open("作品1，画师");
    fireEvent.click(within(viewerDock()).getByRole("button", { name: "在 pixiv 收藏并收图" }));
    const dialog = await screen.findByRole("dialog", { name: "收进哪里" });
    fireEvent.click(within(dialog).getByRole("button", { name: "取消" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(db.fake.calls("subscription_collect")).toHaveLength(0);
    expect(db.fake.calls("subscription_set_bookmark")).toHaveLength(0);
  });
});

describe("订阅页查看器的图像来源", () => {
  it("键盘重试作品后可以立即翻页和返回", async () => {
    quadrants();
    const root = await open("作品1，画师");
    fireEvent.error(viewerImage() as HTMLImageElement);
    const retry = within(root).getByRole("button", { name: "重试" });
    retry.focus();
    if (fireEvent.keyDown(document.activeElement!, { key: "Enter" })) fireEvent.click(retry);
    expect(within(root).queryByRole("alert")).toBeNull();
    expect(document.activeElement).toBe(root);
    fireEvent.keyDown(document.activeElement!, { key: "ArrowRight" });
    expect(viewerTitle()).toBe("作品2");
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    expect(queryViewer()?.hasAttribute("inert") ?? true).toBe(true);
  });

  it("原图读完之前由预览图顶着；读不出时预览图留着，说明安静，方向键照常翻页", async () => {
    quadrants();
    await open("作品1，画师");
    const stage = viewer().querySelector(".viewer-stage") as HTMLElement;
    expect(stage.querySelector("img.viewer-stand-in")?.getAttribute("src")).toContain("540x540_70/img-master/1_p0");
    expect(viewerImage()?.style.visibility).toBe("hidden");
    expect(within(viewer()).queryByText("正在读取")).toBeNull();
    fireEvent.error(viewerImage() as HTMLImageElement);
    const alert = within(viewer()).getByRole("alert");
    expect(alert.textContent).toContain("无法读取这一页");
    expect(stage.querySelector("img.viewer-stand-in")).not.toBeNull();
    fireEvent.keyDown(viewer(), { key: "ArrowRight" });
    expect(viewerTitle()).toBe("作品2");
    expect(within(viewer()).queryByRole("alert")).toBeNull();
    fireEvent.keyDown(viewer(), { key: "ArrowLeft" });
    // 读失败的那一页按“重试”重新读。
    fireEvent.click(within(within(viewer()).getByRole("alert")).getByRole("button", { name: "重试" }));
    expect(viewerImage()).not.toBeNull();
  });

  it("连按方向键时只为停下来的那一页读原图", async () => {
    quadrants();
    await open("作品1，画师");
    vi.useFakeTimers();
    fireEvent.keyDown(viewer(), { key: "ArrowRight" });
    expect(viewerImage()).toBeNull();
    fireEvent.keyDown(viewer(), { key: "ArrowRight" });
    expect(viewerImage()).toBeNull();
    await act(async () => vi.advanceTimersByTime(ORIGINAL_DWELL_MS));
    expect(viewerImage()?.getAttribute("src")).toContain("img-original/3_p0");
  });

  it("安全模式打开时正在看的 R-18 作品离开，查看器关上", async () => {
    setup({ libraryId: "L", folderId: null });
    db.fake.on("subscription_browse", (args) =>
      args.feed.kind === "following"
        ? { works: [work("1"), work("2", { explicit: true })], next: null }
        : { works: [], next: null },
    );
    const view = renderHome();
    await open("作品2，画师");
    expect(viewerTitle()).toBe("作品2");
    view.rerender(
      <SaveDestinationProvider safe>
        <PixivHome safe />
      </SaveDestinationProvider>,
    );
    expect(queryViewer()).toBeNull();
  });
});

describe("查看器与右下角的浮岛", () => {
  it("查看器打开时图片大小浮岛让开（不能点、读屏不读），账号面板收起；关上后回来", async () => {
    quadrants();
    db.fake.on("subscriptions", []);
    db.fake.on("subscription_mark_seen", null);
    cleanup();
    render(
      <ToastProvider>
        <SaveDestinationProvider safe={false}>
          <SubscriptionsMain
            status={status()}
            onStatus={() => {}}
            safe={false}
            onOpenSettings={() => {}}
            density={{ value: 240, onCommit: () => {} }}
          />
        </SaveDestinationProvider>
      </ToastProvider>,
    );
    const cell = await screen.findByRole("button", { name: "pixiv 账号 yuki_sub" });
    const corner = document.querySelector<HTMLElement>(".pw-density");
    if (!corner) throw new Error("没有图片大小浮岛");
    expect(corner.hasAttribute("data-away")).toBe(false);
    fireEvent.click(cell);
    await screen.findByRole("dialog", { name: "pixiv 账号 yuki_sub" });
    await open("作品1，画师");
    expect(corner.hasAttribute("data-away")).toBe(true);
    expect(corner.hasAttribute("inert")).toBe(true);
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "pixiv 账号 yuki_sub" })).toBeNull());
    fireEvent.keyDown(viewer(), { key: "Escape" });
    expect(queryViewer()).toBeNull();
    expect(corner.hasAttribute("data-away")).toBe(false);
    expect(screen.getByRole("button", { name: "pixiv 账号 yuki_sub" })).toBeTruthy();
  });
});

it("未收的作品取消收藏后再点心形不触发收图", async () => {
  quadrants();
  await open("作品3，画师");
  fireEvent.click(within(viewerDock()).getByRole("button", { name: "取消 pixiv 收藏" }));
  const restore = await within(viewerDock()).findByRole("button", { name: "在 pixiv 收藏" });
  await waitFor(() => expect(restore).toHaveProperty("disabled", false));
  fireEvent.click(restore);
  await confirmSave("在 pixiv 公开收藏");
  await waitFor(() => expect(db.fake.calls("subscription_set_bookmark").map((c) => c.args.on)).toEqual([false, true]));
  expect(db.fake.calls("subscription_collect")).toHaveLength(0);
});
