import { describe, expect, it } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { emit } from "@tauri-apps/api/event";
import { UpdateNotice, UpdateSection } from "./Update";
import type { UpdateStatus } from "./bindings/UpdateStatus";
import { fakeBackend } from "./test/backend";
import { rejectStateListen } from "./test/rejectStateListen";
import { pushStateChanged } from "./test/stateChanged";

/** 发出过的命令名，按先后。 */
const sent = (fake: ReturnType<typeof fakeBackend.typed>) => fake.calls().map((call) => call.command);

it.each(["通知", "设置"])("%s里安装遇到备份或恢复，保留版本并允许重试", async (entry) => {
  const fake = fakeBackend.typed({
    update_status: { state: "available", version: "0.2.0", notes: null },
    install_update: () => Promise.reject({ code: "backupOrRestoreRunning" }),
  });
  render(entry === "通知" ? <UpdateNotice /> : <UpdateSection />);
  fireEvent.click(await screen.findByRole("button", { name: "安装并重启" }));
  expect(await screen.findByText("正在备份或恢复，请等这次完成")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: entry === "通知" ? "重试" : "安装并重启" }));
  await waitFor(() => expect(fake.calls("install_update")).toHaveLength(2));
  expect(fake.calls("update_status")).toHaveLength(1);
});

describe("主窗口的更新通知", () => {
  const notice = () =>
    render(
      <>
        <UpdateNotice />
      </>,
    );

  it("还没检查过时检查一次，有新版本就在右下角通知，可以安装", async () => {
    const fake = fakeBackend.typed({
      update_status: { state: "unchecked" },
      check_update: { state: "available", version: "0.2.0", notes: null },
      install_update: () => new Promise<null>(() => {}),
    });
    notice();

    expect(await screen.findByText("Kinshoko 0.2.0 可以更新")).toBeTruthy();
    // 设计系统 v3：不写解释性描述，“安装并重启”已经说清楚了。
    expect(screen.getByRole("region", { name: "提示" }).textContent).not.toContain("装好后自动重启");
    fireEvent.click(screen.getByRole("button", { name: "安装并重启" }));
    await waitFor(() => expect(sent(fake)).toContain("install_update"));
    expect(await screen.findByText("正在更新到 0.2.0")).toBeTruthy();

    await act(async () => {
      await emit("update-progress", { downloaded: 3 * 1024 * 1024, total: 12 * 1024 * 1024 });
    });
    expect(await screen.findByText("正在下载 3 MB / 12 MB")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "安装并重启" })).toBeNull();
  });

  it("安装失败时通知里说明原因，可以重试", async () => {
    let attempts = 0;
    fakeBackend.typed({
      update_status: { state: "available", version: "0.2.0", notes: null },
      install_update: () => {
        attempts += 1;
        return attempts === 1
          ? Promise.reject({ code: "message", message: "签名校验失败" })
          : new Promise<null>(() => {});
      },
    });
    notice();

    fireEvent.click(await screen.findByRole("button", { name: "安装并重启" }));
    expect(await screen.findByText("更新失败")).toBeTruthy();
    expect(screen.getByText("签名校验失败")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "重试" }));
    await waitFor(() => expect(attempts).toBe(2));
    expect(await screen.findByText("正在更新到 0.2.0")).toBeTruthy();
  });

  it("真的换了通道：重读还没回来就收起，正在显示的安装进度也收起", async () => {
    let reads = 0;
    const fake = fakeBackend.typed({
      update_status: () =>
        ++reads === 1
          ? { state: "available", version: "1.0.0-beta.2", notes: null }
          : new Promise<UpdateStatus>(() => {}),
      install_update: () => new Promise<null>(() => {}),
    });
    notice();
    fireEvent.click(await screen.findByRole("button", { name: "安装并重启" }));
    await screen.findByText("正在更新到 1.0.0-beta.2");

    await act(async () => {
      await pushStateChanged(["update-channel"]);
    });

    await waitFor(() => expect(fake.calls("update_status")).toHaveLength(2));
    await waitFor(() => expect(screen.queryByText(/正在更新到/)).toBeNull());
  });

  it("换了更新通道后收起通知：旧通道查到的更新已经作废", async () => {
    fakeBackend.typed({ update_status: { state: "available", version: "1.0.0-beta.2", notes: null } });
    notice();
    expect(await screen.findByText("Kinshoko 1.0.0-beta.2 可以更新")).toBeTruthy();

    await act(async () => {
      await pushStateChanged(["update-channel"]);
    });

    await waitFor(() => expect(screen.queryByText(/可以更新/)).toBeNull());
  });

  describe("状态监听恢复后的补读", () => {
    const available = { state: "available", version: "0.2.0", notes: null } satisfies UpdateStatus;
    /** 补读由用例放行；`reread` 等到恢复后的第二次读取真的发出。 */
    const recovering = (install: () => Promise<null> = () => new Promise<null>(() => {})) => {
      let reads = 0;
      let answer!: (status: UpdateStatus) => void;
      const late = new Promise<UpdateStatus>((resolve) => {
        answer = resolve;
      });
      const fake = fakeBackend.typed({
        update_status: () => (++reads === 1 ? available : late),
        install_update: install,
      });
      const gate = rejectStateListen();
      notice();
      return {
        fake,
        reread: async () => {
          gate.allow();
          await waitFor(() => expect(fake.calls("update_status")).toHaveLength(2), { timeout: 5_000 });
        },
        answer: (status: UpdateStatus) => act(async () => answer(status)),
      };
    };

    it("同一版本迟迟才读回来：通知一直在，仍能安装", async () => {
      const app = recovering();
      await screen.findByText("Kinshoko 0.2.0 可以更新");
      await app.reread();
      expect(screen.getByText("Kinshoko 0.2.0 可以更新")).toBeTruthy();
      await app.answer({ ...available });
      expect(screen.getAllByText("Kinshoko 0.2.0 可以更新")).toHaveLength(1);
      fireEvent.click(screen.getByRole("button", { name: "安装并重启" }));
      expect(await screen.findByText("正在更新到 0.2.0")).toBeTruthy();
    });

    it("安装途中恢复：进度照常更新，随后安装失败仍说明原因并能重试", async () => {
      let fail!: (reason: unknown) => void;
      const app = recovering(
        () =>
          new Promise<null>((_, reject) => {
            fail = reject;
          }),
      );
      fireEvent.click(await screen.findByRole("button", { name: "安装并重启" }));
      await screen.findByText("正在更新到 0.2.0");
      await app.reread();
      await app.answer({ ...available });
      await act(async () => {
        await emit("update-progress", { downloaded: 3 * 1024 * 1024, total: 12 * 1024 * 1024 });
      });
      expect(await screen.findByText("正在下载 3 MB / 12 MB")).toBeTruthy();

      await act(async () => fail({ code: "message", message: "签名校验失败" }));
      expect(await screen.findByText("签名校验失败")).toBeTruthy();
      fireEvent.click(screen.getByRole("button", { name: "重试" }));
      await waitFor(() => expect(app.fake.calls("install_update")).toHaveLength(2));
      expect(await screen.findByText("正在更新到 0.2.0")).toBeTruthy();
    });

    // 设置页换通道后马上重新检查，补读到的多半是新通道的结果，不一定还是“还没检查过”。
    it.each<{ answer: UpdateStatus; next: string | null }>([
      { answer: { state: "unchecked" }, next: null },
      { answer: { state: "upToDate" }, next: null },
      { answer: { ...available, version: "0.3.0" }, next: "Kinshoko 0.3.0 可以更新" },
    ])("监听断开期间换过通道，补读到 $answer.state：收起旧通道的通知", async ({ answer, next }) => {
      const app = recovering();
      await screen.findByText("Kinshoko 0.2.0 可以更新");
      await app.reread();
      await app.answer(answer);
      await waitFor(() => expect(screen.queryByText("Kinshoko 0.2.0 可以更新")).toBeNull());
      if (next !== null) expect(await screen.findByText(next)).toBeTruthy();
      else expect(screen.queryByText(/可以更新/)).toBeNull();
    });
  });

  it("关掉通知就收起", async () => {
    fakeBackend.typed({ update_status: { state: "available", version: "0.2.0", notes: null } });
    notice();

    await screen.findByText("Kinshoko 0.2.0 可以更新");
    fireEvent.click(screen.getByRole("button", { name: "关闭提示", hidden: true }));

    await waitFor(() => expect(screen.queryByText(/可以更新/)).toBeNull());
  });

  it("本次运行已经检查过或未启用更新时不再联网，也不通知", async () => {
    for (const updateStatus of [
      { state: "upToDate" },
      { state: "disabled", message: { code: "updateNoEndpoint" } },
      { state: "manual", message: { code: "updateManual" } },
    ] satisfies UpdateStatus[]) {
      const fake = fakeBackend.typed({ update_status: updateStatus });
      notice();
      await waitFor(() => expect(sent(fake)).toContain("update_status"));
      expect(sent(fake)).not.toContain("check_update");
      expect(screen.queryByText(/可以更新/)).toBeNull();
      cleanup();
    }
  });
});

describe("设置中的更新方式", () => {
  it("安装失败后重新检查并安装，不沿用上次的下载进度", async () => {
    let fail!: (reason: unknown) => void;
    const available = { state: "available", version: "1.2.0", notes: null } satisfies UpdateStatus;
    const fake = fakeBackend.typed({
      update_status: available,
      check_update: available,
      install_update: () =>
        new Promise<null>((_, reject) => {
          fail = reject;
        }),
    });
    render(<UpdateSection />);

    fireEvent.click(await screen.findByRole("button", { name: "安装并重启" }));
    expect(await screen.findByText("正在下载更新…")).toBeTruthy();
    await act(async () => {
      await emit("update-progress", { downloaded: 8 * 1024 * 1024, total: 10 * 1024 * 1024 });
    });
    expect(await screen.findByText("正在下载 8 MB / 10 MB")).toBeTruthy();
    await act(async () => fail({ code: "updateInstallFailed" }));
    expect(await screen.findByRole("alert")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "检查更新" }));
    await waitFor(() => expect(fake.calls("check_update")).toHaveLength(1));
    fireEvent.click(await screen.findByRole("button", { name: "安装并重启" }));
    await waitFor(() => expect(fake.calls("install_update")).toHaveLength(2));
    expect(screen.queryByText("正在下载 8 MB / 10 MB")).toBeNull();
    expect(screen.getByText("正在下载更新…")).toBeTruthy();

    await act(async () => {
      await emit("update-progress", { downloaded: 1024 * 1024, total: 10 * 1024 * 1024 });
    });
    expect(await screen.findByText("正在下载 1 MB / 10 MB")).toBeTruthy();
  });

  it("手动更新构建说明安装包步骤，并且没有自动检查和安装按钮", async () => {
    const fake = fakeBackend.typed({ update_status: { state: "manual", message: { code: "updateManual" } } });
    render(<UpdateSection />);

    fireEvent.click(await screen.findByRole("button", { name: "查看步骤" }));
    expect(await screen.findByText("当前使用安装包手动更新。")).toBeTruthy();
    expect(screen.getByText(/从托盘退出 Kinshoko/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "检查更新" })).toBeNull();
    expect(screen.queryByRole("button", { name: "安装并重启" })).toBeNull();
    expect(sent(fake)).not.toContain("check_update");
  });
});

it("公开阶段未满足自动更新条件时显示原因且不提供操作", async () => {
  fakeBackend.typed({ update_status: { state: "disabled", message: { code: "updateNoEndpoint" } } });
  render(<UpdateSection />);
  expect(await screen.findByText(/未配置原仓库的公开更新入口/)).toBeTruthy();
  expect(screen.queryByRole("button", { name: "检查更新" })).toBeNull();
});
