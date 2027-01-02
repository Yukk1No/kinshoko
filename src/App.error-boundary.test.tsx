import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "./App";
import {
  backend,
  calls,
  clean,
  densitySlider,
  doubleClick,
  expandLibrary,
  library,
  type Overrides,
  resolved,
  wallBrowses,
} from "./App.fixtures";
import type { ConditionTree } from "./bindings/ConditionTree";
import type { SearchInput } from "./bindings/SearchInput";
import type { WorkspaceScope } from "./bindings/WorkspaceScope";
import { mount } from "./entries/bootstrap";
import * as wizardModule from "./library/LegacyNameMigrationPanel";
import { resetErrorLogForTest } from "./runLog";
import * as mainSettingsModule from "./shell/MainSettingsDialog";
import { RecoveryWindow } from "./shell/RecoveryPage";
import * as sheets from "./shell/WindowSheets";
import { resetStartupGate, useStartupGate } from "./startupGate";
import * as subscriptionModule from "./subscriptions/SubscriptionSection";
import { fakeBackend } from "./test/backend";
import * as viewerModule from "./viewer/Viewer";

type Browse = { query: { scope: WorkspaceScope; conditions: ConditionTree } };
const browses = () => (wallBrowses() as Browse[]).map(({ query }) => query);
const reports = () =>
  calls()
    .filter((call) => call.command === "log_frontend")
    .map((call) => String((call.args as { message?: string }).message));

/** 图片页的一个真子组件按开关出错；`crash()` 打开开关并让图片页重画一次。 */
function breakableMain() {
  const real = sheets.SlidingMain;
  const state = { broken: false };
  vi.spyOn(sheets, "SlidingMain").mockImplementation((props) => {
    if (state.broken) throw new Error("main render failed");
    return real(props);
  });
  return {
    fix: () => {
      state.broken = false;
    },
    crash: () => {
      state.broken = true;
      const slider = densitySlider();
      fireEvent.change(slider, { target: { value: "300" } });
      fireEvent.pointerUp(slider);
    },
  };
}

const recovery = () => screen.findByRole("alert", { name: "无法显示这一页" });
const wall = () => screen.findByRole("listbox", { name: "图片墙" });

/** 进图库 L1 的文件夹 F1，再按文字查找。 */
async function filter() {
  await screen.findAllByRole("img");
  await expandLibrary();
  fireEvent.click(await screen.findByRole("button", { name: "人物（1 张）" }));
  const box = await screen.findByRole("combobox", { name: "查找参考图" });
  fireEvent.change(box, { target: { value: "蓝发" } });
  fireEvent.keyDown(box, { key: "Enter" });
  await waitFor(() => expect(browses().at(-1)?.conditions.conditions).toHaveLength(1));
  await act(async () => {});
}

describe("两层错误边界集成", () => {
  let consoleError: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
  });

  afterEach(() => {
    cleanup();
    consoleError.mockRestore();
    vi.restoreAllMocks();
    resetErrorLogForTest();
    resetStartupGate();
  });

  const start = (overrides: Overrides = {}) => backend(library, clean, overrides);

  it("图片页出错后重试：范围与查找条件都还在，不先按无条件浏览一次", async () => {
    start();
    const main = breakableMain();
    render(<App />);
    await filter();
    const before = browses().at(-1)!;
    expect(before.scope).toMatchObject({ kind: "library", libraryId: "L1", scope: { id: "F1" } });

    main.crash();
    const card = await recovery();
    expect(card.textContent).not.toContain("main render failed");
    const sentBefore = browses().length;

    main.fix();
    fireEvent.click(within(card).getByRole("button", { name: "重试" }));
    await wall();
    await waitFor(() => expect(browses().length).toBeGreaterThan(sentBefore));
    await act(async () => {});
    for (const query of browses().slice(sentBefore)) {
      expect(query.scope).toEqual(before.scope);
      expect(query.conditions).toEqual(before.conditions);
    }
  });

  it("第一组条件还在解析时出错：条件不丢；重试后墙上先是出错前的结果，解析到了再按条件浏览", async () => {
    const answers: PromiseWithResolvers<ConditionTree>[] = [];
    const inputs: SearchInput[] = [];
    start({
      workspace_resolve: (args: { input: SearchInput }) => {
        inputs.push(args.input);
        answers.push(Promise.withResolvers<ConditionTree>());
        return answers.at(-1)!.promise;
      },
    });
    const main = breakableMain();
    render(<App />);
    await screen.findAllByRole("img");
    const box = await screen.findByRole("combobox", { name: "查找参考图" });
    fireEvent.change(box, { target: { value: "蓝发" } });
    fireEvent.keyDown(box, { key: "Enter" });
    await waitFor(() => expect(answers).toHaveLength(1));

    main.crash();
    const card = await recovery();
    // 出错期间旧的解析才回来：没有人要它，重试后重新解析。
    await act(async () => answers[0].resolve(resolved(inputs[0])));
    const sentBefore = browses().length;
    main.fix();
    fireEvent.click(within(card).getByRole("button", { name: "重试" }));
    await wall();
    await waitFor(() => expect(answers.length).toBeGreaterThan(1));
    await act(async () => {});
    for (const query of browses().slice(sentBefore)) expect(query.conditions.conditions).toEqual([]);
    await act(async () => {
      for (const [i, answer] of answers.entries()) answer.resolve(resolved(inputs[i]));
    });
    for (const input of inputs) expect(input).toEqual(inputs[0]);
    await waitFor(() => expect(browses().at(-1)?.conditions.conditions).toHaveLength(1));
    expect(screen.getByText("“蓝发”")).toBeTruthy();
  });

  it("留着的筛选本身就会出错时，“显示全部图片”清掉筛选再重来", async () => {
    start();
    const main = breakableMain();
    render(<App />);
    await filter();
    main.crash();
    fireEvent.click(within(await recovery()).getByRole("button", { name: "重试" }));
    const again = await recovery();
    main.fix();
    fireEvent.click(within(again).getByRole("button", { name: "显示全部图片" }));
    await wall();
    await waitFor(() => expect(browses().at(-1)?.scope).toEqual({ kind: "all" }));
    expect(browses().at(-1)?.conditions.conditions).toEqual([]);
  });

  it("恢复界面有拖动区与窗口按钮，没有筛选时给“重新载入窗口”", async () => {
    start();
    const main = breakableMain();
    render(<App />);
    await screen.findAllByRole("img");
    main.crash();
    const card = await recovery();
    const page = card.closest<HTMLElement>(".app-workspace")!;
    expect(
      page.querySelector(".k-page-frame header.k-page-topbar[data-tauri-drag-region] > .topbar-tools > .k-win-ctrls"),
    ).toBeTruthy();
    for (const name of ["最小化", "最大化", "关闭"]) expect(within(page).getByRole("button", { name })).toBeTruthy();
    expect(within(card).getByRole("button", { name: "重新载入窗口" })).toBeTruthy();
    expect(within(card).queryByRole("button", { name: "显示全部图片" })).toBeNull();
  });

  function stubSubscriptionPage() {
    const page = vi.spyOn(subscriptionModule, "useSubscriptionSection");
    const real = page.getMockImplementation();
    expect(real).toBeUndefined();
    page.mockImplementation((section) => ({
      status: null,
      setStatus: () => {},
      onRef: { current: true },
      loading: false,
      page: section === "subscriptions" ? ({ enabled: true } as never) : null,
      rail: { newCount: 0 } as never,
      settings: null,
    }));
  }

  it("去订阅页时图片页的恢复界面跟着藏起，不和订阅页并排", async () => {
    start();
    const main = breakableMain();
    stubSubscriptionPage();
    vi.spyOn(subscriptionModule, "SubscriptionSection").mockImplementation(({ subscriptions }) =>
      subscriptions.page ? <div>订阅页</div> : null,
    );
    render(<App />);
    await screen.findAllByRole("img");
    main.crash();
    const shell = (await recovery()).closest<HTMLElement>(".app-workspace")!;
    expect(shell.hidden).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: /^订阅/ }));
    await screen.findByText("订阅页");
    await waitFor(() => expect(shell.hidden || !shell.isConnected).toBe(true));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("订阅页持续失败时重试不重报，切回图片页恢复后再出错才重报", async () => {
    start();
    stubSubscriptionPage();
    const failure = new Error("synthetic subscription failure");
    const section = vi.spyOn(subscriptionModule, "SubscriptionSection").mockImplementation(({ subscriptions }) => {
      if (subscriptions.page) throw failure;
      return null;
    });
    const events = () => reports().filter((line) => line.startsWith("render:subscriptions"));
    render(<App />);
    await screen.findAllByRole("img");
    fireEvent.click(screen.getByRole("button", { name: /^订阅/ }));
    const card = await recovery();
    expect(events()).toEqual(["render:subscriptions"]);

    const attempts = section.mock.calls.length;
    fireEvent.click(within(card).getByRole("button", { name: "重试" }));
    expect(await recovery()).toBeTruthy();
    expect(section.mock.calls.length).toBeGreaterThan(attempts);
    expect(events()).toEqual(["render:subscriptions"]);

    fireEvent.click(screen.getByRole("button", { name: "图片与文件夹" }));
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
    expect(await wall()).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /^订阅/ }));
    expect(await recovery()).toBeTruthy();
    expect(events()).toEqual(["render:subscriptions", "render:subscriptions"]);
  });

  it("订阅页出错只在订阅页显示恢复界面；在图片页时不占位置", async () => {
    start();
    stubSubscriptionPage();
    vi.spyOn(subscriptionModule, "SubscriptionSection").mockImplementation(() => {
      throw new Error("subscriptions render failed");
    });
    render(<App />);
    await screen.findAllByRole("img");
    expect(screen.queryByRole("alert")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /^订阅/ }));
    expect(await recovery()).toBeTruthy();
    expect(screen.getByRole("button", { name: "设置" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "图片与文件夹" }));
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
    expect(await wall()).toBeTruthy();
  });

  it("启动时图片页就出错：加载页立即放行，露出恢复界面", async () => {
    const clock = vi.spyOn(performance, "now").mockReturnValue(0);
    resetStartupGate();
    start();
    let released = false;
    function Gate() {
      released = useStartupGate().released;
      return null;
    }
    vi.spyOn(sheets, "SlidingMain").mockImplementation(() => {
      throw new Error("main render failed");
    });
    render(
      <>
        <Gate />
        <App />
      </>,
    );
    await recovery();
    expect(released).toBe(true);
    clock.mockRestore();
  });

  it("查看器出错：图片墙留在后面，Esc 或关闭都回到图片墙", async () => {
    start();
    vi.spyOn(viewerModule, "Viewer").mockImplementation(() => {
      throw new Error("viewer crash at /Users/test/viewer.tsx:12");
    });
    render(<App />);
    await screen.findAllByRole("img");
    const open = async () => {
      doubleClick(document.querySelector('[data-id="a"]')!);
      return screen.findByRole("alert", { name: "无法显示图片" });
    };

    const card = await open();
    expect(await wall()).toBeTruthy();
    fireEvent.click(within(card).getByRole("button", { name: "关闭" }));
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());

    await open();
    expect(document.activeElement?.contains(screen.getByRole("alert"))).toBe(true);
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
    expect(await wall()).toBeTruthy();
    // 关闭后重新打开是两次独立的查看器故障。
    expect(reports().filter((line) => line.startsWith("render:library-viewer"))).toEqual([
      "render:library-viewer",
      "render:library-viewer",
    ]);
  });

  it("设置出错：恢复界面是共用对话框，Esc 能关，关掉后能再打开", async () => {
    start();
    let failSettings = true;
    vi.spyOn(mainSettingsModule, "MainSettingsDialog").mockImplementation((props) => {
      if (props.open && failSettings) throw new Error("settings render failed");
      return props.open ? <div>settings ok</div> : <></>;
    });
    render(<App />);
    await screen.findAllByRole("img");
    fireEvent.click(screen.getByRole("button", { name: "设置" }));
    const dialog = await screen.findByRole("dialog", { name: "无法显示内容" });
    expect(dialog.classList.contains("k-dialog")).toBe(true);
    await waitFor(() => expect(dialog.contains(document.activeElement)).toBe(true));
    expect(within(dialog).getByRole("button", { name: "重试" })).toBeTruthy();

    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "无法显示内容" })).toBeNull());
    fireEvent.click(screen.getByRole("button", { name: "设置" }));
    const reopened = await screen.findByRole("dialog", { name: "无法显示内容" });
    await waitFor(() => expect(reopened.contains(document.activeElement)).toBe(true));
    expect(reports().filter((line) => line.startsWith("render:settings-dialog"))).toEqual([
      "render:settings-dialog",
      "render:settings-dialog",
    ]);

    failSettings = false;
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "无法显示内容" })).toBeNull());
    fireEvent.click(screen.getByRole("button", { name: "设置" }));
    expect(await screen.findByText("settings ok")).toBeTruthy();
  });

  it("没打开的对话框出错时不弹出任何界面，只记日志", async () => {
    start();
    vi.spyOn(mainSettingsModule, "MainSettingsDialog").mockImplementation(() => {
      throw new Error("closed settings failed");
    });
    vi.spyOn(wizardModule, "LegacyNameWizard").mockImplementation(() => {
      throw new Error("closed wizard failed");
    });
    render(<App />);
    await screen.findAllByRole("img");
    expect(screen.queryByRole("dialog", { name: "无法显示内容" })).toBeNull();
    await waitFor(() =>
      expect(reports()).toEqual(expect.arrayContaining(["render:settings-dialog", "render:legacy-name-wizard"])),
    );
  });

  it("整窗出错：显示重新载入而非白屏，留着窗口按钮与拖动区", async () => {
    const fake = fakeBackend.typed({ log_frontend: null });
    const host = document.createElement("div");
    host.id = "root";
    document.body.appendChild(host);
    function BrokenWindow(): never {
      throw new Error("top-level crash");
    }
    try {
      await act(async () => {
        mount(<BrokenWindow />, ({ retry }) => <RecoveryWindow retry={retry} />);
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
      const card = await screen.findByRole("alert", { name: "无法显示界面" });
      expect(card.textContent).not.toContain("top-level crash");
      expect(within(card).getByRole("button", { name: "重新载入窗口" })).toBeTruthy();
      expect(host.querySelector("header[data-tauri-drag-region]")).toBeTruthy();
      expect(within(host).getByRole("button", { name: "关闭" })).toBeTruthy();
      expect(fake.calls("log_frontend").map((call) => call.args.message)).toEqual(["render:window:main"]);
    } finally {
      host.remove();
    }
  });
});
