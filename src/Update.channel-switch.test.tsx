import { describe, expect, it } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { emit } from "@tauri-apps/api/event";
import { UpdateNotice } from "./Update";
import type { UpdateStatus } from "./bindings/UpdateStatus";
import { backend, defaults } from "./settings/SettingsPanel.fixtures";
import { SettingsPanel } from "./settings/SettingsPanel";
import { rejectStateListen } from "./test/rejectStateListen";
import { pushStateChanged } from "./test/stateChanged";

const OLD = "1.0.0";
const NEW = "2.0.0-beta.1";
const available = (version: string): UpdateStatus => ({ state: "available", version, notes: null });

const toast = () => within(screen.getByRole("region", { name: "提示" }));
const press = (name: string) => fireEvent.click(toast().getByRole("button", { name }));
const gone = (text: string | RegExp) => waitFor(() => expect(toast().queryByText(text)).toBeNull());

/**
 * 主窗口启动后自动检查，已经通知旧版本；只有 `state-changed` 挂不上（`healthy` 时也正常），命令都正常。假后端照 `updater/flow.rs`：换通道先作废旧结果
 * 再通知；安装只领取此刻查到的、版本与请求相同的对象。不会真的下载，`installed` 记下领取了哪个版本。
 */
async function noticed(options: { check?: () => Promise<UpdateStatus>; early?: boolean; healthy?: boolean } = {}) {
  let status: UpdateStatus = { state: "unchecked" };
  let checks = 0;
  let read: () => UpdateStatus | Promise<UpdateStatus> = () => status;
  const installed: string[] = [];
  let failInstall!: (reason: unknown) => void;
  let refusal: Promise<void> | null = null;
  const changeChannel = async () => {
    status = { state: "unchecked" };
    await pushStateChanged(["update-channel"]);
    await emit("update-channel-changed");
  };
  const fake = backend({
    update_status: () => read(),
    set_update_channel: async () => {
      await changeChannel();
      return { ...defaults, updateChannel: "beta" };
    },
    check_update: async () => {
      status = ++checks === 1 ? available(OLD) : await (options.check?.() ?? available(NEW));
      return status;
    },
    install_update: ({ version }) => {
      if (status.state !== "available" || status.version !== version) {
        const refuse = () => Promise.reject({ code: "updateNotPending" });
        return refusal === null ? refuse() : refusal.then(refuse);
      }
      installed.push(status.version);
      return new Promise<null>((_, reject) => {
        failInstall = reject;
      });
    },
  });
  const gate = rejectStateListen({ early: options.early });
  if (options.healthy) gate.allow();
  const view = render(<UpdateNotice />);
  await screen.findByText(`Kinshoko ${OLD} 可以更新`);
  const openSettings = () =>
    view.rerender(
      <>
        <UpdateNotice />
        <SettingsPanel initialTab="update" />
      </>,
    );
  return {
    fake,
    installed,
    attempts: gate.attempts,
    changeChannel,
    failInstall: (code = "updateInstallFailed") => act(async () => failInstall({ code })),
    find: (version: string) => {
      status = available(version);
    },
    /** 后端照常立即拒绝，但拒绝的回复等到调用返回的函数才到界面。 */
    holdRefusal: () => {
      let release!: () => void;
      refusal = new Promise((resolve) => (release = resolve));
      return () => act(async () => release());
    },
    readWith: (next: typeof read) => {
      read = next;
    },
    openSettings,
    /** 在真实的设置页里点“检查更新”，等检查结束后关掉设置。 */
    recheck: async () => {
      openSettings();
      const checks = fake.calls("check_update").length;
      const button = await screen.findByRole("button", { name: "检查更新" });
      fireEvent.click(button);
      await waitFor(() => expect(fake.calls("check_update")).toHaveLength(checks + 1));
      await waitFor(() => expect(button.hasAttribute("disabled")).toBe(false));
      view.rerender(<UpdateNotice />);
    },
    /** 在真实的设置页里换到测试版，等开始重新检查。 */
    switchInSettings: async () => {
      openSettings();
      fireEvent.click(await screen.findByRole("radio", { name: "测试版" }));
      await waitFor(() => expect(fake.calls("check_update")).toHaveLength(2));
    },
    closeSettings: () => view.rerender(<UpdateNotice />),
    recover: async () => {
      const reads = fake.calls("update_status").length;
      gate.allow();
      await waitFor(() => expect(fake.calls("update_status").length).toBeGreaterThan(reads), { timeout: 5_000 });
      await act(async () => {});
    },
  };
}

describe("只有 state-changed 挂不上时换更新通道", () => {
  it("查到新版本后关闭设置：通知换成新版本，装的就是它，恢复后安装进度还在", async () => {
    const app = await noticed();
    await app.switchInSettings();
    await screen.findByText(`可以更新到 ${NEW}`);
    app.closeSettings();
    expect(await toast().findByText(`Kinshoko ${NEW} 可以更新`)).toBeTruthy();
    expect(toast().queryByText(`Kinshoko ${OLD} 可以更新`)).toBeNull();
    press("安装并重启");
    expect(await toast().findByText(`正在更新到 ${NEW}`)).toBeTruthy();
    expect(app.installed).toEqual([NEW]);
    await app.recover();
    expect(toast().getByText(`正在更新到 ${NEW}`)).toBeTruthy();
  });

  it("保存成功就收起旧版本，不等检查回来", async () => {
    const app = await noticed({ check: () => new Promise(() => {}) });
    await app.switchInSettings();
    await gone(/可以更新/);
  });

  it("检查途中监听恢复：查到后通知与安装的都是新版本", async () => {
    let found!: (status: UpdateStatus) => void;
    const app = await noticed({ check: () => new Promise((resolve) => (found = resolve)) });
    await app.switchInSettings();
    await app.recover();
    await gone(/可以更新/);
    await act(async () => found(available(NEW)));
    expect(await toast().findByText(`Kinshoko ${NEW} 可以更新`)).toBeTruthy();
    press("安装并重启");
    await waitFor(() => expect(app.installed).toEqual([NEW]));
  });

  it("旧版本真的在安装：换通道后进度留着；随后失败，原因留到关掉，再通知新版本", async () => {
    let found!: (status: UpdateStatus) => void;
    const app = await noticed({ check: () => new Promise((resolve) => (found = resolve)) });
    press("安装并重启");
    await toast().findByText(`正在更新到 ${OLD}`);
    await app.switchInSettings();
    expect(toast().getByText(`正在更新到 ${OLD}`)).toBeTruthy();
    // 新通道还没查完，安装先失败。
    await app.failInstall();
    expect(await toast().findByText("下载或安装更新失败，请稍后重试。")).toBeTruthy();
    expect(toast().queryByRole("button", { name: "重试" })).toBeNull();
    await act(async () => found(available(NEW)));
    expect(toast().getByText("下载或安装更新失败，请稍后重试。")).toBeTruthy();
    expect(toast().queryByRole("button", { name: "重试" })).toBeNull();
    fireEvent.click(toast().getByRole("button", { name: "知道了", hidden: true }));
    expect(await toast().findByText(`Kinshoko ${NEW} 可以更新`)).toBeTruthy();
    expect(app.installed).toEqual([OLD]);
  });

  it("旧版本的安装被拒绝、状态一直没读回来：换通道后不留进度，查到后通知新版本", async () => {
    let found!: (status: UpdateStatus) => void;
    const app = await noticed({ check: () => new Promise((resolve) => (found = resolve)) });
    app.find(NEW);
    app.readWith(() => new Promise(() => {}));
    press("安装并重启");
    await waitFor(() => expect(app.fake.calls("install_update")).toHaveLength(1));
    await app.switchInSettings();
    await gone(/正在更新到/);
    await act(async () => found(available(NEW)));
    expect(await toast().findByText(`Kinshoko ${NEW} 可以更新`)).toBeTruthy();
    expect(app.installed).toEqual([]);
  });

  it("旧版本安装失败后留着的“重试”也撤掉，不会装成新通道的版本", async () => {
    const app = await noticed();
    press("安装并重启");
    await toast().findByText(`正在更新到 ${OLD}`);
    await app.failInstall();
    await toast().findByRole("button", { name: "重试" });
    await app.switchInSettings();
    await screen.findByText(`可以更新到 ${NEW}`);
    expect(toast().queryByRole("button", { name: "重试" })).toBeNull();
    fireEvent.click(toast().getByRole("button", { name: "知道了", hidden: true }));
    expect(await toast().findByText(`Kinshoko ${NEW} 可以更新`)).toBeTruthy();
    expect(app.installed).toEqual([OLD]);
  });
});

describe("监听正常", () => {
  it("换通道：立即换成新版本的通知，更新状态只重读一次", async () => {
    const app = await noticed({ healthy: true });
    const reads = app.fake.calls("update_status").length;
    await app.switchInSettings();
    expect(await toast().findByText(`Kinshoko ${NEW} 可以更新`)).toBeTruthy();
    expect(toast().queryByText(`Kinshoko ${OLD} 可以更新`)).toBeNull();
    expect(app.fake.calls("update_status")).toHaveLength(reads + 1);
  });

  it.each([
    ["一直没回来", () => new Promise<UpdateStatus>(() => {})],
    ["失败", () => Promise.reject({ code: "system", detail: "读取失败" })],
  ])("失败原因还在时换了通道，状态重读%s：不通知旧通道查到的版本", async (_, read) => {
    const app = await noticed({ healthy: true });
    press("安装并重启");
    await toast().findByText(`正在更新到 ${OLD}`);
    await app.recheck();
    await app.failInstall();
    await toast().findByText("更新失败");
    app.readWith(read);
    await act(() => app.changeChannel());
    await gone("更新失败");
    await act(async () => {});
    expect(toast().queryByText(/可以更新/)).toBeNull();
  });

  it.each([
    { closed: false, shown: 1 },
    { closed: true, shown: 0 },
  ])("检查失败后又查到同一版本：画师关过通知（$closed）时才不再通知", async ({ closed, shown }) => {
    const results = [{ state: "failed", message: { code: "updateCheckFailed" } }, available(OLD)] as UpdateStatus[];
    const app = await noticed({ healthy: true, check: async () => results.shift()! });
    if (closed) {
      fireEvent.click(toast().getByRole("button", { name: "关闭提示", hidden: true }));
      await gone(/可以更新/);
    }
    app.openSettings();
    const check = await screen.findByRole("button", { name: "检查更新" });
    fireEvent.click(check);
    // 后端已经没有可安装的版本，旧的安装按钮不留着。
    await screen.findByRole("alert");
    await gone(/可以更新/);
    await waitFor(() => expect(check.hasAttribute("disabled")).toBe(false));
    fireEvent.click(check);
    await screen.findByText(`可以更新到 ${OLD}`);
    expect(toast().queryAllByText(`Kinshoko ${OLD} 可以更新`)).toHaveLength(shown);
  });
});

const CHECK_FAILED: UpdateStatus = { state: "failed", message: { code: "updateCheckFailed" } };

describe("监听正常，安装途中在设置里重新检查，随后安装失败", () => {
  it.each([
    {
      found: "新版本",
      result: available(NEW),
      code: "updateInstallFailed",
      reason: "下载或安装更新失败，请稍后重试。",
    },
    {
      found: "新版本",
      result: available(NEW),
      code: "updateSignatureInvalid",
      reason: "更新包没有通过验证，没有安装。请重新下载或手动更新。",
    },
    {
      found: "检查失败",
      result: CHECK_FAILED,
      code: "updateInstallFailed",
      reason: "下载或安装更新失败，请稍后重试。",
    },
    {
      found: "检查失败",
      result: CHECK_FAILED,
      code: "updateSignatureInvalid",
      reason: "更新包没有通过验证，没有安装。请重新下载或手动更新。",
    },
  ])("$found、$code：失败原因留着，不能重试旧版本，关掉后才通知新版本", async ({ result, code, reason }) => {
    const app = await noticed({ healthy: true, check: async () => result });
    press("安装并重启");
    await toast().findByText(`正在更新到 ${OLD}`);
    await app.recheck();
    // 已领走的安装不受重新检查影响，进度留着。
    expect(toast().getByText(`正在更新到 ${OLD}`)).toBeTruthy();

    await app.failInstall(code);
    expect(await toast().findByText(reason)).toBeTruthy();
    await gone(/正在更新到/);
    expect(toast().getByText("更新失败")).toBeTruthy();
    expect(toast().queryByRole("button", { name: "重试" })).toBeNull();
    expect(toast().queryByText(/可以更新/)).toBeNull();

    fireEvent.click(toast().getByRole("button", { name: "知道了", hidden: true }));
    await gone(reason);
    if (result.state !== "available") return expect(toast().queryByText(/可以更新/)).toBeNull();
    expect(await toast().findByText(`Kinshoko ${NEW} 可以更新`)).toBeTruthy();
    press("安装并重启");
    await waitFor(() => expect(app.installed).toEqual([OLD, NEW]));
  });

  it("失败后才查到新版本：原因留着，“重试”撤掉；又查到原来的版本，“重试”回来", async () => {
    const results = [available(NEW), available(OLD)];
    const app = await noticed({ healthy: true, check: async () => results.shift()! });
    press("安装并重启");
    await toast().findByText(`正在更新到 ${OLD}`);
    await app.failInstall();
    await toast().findByRole("button", { name: "重试" });
    await app.recheck();
    await waitFor(() => expect(toast().queryByRole("button", { name: "重试" })).toBeNull());
    expect(toast().getByText("下载或安装更新失败，请稍后重试。")).toBeTruthy();
    await app.recheck();
    fireEvent.click(await toast().findByRole("button", { name: "重试" }));
    await waitFor(() => expect(app.installed).toEqual([OLD, OLD]));
  });
});

it("设置页点安装时版本已换：拒绝后显示新版本，不留下过期的错误", async () => {
  const app = await noticed({ healthy: true });
  app.openSettings();
  const settings = await screen.findByText(`可以更新到 ${OLD}`);
  app.find(NEW);
  fireEvent.click(within(settings.closest("section")!).getAllByRole("button", { name: "安装并重启" }).at(-1)!);
  expect(await screen.findByText(`可以更新到 ${NEW}`)).toBeTruthy();
  await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
  expect(app.installed).toEqual([]);
});

describe("界面没得知目标已换", () => {
  // 直接把假后端能装的版本换掉，界面收不到任何通知。只模拟“目标已换”这个结果，不模拟它是怎么换的。
  it.each(["安装并重启", "重试"])("点旧版本的“%s”：后端拒绝，不装别的版本，通知改成现在能装的版本", async (action) => {
    const app = await noticed();
    if (action === "重试") {
      press("安装并重启");
      await toast().findByText(`正在更新到 ${OLD}`);
      await app.failInstall();
      await toast().findByRole("button", { name: "重试" });
    }
    const before = [...app.installed];
    app.find(NEW);
    let reread!: () => void;
    app.readWith(() => new Promise((resolve) => (reread = () => resolve(available(NEW)))));
    const reads = app.fake.calls("update_status").length;
    press(action);
    // 没有在安装，不等读回来就撤掉进度。
    await waitFor(() => expect(app.fake.calls("update_status")).toHaveLength(reads + 1));
    await gone(/正在更新到/);
    expect(toast().getByText("更新失败")).toBeTruthy();
    await act(async () => reread());
    expect(await toast().findByText(`Kinshoko ${NEW} 可以更新`)).toBeTruthy();
    expect(app.fake.calls("install_update").at(-1)?.args).toEqual({ version: OLD });
    expect(app.installed).toEqual(before);
    press("安装并重启");
    await waitFor(() => expect(app.installed).toEqual([...before, NEW]));
  });

  const NOT_PENDING = "没有可以安装的更新，请先检查更新。";
  const unreadable = () => Promise.reject({ code: "system", detail: "读取失败" });
  const hanging = () => new Promise<UpdateStatus>(() => {});

  it.each([
    { action: "安装并重启", found: NEW, read: unreadable },
    { action: "安装并重启", found: OLD, read: unreadable },
    { action: "重试", found: NEW, read: unreadable },
    { action: "安装并重启", found: NEW, read: hanging },
    { action: "安装并重启", found: OLD, read: hanging },
    { action: "重试", found: NEW, read: hanging },
  ])(
    "点“$action”被拒绝，状态也读不回来（$read.name）：说明原因、不能重试旧版本，重新检查后通知 $found",
    async ({ action, found, read }) => {
      const app = await noticed({ healthy: true, check: async () => available(found) });
      if (action === "重试") {
        press("安装并重启");
        await toast().findByText(`正在更新到 ${OLD}`);
        await app.failInstall();
        await toast().findByRole("button", { name: "重试" });
      }
      const before = [...app.installed];
      app.find(NEW);
      app.readWith(read);
      press(action);
      expect(await toast().findByText(NOT_PENDING)).toBeTruthy();
      expect(toast().queryByText(/正在更新到/)).toBeNull();
      expect(toast().queryByRole("button", { name: "重试" })).toBeNull();
      expect(toast().queryByRole("button", { name: "安装并重启" })).toBeNull();
      expect(app.installed).toEqual(before);

      await app.recheck();
      expect(await toast().findByText(`Kinshoko ${found} 可以更新`)).toBeTruthy();
      expect(toast().queryByText(NOT_PENDING)).toBeNull();
      press("安装并重启");
      await waitFor(() => expect(app.installed).toEqual([...before, found]));
    },
  );

  describe("重新检查途中点了旧版本的安装，检查结果先回来，拒绝的回复后到", () => {
    const cases = ["通知", "设置"].flatMap((entry) =>
      [unreadable, hanging].flatMap((read) => [NEW, OLD].map((found) => ({ entry, read, found }))),
    );
    it.each(cases)("从$entry 点，状态重读 $read.name：查到的 $found 仍能安装", async ({ entry, read, found }) => {
      let checked!: (status: UpdateStatus) => void;
      const app = await noticed({ healthy: true, check: () => new Promise((resolve) => (checked = resolve)) });
      app.openSettings();
      const section = within((await screen.findByText(`可以更新到 ${OLD}`)).closest("section")!);
      const install = () => fireEvent.click(section.getByRole("button", { name: "安装并重启" }));
      fireEvent.click(section.getByRole("button", { name: "检查更新" }));
      await waitFor(() => expect(app.fake.calls("check_update")).toHaveLength(2));

      // 后端能装的已换成新版本，界面还写着旧版本。
      app.find(NEW);
      const deliverRefusal = app.holdRefusal();
      if (entry === "通知") press("安装并重启");
      else install();
      await waitFor(() => expect(app.fake.calls("install_update")).toHaveLength(1));
      expect(app.fake.calls("install_update")[0]?.args).toEqual({ version: OLD });
      app.readWith(read);
      await act(async () => checked(available(found)));
      await screen.findByText(`可以更新到 ${found}`);

      await deliverRefusal();
      expect(app.installed).toEqual([]);
      expect(screen.getByText(`可以更新到 ${found}`)).toBeTruthy();
      expect(section.queryByRole("alert")).toBeNull();
      expect(await toast().findByText(`Kinshoko ${found} 可以更新`)).toBeTruthy();
      expect(toast().queryByText(/正在更新到|更新失败/)).toBeNull();
      if (entry === "通知") press("安装并重启");
      else install();
      await waitFor(() => expect(app.installed).toEqual([found]));
    });
  });

  it("被拒绝后重新检查到新版本，拒绝时的那次读取才回来：不盖掉检查结果", async () => {
    const app = await noticed({ healthy: true });
    let late!: (status: UpdateStatus) => void;
    app.find(NEW);
    app.readWith(() => new Promise((resolve) => (late = resolve)));
    press("安装并重启");
    await toast().findByText(NOT_PENDING);
    await app.recheck();
    await toast().findByText(`Kinshoko ${NEW} 可以更新`);
    await act(async () => late({ state: "upToDate" }));
    expect(toast().getByText(`Kinshoko ${NEW} 可以更新`)).toBeTruthy();
  });

  it("被拒绝后读到已是最新：原因留到画师关掉，不能重试", async () => {
    const app = await noticed({ healthy: true });
    app.find(NEW);
    app.readWith(() => ({ state: "upToDate" }));
    press("安装并重启");
    expect(await toast().findByText(NOT_PENDING)).toBeTruthy();
    expect(toast().queryByRole("button", { name: "重试" })).toBeNull();
  });

  it.each([
    { found: NEW, read: unreadable },
    { found: OLD, read: unreadable },
    { found: NEW, read: hanging },
  ])(
    "在设置页被拒绝，状态也读不回来（$read.name）：旧版本的安装按钮都撤掉，重新检查后能装 $found",
    async ({ found, read }) => {
      const app = await noticed({ healthy: true, check: async () => available(found) });
      app.openSettings();
      const row = await screen.findByText(`可以更新到 ${OLD}`);
      app.find(NEW);
      app.readWith(read);
      fireEvent.click(within(row.closest("section")!).getAllByRole("button", { name: "安装并重启" }).at(-1)!);
      expect((await screen.findByRole("alert")).textContent).toBe(NOT_PENDING);
      await waitFor(() => expect(screen.queryAllByRole("button", { name: "安装并重启" })).toHaveLength(0));
      expect(app.installed).toEqual([]);

      fireEvent.click(screen.getByRole("button", { name: "检查更新" }));
      expect(await screen.findByText(`可以更新到 ${found}`)).toBeTruthy();
      expect(screen.queryByRole("alert")).toBeNull();
      expect(await toast().findByText(`Kinshoko ${found} 可以更新`)).toBeTruthy();
    },
  );

  it.each([
    ["一直没回来", () => new Promise<UpdateStatus>(() => {})],
    ["失败", () => Promise.reject({ code: "system", detail: "读取失败" })],
  ])("换通道的主题抢在 listen 的 Promise 之前到达，补读%s：仍立即收起旧版本", async (_, read) => {
    const app = await noticed({ early: true });
    // 重试的那次已经在后端登记，只是 Promise 还没回来。
    await waitFor(() => expect(app.attempts()).toBe(2), { timeout: 5_000 });
    app.readWith(read);
    await act(() => app.changeChannel());
    await waitFor(() => expect(app.fake.calls("update_status")).toHaveLength(2));
    await gone(/可以更新/);
  });
});

it.each([available(NEW), { state: "upToDate" } as const])(
  "keeps download progress and failure with the installed version after switching to $state",
  async (result) => {
    const app = await noticed({ healthy: true, check: async () => result });
    app.openSettings();
    const row = (await screen.findByText(`可以更新到 ${OLD}`)).closest("li")!;
    fireEvent.click(within(row).getByRole("button", { name: "安装并重启" }));
    await waitFor(() => expect(app.installed).toEqual([OLD]));
    await app.switchInSettings();
    if (result.state === "available") {
      const next = (await screen.findByText(`可以更新到 ${NEW}`)).closest("li")!;
      expect(next.textContent).not.toContain("正在下载更新…");
      expect(within(next).queryByRole("button")).toBeNull();
    } else {
      await screen.findByText("已是最新");
    }
    const active = screen.getByText(`正在更新到 ${OLD}`).closest("li")!;
    expect(active.textContent).toContain("正在下载更新…");
    await app.failInstall("updateSignatureInvalid");
    expect((await screen.findByText(/更新包没有通过验证/)).textContent).toContain(OLD);
    expect(screen.queryByText(`正在更新到 ${OLD}`)).toBeNull();
    expect(app.installed).toEqual([OLD]);
  },
);
