import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useEffect, useState } from "react";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { mockConvertFileSrc } from "@tauri-apps/api/mocks";
import type { Subscription } from "../bindings/Subscription";
import type { SubscriptionStatus } from "../bindings/SubscriptionStatus";
import { SaveDestinationProvider } from "../library/SaveDestination";
import { subscriptions as listSubscriptions } from "../ipc/subscriptions";
import { artistSubscriptionsSet } from "../ipc/artistDirectory";
import { ArtistDialog, ArtistSettingsDialog } from "./ArtistDialog";
import { chooseOption } from "../test/select";
import { account, list, NOW, status, subscription } from "./subscriptions.fixtures";
import { fakeBackend } from "../test/backend";
import { PixivHome } from "../pixiv/PixivHome";

// 订阅画师（#369）：添加对话框与收取范围。订阅页（#461）在画师页里打开它们，这里直接挂上。

let fake: ReturnType<typeof fakeBackend.typed>;
/** 让“slow”那次查找回来。 */
let finishSlow = () => {};
const registered = [
  { library: { id: "L1", name: "主图库", root: "C:/lib1" }, unavailable: null },
  { library: { id: "L2", name: "pixiv 画师", root: "C:/lib2" }, unavailable: null },
];

function backend(subs: Subscription[] = list, libraries = registered) {
  mockConvertFileSrc("windows");
  fake = fakeBackend.typed({
    subscriptions: subs,
    create_library_unopened: (args) => {
      const { parent, name } = args as { parent: string; name: string };
      return { id: "L9", name, root: `${parent}/${name}` };
    },
    workspace_directories: {
      status: { revision: "t", libraries },
      registrationOrder: [],
      providers: libraries.map((registration) => ({
        registration,
        sidebar: { all: 0, trash: 0, folders: [] },
        unassigned: 0,
        descendants: {},
      })),
    },
    subscription_find_artist: (args) => {
      const input = (args as { input: string }).input;
      if (input === "slow")
        return new Promise((resolve) => {
          finishSlow = () => resolve({ userId: "1", name: "Slow" });
        });
      if (input.includes("404")) throw { code: "artistNotFound" };
      return { userId: "777", name: "Nanashi" };
    },
    subscription_set_options: () => subs[0],
    subscription_remove: null,
  });
}

const sent = (command: NonNullable<Parameters<typeof fake.calls>[0]>) => fake.calls(command).map((call) => call.args);

/** 画师页里的两个对话框：订阅画师与第一条订阅的收取范围。 */
function Dialogs({ status: s }: { status: SubscriptionStatus }) {
  const [list, setList] = useState<Subscription[] | null>(null);
  const [open, setOpen] = useState<"add" | "settings" | null>(null);
  useEffect(() => {
    void listSubscriptions().then(setList);
  }, []);
  if (!list) return null;
  return (
    <>
      <button type="button" onClick={() => setOpen("add")}>
        打开订阅画师
      </button>
      <button type="button" onClick={() => setOpen("settings")}>
        打开收取范围
      </button>
      {open === "add" && (
        <ArtistDialog
          status={s}
          list={list}
          onClose={() => setOpen(null)}
          onSubscribeArtist={async (artist, subscription) => {
            await artistSubscriptionsSet([{ userId: artist.userId, expected: null, subscription }], false);
          }}
        />
      )}
      {open === "settings" && (
        <ArtistSettingsDialog subscription={list[0]} status={s} onClose={() => setOpen(null)} onSaved={() => {}} />
      )}
    </>
  );
}

function page(s: SubscriptionStatus, safe = false) {
  return render(
    <SaveDestinationProvider safe={safe}>
      <Dialogs status={s} />
    </SaveDestinationProvider>,
  );
}

async function openArtistDialog() {
  fireEvent.click(await screen.findByRole("button", { name: "打开订阅画师" }));
  return screen.findByRole("dialog", { name: "订阅画师" });
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: NOW });
  localStorage.setItem("kinshoko.subscriptions.firstRunSeen", "1");
});
afterEach(async () => {
  vi.useRealTimers();
  localStorage.clear();
});

describe("订阅画师", () => {
  it.each(["L2", "L1"])("手输 ID 时默认选设置里的图库，按最终选择写入 %s", async (libraryId) => {
    backend([]);
    fake.on("subscription_status", () => status());
    fake.on("subscription_browse", () => ({ works: [], next: null }));
    fake.on("save_memory", () => ({
      importDestination: null,
      newLibraryParent: null,
      pixivDestination: { libraryId: "L1", folderId: null },
      subscriptionDestination: { libraryId: "L2", folderId: null },
      captureDestination: null,
    }));
    render(
      <SaveDestinationProvider safe={false}>
        <PixivHome safe={false} />
      </SaveDestinationProvider>,
    );
    fireEvent.click(await screen.findByRole("button", { name: "画师" }));
    const empty = (await screen.findByText("还没有订阅画师")).closest('[role="status"]')!;
    fireEvent.click(within(empty as HTMLElement).getByRole("button", { name: "订阅画师" }));
    const dialog = await screen.findByRole("dialog", { name: "订阅画师" });
    const library = within(dialog).getByRole("combobox", { name: "图库" });
    await waitFor(() => expect(library.getAttribute("data-value")).toBe("L2"));
    if (libraryId === "L1") await chooseOption(library, "主图库");
    fireEvent.change(within(dialog).getByRole("textbox", { name: "画师主页链接或 ID" }), { target: { value: "777" } });
    await within(dialog).findByText("Nanashi");
    expect(library.getAttribute("data-value")).toBe(libraryId);
    fireEvent.click(within(dialog).getByRole("button", { name: "订阅" }));
    await waitFor(() =>
      expect(sent("artist_subscriptions_set")[0]).toMatchObject({
        desired: [{ userId: "777", subscription: { libraryId } }],
      }),
    );
  });

  it("输入主页链接后自动匹配，选最近几张，收进登记最早的可用资料库", async () => {
    backend();
    page(status());
    const dialog = await openArtistDialog();
    const subscribe = within(dialog).getByRole("button", { name: "订阅" }) as HTMLButtonElement;
    expect(subscribe.disabled).toBe(true);
    const input = within(dialog).getByRole("textbox", { name: "画师主页链接或 ID" });
    await waitFor(() => expect(document.activeElement).toBe(input));
    fireEvent.change(input, {
      target: { value: "https://www.pixiv.net/users/777" },
    });
    expect(within(dialog).getByRole("status", { name: "正在查找" })).toBeTruthy();
    expect(await within(dialog).findByText("Nanashi")).toBeTruthy();
    expect(within(dialog).queryByRole("status", { name: "正在查找" })).toBeNull();
    expect(within(dialog).getByText("pixiv ID 777")).toBeTruthy();
    // 默认仅同步新作；改成最近 5 张。
    expect((within(dialog).getByRole("radio", { name: /仅同步新作/ }) as HTMLInputElement).checked).toBe(true);
    fireEvent.change(within(dialog).getByRole("textbox", { name: "最近几张" }), { target: { value: "5" } });
    expect((within(dialog).getByRole("radio", { name: /最近/ }) as HTMLInputElement).checked).toBe(true);
    await waitFor(() => expect(subscribe.disabled).toBe(false));
    fireEvent.click(subscribe);
    await waitFor(() => expect(sent("artist_subscriptions_set")).toHaveLength(1));
    expect(sent("artist_subscriptions_set")[0]).toEqual({
      desired: [
        {
          userId: "777",
          expected: null,
          subscription: {
            name: "Nanashi",
            libraryId: "L1",
            includeExplicit: true,
            includeManga: false,
            backlog: { kind: "recent", count: 5 },
          },
        },
      ],
      safeMode: false,
    });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("旧作的张数是选项外面单独的字段：光标进去就选中“最近的作品”，只留数字，不合范围时不能订阅", async () => {
    backend();
    page(status());
    const dialog = await openArtistDialog();
    fireEvent.change(within(dialog).getByRole("textbox", { name: "画师主页链接或 ID" }), { target: { value: "777" } });
    await within(dialog).findByText("Nanashi");
    const group = within(dialog).getByRole("radiogroup", { name: "旧作" });
    expect(within(group).queryByRole("textbox")).toBeNull();
    expect(within(group).getAllByRole("radio")).toHaveLength(3);
    const counts = within(dialog).getAllByRole("textbox", { name: "最近几张" });
    expect(counts).toHaveLength(1);
    const count = counts[0] as HTMLInputElement;
    const recent = within(group).getByRole("radio", { name: "最近的作品" }) as HTMLInputElement;
    expect(recent.checked).toBe(false);
    fireEvent.focus(count);
    expect(recent.checked).toBe(true);

    const subscribe = within(dialog).getByRole("button", { name: "订阅" }) as HTMLButtonElement;
    fireEvent.change(count, { target: { value: "1a2" } });
    expect(count.value).toBe("12");
    expect(count.getAttribute("aria-invalid")).toBeNull();
    expect(subscribe.disabled).toBe(false);
    fireEvent.change(count, { target: { value: "1001" } });
    expect(count.getAttribute("aria-invalid")).toBe("true");
    expect(subscribe.disabled).toBe(true);
    fireEvent.click(within(group).getByRole("radio", { name: "全部" }));
    expect(count.getAttribute("aria-invalid")).toBeNull();
    expect(subscribe.disabled).toBe(false);
  });

  it("找不到画师时在输入框下说明；已订阅的画师不能再订阅", async () => {
    backend();
    page(status());
    const dialog = await openArtistDialog();
    const input = within(dialog).getByRole("textbox", { name: "画师主页链接或 ID" });
    fireEvent.change(input, { target: { value: "404" } });
    expect((await within(dialog).findByRole("alert")).textContent).toBe("未找到这位画师");
    // 查失败了按回车重查。
    fireEvent.submit(input);
    await waitFor(() => expect(sent("subscription_find_artist")).toHaveLength(2));
    cleanup();

    backend([subscription("777", "Nanashi")]);
    page(status());
    const again = await openArtistDialog();
    fireEvent.change(within(again).getByRole("textbox", { name: "画师主页链接或 ID" }), { target: { value: "777" } });
    expect(await within(again).findByText("已经订阅了这位画师")).toBeTruthy();
    expect((within(again).getByRole("button", { name: "订阅" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("旧名单里的 010 与查到的 10 视为同一位已订阅画师", async () => {
    backend([subscription("s-old", "Nanashi", { target: { kind: "pixivArtist", userId: "010" } })]);
    fake.on("subscription_find_artist", () => ({ userId: "10", name: "Nanashi" }));
    page(status());
    const dialog = await openArtistDialog();
    fireEvent.change(within(dialog).getByRole("textbox", { name: "画师主页链接或 ID" }), { target: { value: "10" } });
    expect(await within(dialog).findByText("已经订阅了这位画师")).toBeTruthy();
    expect((within(dialog).getByRole("button", { name: "订阅" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("查找期间改了输入，晚到的结果不算", async () => {
    backend();
    page(status());
    const dialog = await openArtistDialog();
    const input = within(dialog).getByRole("textbox", { name: "画师主页链接或 ID" });
    fireEvent.change(input, { target: { value: "slow" } });
    await waitFor(() => expect(sent("subscription_find_artist")).toHaveLength(1));
    fireEvent.change(input, { target: { value: "777" } });
    finishSlow();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(within(dialog).queryByText("Slow")).toBeNull();
    expect((within(dialog).getByRole("button", { name: "订阅" }) as HTMLButtonElement).disabled).toBe(true);
    expect(await within(dialog).findByText("Nanashi")).toBeTruthy();
  });

  it("连续输入时只查停下来时的内容；清空后不查", async () => {
    backend();
    page(status());
    const dialog = await openArtistDialog();
    const input = within(dialog).getByRole("textbox", { name: "画师主页链接或 ID" });
    fireEvent.change(input, { target: { value: "7" } });
    fireEvent.change(input, { target: { value: "77" } });
    fireEvent.change(input, { target: { value: "777" } });
    expect(await within(dialog).findByText("Nanashi")).toBeTruthy();
    expect(sent("subscription_find_artist")).toEqual([{ input: "777" }]);

    fireEvent.change(input, { target: { value: "" } });
    expect(within(dialog).queryByText("Nanashi")).toBeNull();
    expect(within(dialog).queryByRole("status", { name: "正在查找" })).toBeNull();
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(sent("subscription_find_artist")).toHaveLength(1);
  });

  it("登录着时有 R-18（安全模式开着也有）；不登录（登录失效）时不出现", async () => {
    backend();
    page(status());
    let dialog = await openArtistDialog();
    expect(within(dialog).getByRole("switch", { name: "R-18 作品" })).toBeTruthy();
    cleanup();

    backend();
    page(status({ login: { state: "expired", account } }));
    dialog = await openArtistDialog();
    expect(within(dialog).queryByText(/R-18/)).toBeNull();
    cleanup();

    backend();
    page(status({ login: { state: "loggedIn", account: { ...account, explicitAllowed: false, avatar: "" } } }));
    dialog = await openArtistDialog();
    expect(within(dialog).queryByText(/R-18/)).toBeNull();
    cleanup();

    // 安全模式只防社死：选项照常出现，R-18 的图才不上屏。
    backend();
    page(status(), true);
    dialog = await openArtistDialog();
    expect(within(dialog).getByRole("switch", { name: "R-18 作品" })).toBeTruthy();
  });

  it("收取范围只改漫画与 R-18", async () => {
    backend();
    page(status());
    fireEvent.click(await screen.findByRole("button", { name: "打开收取范围" }));
    const settings = await screen.findByRole("dialog", { name: "订阅设置" });
    expect(within(settings).queryByText("旧作")).toBeNull();
    fireEvent.click(within(settings).getByRole("switch", { name: "R-18 作品" }));
    fireEvent.click(within(settings).getByRole("button", { name: "保存" }));
    await waitFor(() =>
      expect(sent("subscription_set_options")).toEqual([
        { id: "s1", includeExplicit: false, includeManga: false, top: null },
      ]),
    );
  });

  it("图库下拉里就地新建图库：叠一层对话框，建好后回来选中它，已填的都在，不切换主窗口（#442）", async () => {
    backend();
    page(status());
    const dialog = await openArtistDialog();
    fireEvent.change(within(dialog).getByRole("textbox", { name: "画师主页链接或 ID" }), { target: { value: "777" } });
    expect(await within(dialog).findByText("Nanashi")).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("radio", { name: /全部/ }));

    await chooseOption(within(dialog).getByRole("combobox", { name: "图库" }), "新建图库…");
    const create = await screen.findByRole("dialog", { name: "新建图库" });
    fireEvent.change(within(create).getByLabelText("图库名称"), { target: { value: "画师新作" } });
    window.__KINSHOKO_TEST_PICKS__ = ["D:/参考"];
    fireEvent.click(within(create).getByRole("button", { name: /^(选择|更换)存放位置$/ }));
    expect(await within(create).findByText("D:/参考\\画师新作")).toBeTruthy();
    fireEvent.click(within(create).getByRole("button", { name: "新建图库" }));

    await waitFor(() => expect(screen.queryByRole("dialog", { name: "新建图库" })).toBeNull());
    expect(sent("create_library_unopened")).toEqual([{ parent: "D:/参考", name: "画师新作" }]);
    expect(sent("create_library")).toEqual([]);
    expect(sent("remember_new_library_parent")).toEqual([{ parent: "D:/参考" }]);
    expect(screen.getByRole("dialog", { name: "订阅画师" })).toBe(dialog);
    expect(within(dialog).getByText("Nanashi")).toBeTruthy();
    expect((within(dialog).getByRole("radio", { name: /全部/ }) as HTMLInputElement).checked).toBe(true);
    expect(within(dialog).getByRole("combobox", { name: "图库" }).textContent).toContain("画师新作");

    fireEvent.click(within(dialog).getByRole("button", { name: "订阅" }));
    await waitFor(() => expect(sent("artist_subscriptions_set")).toHaveLength(1));
    expect(sent("artist_subscriptions_set")[0]).toMatchObject({
      desired: [{ subscription: { libraryId: "L9", backlog: { kind: "all" } } }],
    });
  });

  it("取消就地新建时图库下拉回到原来的选项", async () => {
    backend();
    page(status());
    const dialog = await openArtistDialog();
    const library = within(dialog).getByRole("combobox", { name: "图库" });
    await chooseOption(library, "pixiv 画师");
    await chooseOption(library, "新建图库…");
    const create = await screen.findByRole("dialog", { name: "新建图库" });
    fireEvent.click(within(create).getByRole("button", { name: "取消" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "新建图库" })).toBeNull());
    expect(screen.getByRole("dialog", { name: "订阅画师" })).toBeTruthy();
    expect(library.getAttribute("data-value")).toBe("L2");
    expect(sent("create_library_unopened")).toEqual([]);
  });

  it("一个图库都没有时，在订阅对话框里新建图库后能订阅", async () => {
    backend(list, []);
    page(status());
    const dialog = await openArtistDialog();
    fireEvent.change(within(dialog).getByRole("textbox", { name: "画师主页链接或 ID" }), { target: { value: "777" } });
    expect(await within(dialog).findByText("Nanashi")).toBeTruthy();
    const subscribe = within(dialog).getByRole("button", { name: "订阅" }) as HTMLButtonElement;
    expect(subscribe.disabled).toBe(true);

    await chooseOption(within(dialog).getByRole("combobox", { name: "图库" }), "新建图库…");
    const create = await screen.findByRole("dialog", { name: "新建图库" });
    window.__KINSHOKO_TEST_PICKS__ = ["D:/参考"];
    fireEvent.click(within(create).getByRole("button", { name: /^(选择|更换)存放位置$/ }));
    await within(create).findByText("D:/参考\\我的参考");
    fireEvent.click(within(create).getByRole("button", { name: "新建图库" }));
    await waitFor(() => expect(subscribe.disabled).toBe(false));
    fireEvent.click(subscribe);
    await waitFor(() =>
      expect(sent("artist_subscriptions_set")[0]).toMatchObject({ desired: [{ subscription: { libraryId: "L9" } }] }),
    );
  });
});
