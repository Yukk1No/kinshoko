import { afterEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ShellSettingsView } from "../bindings/ShellSettingsView";
import { SettingsPanel } from "./SettingsPanel";
import { backend, defaults, resetSettingsTest, tab } from "./SettingsPanel.fixtures";
import { chooseValue, optionNames } from "../test/select";
import { i18n } from "../i18n";

afterEach(resetSettingsTest);

describe("设置：读取", () => {
  it("读取中显示状态；读取失败显示原因与重试，重试成功后显示设置", async () => {
    let attempts = 0;
    let fail!: (reason: unknown) => void;
    backend({
      shell_settings: () => {
        attempts += 1;
        if (attempts === 1)
          return new Promise<ShellSettingsView>((_, reject) => {
            fail = reject;
          });
        return defaults;
      },
    });
    render(<SettingsPanel />);
    expect(await screen.findByRole("status")).toHaveProperty("textContent", "正在读取设置…");
    await act(async () => {
      fail({ code: "io", detail: "设置文件被占用" });
    });
    expect((await screen.findByRole("alert")).textContent).toContain("读写文件失败");
    fireEvent.click(screen.getByRole("button", { name: "重试" }));
    expect(await screen.findByRole("switch", { name: "开机启动" })).toBeTruthy();
    expect(attempts).toBe(2);
  });
});

describe("设置：常驻与快捷键", () => {
  it("显示开机自启和每个动作的快捷键，没生效的键标出未注册及原因", async () => {
    backend();

    render(<SettingsPanel />);

    const autostart = await screen.findByRole("switch", { name: "开机启动" });
    expect(autostart.getAttribute("aria-checked")).toBe("true");
    await tab("快捷键");
    const capture = screen.getByRole("listitem", { name: "截图" });
    expect(within(capture).getByText("F1")).toBeTruthy();
    expect(within(capture).getByText("无法使用：已被其他程序占用")).toBeTruthy();
    expect(within(screen.getByRole("listitem", { name: "钉住剪贴板" })).getByText("F3")).toBeTruthy();
    expect(within(screen.getByRole("listitem", { name: "收起钉图" })).getByText("F4")).toBeTruthy();
    // 安全模式的按键固定，只说明不提供更换。
    expect(within(screen.getByRole("listitem", { name: "安全模式" })).queryByRole("button")).toBeNull();
  });

  it("“关闭后留在右下角”写明关窗后会怎样，改动存进本机设置", async () => {
    let view: ShellSettingsView = { ...defaults, closeToTray: true };
    const changes: unknown[] = [];
    backend({
      shell_settings: () => view,
      change_setting: ({ change }: { change: { kind: string; on: boolean } }) => {
        changes.push(change);
        return (view = { ...view, closeToTray: change.on });
      },
    });
    render(<SettingsPanel />);
    const toggle = await screen.findByRole("switch", { name: "关闭后留在右下角" });
    expect(toggle.getAttribute("aria-checked")).toBe("true");
    expect(screen.getByText("钉图留在桌面，截图快捷键照常用")).toBeTruthy();
    fireEvent.click(toggle);
    expect(await screen.findByText("关闭窗口就退出，钉图也收起")).toBeTruthy();
    expect(changes).toEqual([{ kind: "closeToTray", on: false }]);
  });

  it("通用页的“反馈问题”在浏览器里打开 GitHub 的反馈表单", async () => {
    backend();
    render(<SettingsPanel />);

    const open = vi.spyOn(window, "open").mockReturnValue(null);
    fireEvent.click(await screen.findByRole("button", { name: "打开 GitHub" }));

    expect(open).toHaveBeenCalledWith("https://github.com/Yukk1No/kinshoko/issues/new/choose", "_blank", "noreferrer");
    open.mockRestore();
  });

  it("关掉开机自启后显示核心保存的结果", async () => {
    const fake = backend({
      change_setting: ({ change }) => {
        if (change.kind !== "autostart") throw new Error(`unexpected setting change: ${change.kind}`);
        return { ...defaults, autostart: change.on };
      },
    });
    render(<SettingsPanel />);

    fireEvent.click(await screen.findByRole("switch", { name: "开机启动" }));

    await screen.findByRole("switch", { name: "开机启动", checked: false });
    expect(fake.calls("change_setting")[0]?.args).toEqual({ change: { kind: "autostart", on: false } });
  });

  it("快捷键页列出查看器的操作提示（#179，原在查看器的信息浮层里）", async () => {
    backend();
    render(<SettingsPanel initialTab="keys" />);
    const group = await screen.findByRole("list", { name: "查看器" });
    expect(within(within(group).getByRole("listitem", { name: "框选局部" })).getByText("拖动")).toBeTruthy();
    expect(within(group).getByRole("listitem", { name: "返回图片墙" }).textContent).toContain("Esc");
    expect(within(group).getByRole("listitem", { name: "显示或隐藏详情" }).textContent).toContain("I");
    expect(within(group).getByRole("listitem", { name: "只看画" }).textContent).toContain("F");
  });

  it("按下新的组合键即更换快捷键", async () => {
    const fake = backend({
      rebind_shortcut: {
        ...defaults,
        shortcuts: [{ action: "capture", accelerator: "Ctrl+Alt+A", problem: null }, ...defaults.shortcuts.slice(1)],
      },
    });
    render(<SettingsPanel initialTab="keys" />);
    const capture = await screen.findByRole("listitem", { name: "截图" });

    fireEvent.click(within(capture).getByRole("button", { name: "更换" }));
    const recorder = within(capture).getByRole("textbox", { name: "按下新的组合键" });
    expect(recorder.getAttribute("placeholder")).toBe("按下新的组合键…");
    fireEvent.keyDown(recorder, { key: "Control", code: "ControlLeft", ctrlKey: true });
    fireEvent.keyDown(recorder, { key: "a", code: "KeyA", ctrlKey: true, altKey: true });

    expect(await within(capture).findByLabelText("Ctrl+Alt+A")).toBeTruthy();
    expect(within(capture).getByText("A")).toBeTruthy();
    expect(within(capture).queryByText(/未注册/)).toBeNull();
    expect(fake.calls("rebind_shortcut")[0]?.args).toEqual({
      action: "capture",
      accelerator: "Ctrl+Alt+KeyA",
    });
  });

  it("按 Esc 放弃更换，不发出命令", async () => {
    const fake = backend();
    const outer: string[] = [];
    render(
      <div onKeyDown={(e) => outer.push(e.key)}>
        <SettingsPanel initialTab="keys" />
      </div>,
    );
    const capture = await screen.findByRole("listitem", { name: "截图" });

    fireEvent.click(within(capture).getByRole("button", { name: "更换" }));
    fireEvent.keyDown(within(capture).getByRole("textbox"), { key: "Escape", code: "Escape" });
    // 录制中的 Esc 只取消录制，不会关掉外面的设置对话框。
    expect(outer).toEqual([]);

    expect(within(capture).getByText("F1")).toBeTruthy();
    expect(fake.calls("rebind_shortcut").length > 0).toBe(false);
  });

  it("更换被拒绝时显示原因，原来的键不变", async () => {
    backend({
      rebind_shortcut: () => {
        throw { code: "message", message: "这个快捷键已用于“钉住剪贴板”" };
      },
    });
    render(<SettingsPanel initialTab="keys" />);
    const hide = await screen.findByRole("listitem", { name: "收起钉图" });

    fireEvent.click(within(hide).getByRole("button", { name: "更换" }));
    fireEvent.keyDown(within(hide).getByRole("textbox"), { key: "F3", code: "F3" });

    expect(await screen.findByRole("alert")).toHaveProperty("textContent", "这个快捷键已用于“钉住剪贴板”");
    expect(within(hide).getByText("F4")).toBeTruthy();
  });

  it("录新键期间暂停全局快捷键，按到已绑定的键时提示冲突，录完、取消或关掉设置都恢复", async () => {
    const fake = backend({
      rebind_shortcut: () => {
        throw { code: "message", message: "这个快捷键已用于“截图”" };
      },
    });
    const paused = () => fake.calls("set_shortcuts_paused").map((call) => call.args.paused);
    const { unmount } = render(<SettingsPanel initialTab="keys" />);
    const pin = await screen.findByRole("listitem", { name: "钉住剪贴板" });

    fireEvent.click(within(pin).getByRole("button", { name: "更换" }));
    expect(paused()).toEqual([true]);
    fireEvent.keyDown(within(pin).getByRole("textbox"), { key: "F1", code: "F1" });
    expect(await screen.findByRole("alert")).toHaveProperty("textContent", "这个快捷键已用于“截图”");
    await waitFor(() => expect(paused()).toEqual([true, false]));

    fireEvent.click(within(pin).getByRole("button", { name: "更换" }));
    fireEvent.click(within(pin).getByRole("button", { name: "取消" }));
    await waitFor(() => expect(paused()).toEqual([true, false, true, false]));

    fireEvent.click(within(pin).getByRole("button", { name: "更换" }));
    unmount();
    await waitFor(() => expect(paused()).toEqual([true, false, true, false, true, false]));
  });

  it("录制期间被别的程序占去的键，取消录制后标出无法使用", async () => {
    backend({
      set_shortcuts_paused: ({ paused }) =>
        paused
          ? defaults
          : {
              ...defaults,
              shortcuts: defaults.shortcuts.map((binding) =>
                binding.action === "pinClipboard" ? { ...binding, problem: { kind: "taken" } } : binding,
              ),
            },
    });
    render(<SettingsPanel initialTab="keys" />);
    const pin = await screen.findByRole("listitem", { name: "钉住剪贴板" });

    fireEvent.click(within(pin).getByRole("button", { name: "更换" }));
    fireEvent.keyDown(within(pin).getByRole("textbox"), { key: "Escape", code: "Escape" });

    expect(await within(pin).findByText("无法使用：已被其他程序占用")).toBeTruthy();
  });

  it("清除快捷键", async () => {
    const fake = backend({
      rebind_shortcut: {
        ...defaults,
        shortcuts: [
          defaults.shortcuts[0],
          { action: "pinClipboard", accelerator: null, problem: null },
          defaults.shortcuts[2],
        ],
      },
    });
    render(<SettingsPanel initialTab="keys" />);
    const pin = await screen.findByRole("listitem", { name: "钉住剪贴板" });

    fireEvent.click(within(pin).getByRole("button", { name: "清除" }));

    expect(await within(pin).findByText("未设置")).toBeTruthy();
    expect(within(pin).getByRole("button", { name: "设置" })).toBeTruthy();
    expect(within(pin).queryByRole("button", { name: "清除" })).toBeNull();
    expect(fake.calls("rebind_shortcut")[0]?.args).toEqual({
      action: "pinClipboard",
      accelerator: null,
    });
  });
});

describe("设置：界面缩放", () => {
  it("通用分页的下拉框列出八个档位，跟随主窗口的档位，选中即交给主窗口", async () => {
    backend();
    const chosen: number[] = [];
    const { rerender } = render(<SettingsPanel uiScale={100} onUiScale={(percent) => chosen.push(percent)} />);

    const select = await screen.findByRole("combobox", { name: "界面缩放" });
    expect(await optionNames(select)).toEqual(["80%", "90%", "100%", "110%", "125%", "150%", "175%", "200%"]);
    expect(select.dataset.value).toBe("100");
    await chooseValue(select, "150");
    expect(chosen).toEqual([150]);

    rerender(<SettingsPanel uiScale={150} onUiScale={(percent) => chosen.push(percent)} />);
    expect(screen.getByRole("combobox", { name: "界面缩放" }).dataset.value).toBe("150");
  });

  it("快捷键分页列出放大、缩小、复位三个固定按键，不能更换", async () => {
    backend();
    render(<SettingsPanel uiScale={100} onUiScale={() => {}} />);
    await tab("快捷键");

    for (const [name, keys] of [
      ["放大界面", "Ctrl+="],
      ["缩小界面", "Ctrl+-"],
      ["界面复位到 100%", "Ctrl+0"],
    ]) {
      const row = screen.getByRole("listitem", { name });
      expect(within(row).getByLabelText(keys)).toBeTruthy();
      expect(within(row).queryByRole("button")).toBeNull();
    }
  });
});

describe("设置：界面语言", () => {
  afterEach(async () => {
    await act(async () => {
      await i18n.changeLanguage("zh-CN");
    });
  });

  it("serializes language writes while the first choice is still pending", async () => {
    const first = Promise.withResolvers<string>();
    const fake = backend({ set_interface_language: ({ lang }) => (lang === "en" ? first.promise : lang) });
    render(<SettingsPanel />);
    const select = await screen.findByRole("combobox", { name: i18n.t("settings:general.language") });
    await chooseValue(select, "en");
    await chooseValue(select, "zh-CN");
    const pending = fake.calls("set_interface_language").length;
    await act(async () => first.resolve("en"));
    expect(pending).toBe(1);
    expect(fake.calls("set_interface_language").map((call) => call.args.lang)).toEqual(["en", "zh-CN"]);
    expect(i18n.language).toBe("zh-CN");
    expect(select.dataset.value).toBe("zh-CN");
  });

  it("通用分页列出三档，默认跟随系统；选 English 后保存并立即换成英文", async () => {
    const fake = backend({
      set_interface_language: ({ lang }) => (lang === "system" ? "zh-CN" : lang),
    });
    render(<SettingsPanel />);

    const select = await screen.findByRole("combobox", { name: "界面语言" });
    expect(await optionNames(select)).toEqual(["跟随系统", "简体中文", "English"]);
    expect(select.dataset.value).toBe("system");
    await chooseValue(select, "en");

    expect(fake.calls("set_interface_language")[0]?.args).toEqual({ lang: "en" });
    const english = await screen.findByRole("combobox", { name: "Language" });
    expect(english.dataset.value).toBe("en");
    expect(screen.getByRole("switch", { name: "Start at sign-in" })).toBeTruthy();

    await chooseValue(english, "system");
    expect(await screen.findByRole("combobox", { name: "界面语言" })).toBeTruthy();
  });

  it("读回上次保存的选择", async () => {
    backend({ interface_language_choice: "zh-CN" });
    render(<SettingsPanel />);
    expect((await screen.findByRole("combobox", { name: "界面语言" })).dataset.value).toBe("zh-CN");
  });

  it("保存失败时说明原因，选择留在原来的值，界面语言不变", async () => {
    backend({
      set_interface_language: () => Promise.reject({ code: "interfaceLanguageIo", detail: "磁盘已满" }),
    });
    render(<SettingsPanel />);
    const select = await screen.findByRole("combobox", { name: "界面语言" });
    await chooseValue(select, "en");

    expect((await screen.findByRole("alert")).textContent).toContain("保存界面语言失败");
    expect(screen.getByRole("combobox", { name: "界面语言" }).dataset.value).toBe("system");
  });
});
