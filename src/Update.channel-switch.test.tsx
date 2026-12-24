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
 * 主窗口启动后自动检查，已经通知旧版本；只有 `state-changed` 挂不上，命令都正常。假后端照 `updater/flow.rs`：换通道先作废旧结果
 * 再通知；安装只领取此刻查到的、版本与请求相同的对象。不会真的下载，`installed` 记下领取了哪个版本。
 */
async function missedNotices(options: { check?: () => Promise<UpdateStatus>; early?: boolean } = {}) {
  let status: UpdateStatus = { state: "unchecked" };
  let checks = 0;
  let read: () => UpdateStatus | Promise<UpdateStatus> = () => status;
  const installed: string[] = [];
  let failInstall!: (reason: unknown) => void;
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
      if (status.state !== "available" || status.version !== version)
        return Promise.reject({ code: "updateNotPending" });
      installed.push(status.version);
      return new Promise<null>((_, reject) => {
        failInstall = reject;
      });
    },
  });
  const gate = rejectStateListen({ early: options.early });
  const view = render(<UpdateNotice />);
  await screen.findByText(`Kinshoko ${OLD} 可以更新`);
  return {
    fake,
    installed,
    attempts: gate.attempts,
    changeChannel,
    failInstall: () => act(async () => failInstall({ code: "updateInstallFailed" })),
    find: (version: string) => {
      status = available(version);
    },
    readWith: (next: typeof read) => {
      read = next;
    },
    /** 在真实的设置页里换到测试版，等开始重新检查。 */
    switchInSettings: async () => {
      view.rerender(
        <>
          <UpdateNotice />
          <SettingsPanel initialTab="update" />
        </>,
      );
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
    const app = await missedNotices();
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
    const app = await missedNotices({ check: () => new Promise(() => {}) });
    await app.switchInSettings();
    await gone(/可以更新/);
  });

  it("检查途中监听恢复：查到后通知与安装的都是新版本", async () => {
    let found!: (status: UpdateStatus) => void;
    const app = await missedNotices({ check: () => new Promise((resolve) => (found = resolve)) });
    await app.switchInSettings();
    await app.recover();
    await gone(/可以更新/);
    await act(async () => found(available(NEW)));
    expect(await toast().findByText(`Kinshoko ${NEW} 可以更新`)).toBeTruthy();
    press("安装并重启");
    await waitFor(() => expect(app.installed).toEqual([NEW]));
  });

  it("旧版本安装失败后留着的“重试”也撤掉，不会装成新通道的版本", async () => {
    const app = await missedNotices();
    press("安装并重启");
    await toast().findByText(`正在更新到 ${OLD}`);
    await app.failInstall();
    await toast().findByRole("button", { name: "重试" });
    await app.switchInSettings();
    expect(await toast().findByText(`Kinshoko ${NEW} 可以更新`)).toBeTruthy();
    expect(toast().queryByRole("button", { name: "重试" })).toBeNull();
    expect(app.installed).toEqual([OLD]);
  });
});

describe("界面没得知目标已换", () => {
  // 例如恢复程序设置换了通道，两路通知都没收到，后端又查到了别的版本。
  it.each(["安装并重启", "重试"])("点旧版本的“%s”：后端拒绝，不装别的版本，通知改成现在能装的版本", async (action) => {
    const app = await missedNotices();
    if (action === "重试") {
      press("安装并重启");
      await toast().findByText(`正在更新到 ${OLD}`);
      await app.failInstall();
      await toast().findByRole("button", { name: "重试" });
    }
    const before = [...app.installed];
    app.find(NEW);
    press(action);
    expect(await toast().findByText(`Kinshoko ${NEW} 可以更新`)).toBeTruthy();
    expect(app.fake.calls("install_update").at(-1)?.args).toEqual({ version: OLD });
    expect(app.installed).toEqual(before);
    press("安装并重启");
    await waitFor(() => expect(app.installed).toEqual([...before, NEW]));
  });

  it.each([
    ["一直没回来", () => new Promise<UpdateStatus>(() => {})],
    ["失败", () => Promise.reject({ code: "system", detail: "读取失败" })],
  ])("换通道的主题抢在 listen 的 Promise 之前到达，补读%s：仍立即收起旧版本", async (_, read) => {
    const app = await missedNotices({ early: true });
    // 重试的那次已经在后端登记，只是 Promise 还没回来。
    await waitFor(() => expect(app.attempts()).toBe(2), { timeout: 5_000 });
    app.readWith(read);
    await act(() => app.changeChannel());
    await waitFor(() => expect(app.fake.calls("update_status")).toHaveLength(2));
    await gone(/可以更新/);
  });
});
