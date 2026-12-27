// 详情面板的 pixiv 来源行：什么时候才联网、在软件里打开作品与画师页、按需收藏，以及去不成时怎么说。
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { PixivWork } from "../bindings/PixivWork";
import type { SubscriptionStatus } from "../bindings/SubscriptionStatus";
import type { WorkspaceSource } from "../bindings/WorkspaceSource";
import { work } from "../pixiv/PixivHome.fixtures";
import { type FakeBackend, fakeBackend } from "../test/backend";
import { ArtistJump, ArtistOrigin, useArtistVisit } from "./artistJump";
import { PixivSource } from "./PixivSource";
import { account, status } from "./subscriptions.fixtures";

const URL = "https://www.pixiv.net/artworks/42";
const network = { code: "subscriptionSource", reason: { code: "network" } };

const NET = ["subscription_work", "subscription_resolve_image_artist", "subscription_set_bookmark"] as const;
const asked = (fake: { calls: FakeBackend["calls"] }) => NET.flatMap((name) => fake.calls(name)).length;

function Visited() {
  const visit = useArtistVisit();
  return <output>{visit ? `${visit.artist.name}/${visit.work?.id ?? "没有作品"}` : "没有去"}</output>;
}

type Page = {
  status?: SubscriptionStatus | null;
  safe?: boolean;
  imageId?: string;
  ready?: boolean;
  sources?: WorkspaceSource[];
};
const settings = vi.fn();

function Harness({ page }: { page: Page }) {
  const { status: now = status(), safe = false, imageId = "img", ready = true, sources } = page;
  return (
    <ArtistJump section="browse" generation={0} navigate={navigate} onOpenSettings={settings} safe={safe} status={now}>
      <ArtistOrigin value={{ cardId: "c", viewKey: "v", current: () => true, sources }}>
        <div>
          <PixivSource key={imageId} libraryId="L1" imageId={imageId} expectedWorkId="42" url={URL} ready={ready} />
        </div>
      </ArtistOrigin>
      <Visited />
    </ArtistJump>
  );
}
const navigate = vi.fn();

function start(found: PixivWork | null | (() => Promise<PixivWork | null>), page: Page = {}) {
  navigate.mockClear();
  settings.mockClear();
  const fake = fakeBackend.typed({
    subscription_work: found,
    subscription_resolve_image_artist: { userId: "9", name: "画师" },
    subscription_set_bookmark: null,
  });
  const view = render(<Harness page={page} />);
  return { fake, show: (next: Page) => view.rerender(<Harness page={next} />) };
}

const workButton = () => screen.getByRole("button", { name: "在订阅页查看这件作品" });
const heart = () => screen.getByRole("button", { name: /pixiv 收藏$/ });
const filled = () => heart().getAttribute("aria-pressed") === "true";
const message = () => document.querySelector('.insp-source-problem [role="status"]')?.textContent;
/** 去不成时，行尾的图标和说明旁边都能在浏览器打开。 */
const outside = () => screen.getAllByRole("link", { name: "在浏览器打开" }).map((link) => link.getAttribute("href"));

describe("什么时候联网", () => {
  it("显示、悬停、聚焦、换图都不查 pixiv，心形是空的", async () => {
    const { fake, show } = start(work("42"));
    for (const target of [workButton(), screen.getByRole("button", { name: "在订阅页查看这位画师" }), heart()]) {
      fireEvent.pointerEnter(target);
      fireEvent.mouseEnter(target);
      act(() => target.focus());
    }
    show({ imageId: "other" });
    await act(async () => {});
    expect(filled()).toBe(false);
    expect(asked(fake)).toBe(0);
  });

  it("点心形才查：还没收藏就先确认收成公开，写完变实心；会话里记得，换张图回来不再查", async () => {
    const { fake, show } = start(work("42"));
    fireEvent.click(heart());
    fireEvent.click(await screen.findByRole("button", { name: "在 pixiv 公开收藏" }));
    await waitFor(() => expect(filled()).toBe(true));
    expect(fake.calls("subscription_set_bookmark").map((call) => call.args)).toEqual([
      { illustId: "42", on: true, private: false, ownerUserId: account.userId },
    ]);
    show({ imageId: "other" });
    show({});
    expect(filled()).toBe(true);
    expect(fake.calls("subscription_work")).toHaveLength(1);
  });

  it("查到已经收藏过的只把心形填实，不当成要取消；再点才取消，带撤销", async () => {
    const { fake } = start(work("42", { bookmarked: true }));
    fireEvent.click(heart());
    await waitFor(() => expect(filled()).toBe(true));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(fake.calls("subscription_set_bookmark")).toHaveLength(0);
    fireEvent.click(heart());
    await screen.findByText("已取消 pixiv 收藏");
    expect(filled()).toBe(false);
    expect(fake.calls("subscription_set_bookmark")[0].args).toMatchObject({ illustId: "42", on: false });
    // 查作品时 pixiv 不说原来是公开还是非公开：撤销收成非公开并说明，不把非公开的变成公开。
    fireEvent.click(screen.getByRole("button", { name: "撤销" }));
    await screen.findByText("已在 pixiv 非公开收藏");
    expect(filled()).toBe(true);
    expect(fake.calls("subscription_set_bookmark")[1].args).toMatchObject({ on: true, private: true });
  });

  it("这次会话里公开收藏的，换张图回来取消再撤销，还是公开", async () => {
    const { fake, show } = start(work("42"));
    fireEvent.click(heart());
    fireEvent.click(await screen.findByRole("button", { name: "在 pixiv 公开收藏" }));
    await waitFor(() => expect(filled()).toBe(true));
    show({ imageId: "other" });
    fireEvent.click(heart());
    fireEvent.click(await screen.findByRole("button", { name: "撤销" }));
    await waitFor(() => expect(filled()).toBe(true));
    expect(fake.calls("subscription_set_bookmark").map((call) => call.args.private)).toEqual([false, false, false]);
    expect(screen.queryByText("已在 pixiv 非公开收藏")).toBeNull();
  });

  it("换到同一作品的另一张图重新收藏后，旧撤销不再写入", async () => {
    const { fake, show } = start(work("42", { bookmarked: true }));
    fireEvent.click(heart());
    await waitFor(() => expect(filled()).toBe(true));
    fireEvent.click(heart());
    const undo = await screen.findByRole("button", { name: "撤销" });
    show({ imageId: "other" });
    fireEvent.click(heart());
    fireEvent.click(await screen.findByRole("button", { name: "在 pixiv 公开收藏" }));
    await waitFor(() => expect(filled()).toBe(true));
    fireEvent.click(undo);
    expect(fake.calls("subscription_set_bookmark").map((call) => call.args.on)).toEqual([false, true]);
  });

  it.each([{ safe: true }, { status: status({ login: { state: "expired", account } }) }])(
    "安全模式或登录状态往返后旧撤销失效 %o",
    async (change) => {
      const { fake, show } = start(work("42", { bookmarked: true }));
      fireEvent.click(heart());
      await waitFor(() => expect(filled()).toBe(true));
      fireEvent.click(heart());
      const undo = await screen.findByRole("button", { name: "撤销" });
      show(change);
      show({});
      fireEvent.click(undo);
      expect(fake.calls("subscription_set_bookmark")).toHaveLength(1);
    },
  );

  it("换账号后不执行上一账号的撤销", async () => {
    const { fake, show } = start(work("42", { bookmarked: true }));
    fireEvent.click(heart());
    await waitFor(() => expect(filled()).toBe(true));
    fireEvent.click(heart());
    const undo = await screen.findByRole("button", { name: "撤销" });
    show({ status: status({ login: { state: "loggedIn", account: { ...account, userId: "2" } } }) });
    fireEvent.click(undo);
    expect(fake.calls("subscription_set_bookmark")).toHaveLength(1);
  });

  it("R-18 作品收成非公开；取消确认就什么都不写", async () => {
    const { fake } = start(work("42", { explicit: true }));
    fireEvent.click(heart());
    fireEvent.click(await screen.findByRole("button", { name: "取消" }));
    expect(asked(fake)).toBe(1);
    fireEvent.click(heart());
    fireEvent.click(await screen.findByRole("button", { name: "在 pixiv 非公开收藏" }));
    await waitFor(() => expect(filled()).toBe(true));
    expect(fake.calls("subscription_set_bookmark")[0].args).toMatchObject({ on: true, private: true });
    expect(fake.calls("subscription_work")).toHaveLength(1);
  });

  it("写入失败时心形退回去并说明", async () => {
    const { fake } = start(work("42"));
    fake.on("subscription_set_bookmark", () => Promise.reject(network));
    fireEvent.click(heart());
    fireEvent.click(await screen.findByRole("button", { name: "在 pixiv 公开收藏" }));
    await screen.findByText(/无法.*收藏.*无法连接 pixiv/);
    expect(filled()).toBe(false);
  });

  it("详情正在重读时，填实的心形也点不动", async () => {
    const { fake, show } = start(work("42", { bookmarked: true }));
    fireEvent.click(heart());
    await waitFor(() => expect(filled()).toBe(true));
    show({ ready: false });
    fireEvent.click(heart());
    await act(async () => {});
    expect(filled()).toBe(true);
    expect(fake.calls("subscription_set_bookmark")).toHaveLength(0);
  });

  it("换图前查的结果晚到，不盖掉后来写成的收藏", async () => {
    const reads: ((found: PixivWork) => void)[] = [];
    const { fake, show } = start(() => new Promise((done) => reads.push(done)));
    fireEvent.click(heart());
    show({ imageId: "other" });
    fireEvent.click(heart());
    await act(async () => reads[1](work("42")));
    fireEvent.click(await screen.findByRole("button", { name: "在 pixiv 公开收藏" }));
    await waitFor(() => expect(filled()).toBe(true));
    await act(async () => reads[0](work("42")));
    show({});
    expect(filled()).toBe(true);
    expect(fake.calls("subscription_work")).toHaveLength(2);
  });

  it("查作品的途中取消了收藏，晚到的旧状态不把心形填回去", async () => {
    const { fake, show } = start(work("42", { bookmarked: true }));
    fireEvent.click(heart());
    await waitFor(() => expect(filled()).toBe(true));
    let finish!: (found: PixivWork) => void;
    fake.on("subscription_work", () => new Promise<PixivWork>((done) => (finish = done)));
    fireEvent.click(workButton());
    fireEvent.click(heart());
    await screen.findByText("已取消 pixiv 收藏");
    await act(async () => finish(work("42", { bookmarked: true })));
    show({ imageId: "other" });
    expect(filled()).toBe(false);
  });

  it("换了账号就忘掉查过的收藏", async () => {
    const { show } = start(work("42", { bookmarked: true }));
    fireEvent.click(heart());
    await waitFor(() => expect(filled()).toBe(true));
    show({ status: status({ login: { state: "loggedIn", account: { ...account, userId: "2" } } }) });
    expect(filled()).toBe(false);
  });

  it("取消收藏期间切换安全模式，同账号仍记住成功回执，不再提供旧撤销", async () => {
    const { fake, show } = start(work("42", { bookmarked: true }));
    const pending = Promise.withResolvers<null>();
    fake.on("subscription_set_bookmark", () => pending.promise);
    fireEvent.click(heart());
    await waitFor(() => expect(filled()).toBe(true));
    fireEvent.click(heart());
    show({ safe: true });
    await act(async () => pending.resolve(null));
    expect(filled()).toBe(false);
    expect(screen.queryByRole("button", { name: "撤销" })).toBeNull();
    fireEvent.click(heart());
    expect(await screen.findByRole("button", { name: "在 pixiv 公开收藏" })).toBeTruthy();
    expect(fake.calls("subscription_set_bookmark")).toHaveLength(1);
  });

  it("上一个账号晚写成的收藏，不改这个账号正在查的结果", async () => {
    const { fake, show } = start(work("42"));
    let wrote = () => {};
    let found = (_: PixivWork) => {};
    fake.on("subscription_set_bookmark", () => new Promise<null>((resolve) => (wrote = () => resolve(null))));
    fireEvent.click(heart());
    fireEvent.click(await screen.findByRole("button", { name: "在 pixiv 公开收藏" }));
    show({ status: status({ login: { state: "loggedIn", account: { ...account, userId: "2" } } }) });
    fake.on("subscription_work", () => new Promise<PixivWork>((resolve) => (found = resolve)));
    fireEvent.click(heart());
    await act(async () => wrote());
    await act(async () => found(work("42")));
    // 这个账号没收藏：接着确认要不要收藏，取消后心形还是空的。
    expect(screen.getByRole("button", { name: "在 pixiv 公开收藏" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "取消" }));
    expect(filled()).toBe(false);
  });
});

describe("在软件里打开", () => {
  it("“pixiv 作品”查到作品后去订阅页打开它；连点只查一次", async () => {
    let finish!: (found: PixivWork) => void;
    const { fake } = start(() => new Promise((done) => (finish = done)));
    fireEvent.click(workButton());
    fireEvent.click(workButton());
    expect(workButton().getAttribute("aria-busy")).toBe("true");
    await act(async () => finish(work("42")));
    expect(navigate.mock.calls).toEqual([["subscriptions"]]);
    expect(fake.calls("subscription_work")).toHaveLength(1);
  });

  it("等结果时换了图，旧结果不跳过去", async () => {
    let finish!: (found: PixivWork) => void;
    const { show } = start(() => new Promise((done) => (finish = done)));
    fireEvent.click(workButton());
    show({ imageId: "other" });
    await act(async () => finish(work("42")));
    expect(navigate).not.toHaveBeenCalled();
  });
});

describe("去不成的时候", () => {
  it("没有启用订阅：只留作品和浏览器；点了说明，能去设置，不联网", async () => {
    const { fake } = start(work("42"), { status: status({ enabled: false }) });
    expect(screen.queryByText("画师页")).toBeNull();
    expect(screen.queryByRole("button", { name: /pixiv 收藏$/ })).toBeNull();
    fireEvent.click(workButton());
    expect(message()).toBe("启用订阅后可以在这里看");
    fireEvent.click(screen.getByRole("button", { name: "去设置" }));
    expect(settings).toHaveBeenCalledOnce();
    expect(outside()).toEqual([URL, URL]);
    expect(asked(fake)).toBe(0);
  });

  it.each<[string, SubscriptionStatus["login"], string]>([
    ["没有登录", { state: "loggedOut" }, "登录 pixiv 后可以在这里看"],
    ["登录过期", { state: "expired", account }, "pixiv 登录已失效"],
  ])("%s：说明并给去登录，不联网", async (_, login, text) => {
    const { fake } = start(work("42"), { status: status({ login }) });
    for (const button of [workButton(), heart()]) {
      fireEvent.click(button);
      expect(message()).toBe(text);
    }
    fireEvent.click(screen.getByRole("button", { name: "去登录" }));
    expect(navigate).toHaveBeenCalledWith("subscriptions");
    expect(outside()).toEqual([URL, URL]);
    expect(asked(fake)).toBe(0);
  });

  it("联网时才发现登录过期，也一样说明", async () => {
    start(() => Promise.reject({ code: "subscriptionSource", reason: { code: "loginExpired" } }));
    fireEvent.click(workButton());
    await screen.findByText("pixiv 登录已失效");
    expect(navigate).not.toHaveBeenCalled();
  });

  it("安全模式开着：R-18 作品不打开、不显示收藏状态，说法和找不到作品一样", async () => {
    start(work("42", { explicit: true, bookmarked: true }), { safe: true });
    for (const button of [workButton(), heart()]) {
      fireEvent.click(button);
      await waitFor(() => expect(message()).toBe("无法查看这件作品"));
      await waitFor(() => expect(button.getAttribute("aria-busy")).toBe("false"));
    }
    expect(filled()).toBe(false);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(navigate).not.toHaveBeenCalled();
    expect(document.body.textContent).not.toContain("作品42");
  });

  it("先查过 R-18 作品再开安全模式，心形立刻不再填实", async () => {
    const { show } = start(work("42", { explicit: true, bookmarked: true }));
    fireEvent.click(heart());
    await waitFor(() => expect(filled()).toBe(true));
    show({ safe: true });
    expect(filled()).toBe(false);
  });

  it("作品已经删除：说明，浏览器入口还在", async () => {
    start(null);
    fireEvent.click(workButton());
    await screen.findByText("无法查看这件作品");
    expect(screen.queryByRole("button", { name: "重试" })).toBeNull();
    expect(outside()).toEqual([URL, URL]);
  });

  it("断网：说明原因，原处重试刚才那一步", async () => {
    const { fake } = start(() => Promise.reject(network));
    fireEvent.click(heart());
    await screen.findByText("无法连接 pixiv");
    expect(outside()).toEqual([URL, URL]);
    fake.on("subscription_work", work("42", { bookmarked: true }));
    fireEvent.click(screen.getByRole("button", { name: "重试" }));
    await waitFor(() => expect(filled()).toBe(true));
    expect(message()).toBeUndefined();
  });

  it("还没读到订阅状态，或来源已经不在这张卡片上：只留浏览器", () => {
    const { show } = start(work("42"), { status: null });
    const only = () => {
      expect(screen.queryAllByRole("button")).toHaveLength(0);
      expect(screen.getByRole("link").textContent).toBe("pixiv.net");
      expect(screen.getByRole("link").getAttribute("href")).toBe(URL);
    };
    only();
    show({ sources: [] });
    only();
  });
});

describe("正在换到订阅页", () => {
  const page = (section: "browse" | "captures" | "subscriptions", entering: boolean) => (
    <ArtistJump
      section={section}
      entering={entering}
      generation={0}
      navigate={navigate}
      onOpenSettings={settings}
      safe={false}
      status={status()}
    >
      <ArtistOrigin value={{ cardId: "c", viewKey: "v", current: () => true }}>
        <PixivSource libraryId="L1" imageId="img" expectedWorkId="42" url={URL} ready />
      </ArtistOrigin>
    </ArtistJump>
  );
  const typed = () =>
    fakeBackend.typed({
      subscription_work: work("42"),
      subscription_resolve_image_artist: { userId: "9", name: "画师" },
      subscription_set_bookmark: null,
    });

  it("来源行还看得见的那一小段里原样留着，按了也不再查；换完就只剩浏览器链接", async () => {
    const fake = typed();
    const { rerender } = render(page("browse", false));
    rerender(page("subscriptions", true));
    fireEvent.click(workButton());
    fireEvent.click(heart());
    await act(async () => {});
    expect(asked(fake)).toBe(0);
    rerender(page("subscriptions", false));
    expect(screen.queryByRole("button", { name: "在订阅页查看这件作品" })).toBeNull();
  });

  it("从截图侧栏去订阅页时，来源行不会忽然多出按钮", () => {
    typed();
    const { rerender } = render(page("browse", false));
    rerender(page("captures", false));
    rerender(page("subscriptions", true));
    expect(screen.queryByRole("button", { name: "在订阅页查看这件作品" })).toBeNull();
  });
});
