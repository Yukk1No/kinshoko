import { emit } from "@tauri-apps/api/event";
import { afterEach, describe, expect, it } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { CatalogApproxEntry } from "../bindings/CatalogApproxEntry";
import type { LegacyNameMigrationWorkspace } from "../bindings/LegacyNameMigrationWorkspace";
import type { ShellSettingsView } from "../bindings/ShellSettingsView";
import type { TagLabel } from "../bindings/TagLabel";
import { i18n } from "../i18n";
import { SettingsPanel } from "./SettingsPanel";
import { createShellSettings } from "../shell/useShellSettings";
import { backend, defaults, resetSettingsTest, tab } from "./SettingsPanel.fixtures";

afterEach(resetSettingsTest);

it.each([
  ["f", "KeyF", false, "查找图片"],
  ["o", "KeyO", false, "导入图片"],
  ["+", "Equal", true, "放大界面"],
  ["S", "KeyS", true, "安全模式"],
])("录制固定快捷键（%s）时提示动作，保留原键并恢复全局快捷键", async (key, code, shiftKey, action) => {
  const fake = backend();
  render(<SettingsPanel initialTab="keys" />);
  const row = within(await screen.findByRole("listitem", { name: "收起钉图" }));
  fireEvent.click(row.getByRole("button", { name: "更换" }));
  fireEvent.keyDown(row.getByRole("textbox"), { key, code, ctrlKey: true, shiftKey });
  expect(await screen.findByRole("alert")).toHaveProperty("textContent", `这个快捷键已用于“${action}”`);
  expect(row.getByText("F4")).toBeTruthy();
  expect(fake.calls("rebind_shortcut")).toHaveLength(0);
  expect(fake.calls("set_shortcuts_paused").map((call) => call.args.paused)).toEqual([true, false]);
});

it("英文冲突提示使用当前语言的动作名", async () => {
  backend();
  await i18n.changeLanguage("en");
  try {
    render(<SettingsPanel initialTab="keys" />);
    const row = within(await screen.findByRole("listitem", { name: "Hide pins" }));
    fireEvent.click(row.getByRole("button", { name: "Change" }));
    fireEvent.keyDown(row.getByRole("textbox"), { key: "f", code: "KeyF", ctrlKey: true });
    expect(await screen.findByRole("alert")).toHaveProperty(
      "textContent",
      "This shortcut is already used for “Search images”.",
    );
  } finally {
    await act(async () => {
      await i18n.changeLanguage("zh-CN");
    });
  }
});

it("Ctrl+Shift+F 与 Ctrl+F 不冲突，按原样提交", async () => {
  const fake = backend({ rebind_shortcut: defaults });
  render(<SettingsPanel initialTab="keys" />);
  const row = within(await screen.findByRole("listitem", { name: "收起钉图" }));
  fireEvent.click(row.getByRole("button", { name: "更换" }));
  fireEvent.keyDown(row.getByRole("textbox"), { key: "F", code: "KeyF", ctrlKey: true, shiftKey: true });
  await waitFor(() =>
    expect(fake.calls("rebind_shortcut")[0]?.args).toEqual({
      action: "hideAllPins",
      accelerator: "Ctrl+Shift+KeyF",
    }),
  );
});

describe("设置：近似查找", () => {
  const label = (id: string, name: string, hasExternal: boolean): TagLabel => ({
    id,
    namespace: "general",
    name,
    untranslated: false,
    hasExternal,
  });
  const entries: CatalogApproxEntry[] = [
    { a: label("B", "蓝瞳", true), b: label("S", "天空色", false), relation: "similar", sources: [] },
    { a: label("B", "蓝瞳", true), b: label("Q", "水色瞳", true), relation: "notSimilar", sources: [] },
  ];

  it("相近标签来源标记默认关闭，打开后告诉主窗口", async () => {
    const fake = backend({
      change_setting: ({ change }) => {
        if (change.kind !== "showApproxSource") throw new Error(`unexpected setting change: ${change.kind}`);
        return { ...defaults, showApproxSource: change.on };
      },
    });
    const seen: ShellSettingsView[] = [];
    render(<SettingsPanel onChange={(v) => seen.push(v)} initialTab="tags" />);
    fireEvent.click(await screen.findByRole("button", { name: "相近" }));

    const toggle = await screen.findByRole("switch", { name: "标出来源" });
    expect(toggle.getAttribute("aria-checked")).toBe("false");
    fireEvent.click(toggle);

    await screen.findByRole("switch", { name: "标出来源", checked: true });
    expect(fake.calls("change_setting")[0]?.args).toEqual({ change: { kind: "showApproxSource", on: true } });
    expect(seen.at(-1)?.showApproxSource).toBe(true);
  });

  it("切换安全模式时保留选择默认关闭，打开后告诉主窗口", async () => {
    const fake = backend({
      change_setting: ({ change }) => {
        if (change.kind !== "keepSelectionOnSafeMode") throw new Error(`unexpected setting change: ${change.kind}`);
        return { ...defaults, keepSelectionOnSafeMode: change.on };
      },
    });
    const seen: ShellSettingsView[] = [];
    render(<SettingsPanel onChange={(v) => seen.push(v)} initialTab="safety" safe onSafeMode={() => {}} />);

    const toggle = await screen.findByRole("switch", { name: "切换时保留选择" });
    expect(toggle.getAttribute("aria-checked")).toBe("false");
    fireEvent.click(toggle);

    await screen.findByRole("switch", { name: "切换时保留选择", checked: true });
    expect(fake.calls("change_setting")[0]?.args).toEqual({ change: { kind: "keepSelectionOnSafeMode", on: true } });
    expect(seen.at(-1)?.keepSelectionOnSafeMode).toBe(true);
  });

  it("增强钉图边缘默认关闭，打开后保存（#239）", async () => {
    const fake = backend({
      change_setting: ({ change }) => {
        if (change.kind !== "pinEdgeContrast") throw new Error(`unexpected setting change: ${change.kind}`);
        return { ...defaults, pinEdgeContrast: change.on };
      },
    });
    render(<SettingsPanel initialTab="general" />);

    const toggle = await screen.findByRole("switch", { name: "增强钉图边缘" });
    expect(toggle.getAttribute("aria-checked")).toBe("false");
    fireEvent.click(toggle);

    await screen.findByRole("switch", { name: "增强钉图边缘", checked: true });
    expect(fake.calls("change_setting")[0]?.args).toEqual({ change: { kind: "pinEdgeContrast", on: true } });
  });

  it("安全模式范围默认敏感及以上，改选后保存并告诉主窗口", async () => {
    const fake = backend({ set_safe_mode_scope: { ...defaults, safeModeScope: "explicit" } });
    const seen: ShellSettingsView[] = [];
    render(<SettingsPanel onChange={(v) => seen.push(v)} initialTab="safety" safe onSafeMode={() => {}} />);

    const scope = await screen.findByRole("radiogroup", { name: "安全模式范围" });
    expect(
      within(scope)
        .getAllByRole("radio")
        .map((b) => [b.textContent, b.getAttribute("aria-checked")]),
    ).toEqual([
      ["轻度及以上", "false"],
      ["敏感及以上", "true"],
      ["仅成人", "false"],
    ]);
    fireEvent.click(within(scope).getByRole("radio", { name: "仅成人" }));

    await waitFor(() =>
      expect(within(scope).getByRole("radio", { name: "仅成人" }).getAttribute("aria-checked")).toBe("true"),
    );
    expect(fake.calls("set_safe_mode_scope")[0]?.args).toEqual({ scope: "explicit" });
    expect(seen.at(-1)?.safeModeScope).toBe("explicit");
  });

  it("关掉再打开设置时共用主窗口的提交队列，先选的范围不会在后选的之后写入（#321）", async () => {
    const waiting: (() => void)[] = [];
    const fake = backend({
      set_safe_mode_scope: (args) => {
        const reply = { ...defaults, safeModeScope: args.scope };
        return new Promise((resolve) => waiting.push(() => resolve(reply)));
      },
    });
    const seen: ShellSettingsView[] = [];
    const settings = createShellSettings((view) => seen.push(view));
    const first = render(<SettingsPanel settings={settings} initialTab="safety" safe onSafeMode={() => {}} />);
    fireEvent.click(
      within(await screen.findByRole("radiogroup", { name: "安全模式范围" })).getByRole("radio", { name: "仅成人" }),
    );
    first.unmount();
    render(<SettingsPanel settings={settings} initialTab="safety" safe onSafeMode={() => {}} />);
    fireEvent.click(
      within(await screen.findByRole("radiogroup", { name: "安全模式范围" })).getByRole("radio", {
        name: "轻度及以上",
      }),
    );
    const scopes = () => fake.calls("set_safe_mode_scope").map((c) => c.args.scope);
    await waitFor(() => expect(waiting.length).toBe(1));
    expect(scopes()).toEqual(["explicit"]);
    waiting.shift()!();
    await waitFor(() => expect(scopes()).toEqual(["explicit", "sensitive"]));
    waiting.shift()!();
    await waitFor(() => expect(seen.map((view) => view.safeModeScope)).toEqual(["explicit", "sensitive"]));
    expect(
      within(screen.getByRole("radiogroup", { name: "安全模式范围" }))
        .getByRole("radio", { name: "轻度及以上" })
        .getAttribute("aria-checked"),
    ).toBe("true");
  });

  it("程序设置中列出全局个人近似对应表，可以删除", async () => {
    let listed = entries;
    const fake = backend({
      shared_personal_approx: () => ({ revision: 1, entries: listed, conflicts: [] }),
      edit_shared_approx: ({ edit }) => {
        if (edit.kind !== "remove") throw new Error(`unexpected approx edit: ${edit.kind}`);
        listed = listed.filter((e) => !(e.a.id === edit.a && e.b.id === edit.b));
        return null;
      },
    });
    render(<SettingsPanel hasLibrary initialTab="tags" />);
    fireEvent.click(await screen.findByRole("button", { name: "相近" }));

    const table = await screen.findByRole("table", { name: "相近标签表" });
    const rows = await within(table).findAllByRole("row");
    expect(rows.map((r) => r.textContent)).toEqual(["蓝瞳～天空色相近删除", "蓝瞳～水色瞳不相近删除"]);
    expect(within(rows[0]).getAllByRole("img", { name: "没有外部对应，不参与内置相近标签" })).toHaveLength(1);

    fireEvent.click(within(rows[1]).getByRole("button", { name: "删除" }));

    await waitFor(() =>
      expect(within(screen.getByRole("table", { name: "相近标签表" })).getAllByRole("row")).toHaveLength(1),
    );
    expect(fake.calls("edit_shared_approx")[0]?.args).toEqual({
      edit: { kind: "remove", a: "B", b: "Q" },
      safeMode: true,
    });
  });

  it("首次工作区监视读取失败时仍列出个人近似对应表", async () => {
    backend({
      workspace_status: () => {
        throw { code: "io" };
      },
      shared_personal_approx: () => ({ revision: 1, entries, conflicts: [] }),
    });
    render(<SettingsPanel hasLibrary initialTab="tags" />);
    fireEvent.click(await screen.findByRole("button", { name: "相近" }));

    const table = await screen.findByRole("table", { name: "相近标签表" });
    expect(await within(table).findByText(/天空色/)).toBeTruthy();
  });
});

it("refreshes personal approximate labels when shared display names change", async () => {
  let current = "旧显示名称";
  backend({
    shared_personal_approx: () => ({
      revision: 1,
      conflicts: [],
      entries: [
        {
          a: { id: "a", namespace: "general", name: current, untranslated: false, hasExternal: false },
          b: { id: "b", namespace: "general", name: "另一个标签", untranslated: false, hasExternal: false },
          relation: "similar",
          sources: [],
        },
      ],
    }),
  });
  render(<SettingsPanel hasLibrary initialTab="tags" />);
  fireEvent.click(await screen.findByRole("button", { name: "相近" }));
  await screen.findByText(/旧显示名称/);
  current = "新的共享名称";
  await act(async () => {
    await emit("workspace-changed", { revision: "r2", libraries: [] });
  });
  await screen.findByText(/新的共享名称/);
});

describe("偏好设置备份", () => {
  it("取消恢复预览后每次导出都另选文件，取消另存为不写入", async () => {
    const source = "C:/old.kinshoko-settings";
    const target = "D:/new.kinshoko-settings";
    const destinations = [null, target];
    const fake = backend({
      pick_application_settings: ({ save }) => (save ? (destinations.shift() ?? null) : source),
      preview_application_settings: { fingerprint: "old", safeMode: true },
      export_application_settings: null,
    });
    render(<SettingsPanel initialTab="backup" />);
    fireEvent.click(await screen.findByRole("button", { name: "恢复…" }));
    const preview = await screen.findByRole("group", { name: "确认替换偏好设置" });
    fireEvent.click(within(preview).getByRole("button", { name: "取消" }));
    const save = screen.getByRole<HTMLButtonElement>("button", { name: "导出" });
    fireEvent.click(save);
    await waitFor(() => expect(save.disabled).toBe(false));
    expect(fake.calls("export_application_settings")).toHaveLength(0);
    fireEvent.click(save);
    await waitFor(() =>
      expect(fake.calls("export_application_settings").map((c) => c.args)).toEqual([{ path: target }]),
    );
    expect(screen.getByRole<HTMLInputElement>("textbox", { name: "偏好设置备份文件" }).value).toBe(source);
  });

  it("只在读取兼容备份并确认替换范围后恢复", async () => {
    const fake = backend({
      preview_application_settings: { fingerprint: "fixed-backup", safeMode: true },
      restore_application_settings: {
        settings: { ...defaults, showApproxSource: true },
        safeMode: true,
        problems: [],
      },
    });
    render(<SettingsPanel initialTab="backup" />);
    const file = await screen.findByRole("textbox", { name: "偏好设置备份文件" });
    fireEvent.change(file, { target: { value: "C:/backup/选择.kinshoko-settings" } });
    expect(screen.queryByRole("button", { name: "替换偏好设置" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "读取" }));
    const restore = await screen.findByRole("button", { name: "替换偏好设置" });
    expect(screen.getByText(/备份里没有的名称偏好和相近规则会删除/)).toBeTruthy();
    // 每行都以句号结尾，安全模式那一行也是。
    const lines = [...screen.getByRole("group", { name: "确认替换偏好设置" }).querySelectorAll("p")];
    expect(lines.map((p) => p.textContent)).toEqual([
      "会替换：名称偏好、各图库共用的标签信息、标签分组、相近规则、快捷键、安全模式、标签外观与查看器背景。",
      "备份里没有的名称偏好和相近规则会删除。图库里的原图、备注、标签、分级与文件夹不变。",
      "恢复后的安全模式：开启。",
    ]);
    expect(fake.calls("restore_application_settings").length > 0).toBe(false);
    fireEvent.click(restore);
    expect(await screen.findByText("偏好设置已恢复。名称、查找习惯与快捷键已按备份生效。")).toBeTruthy();
    expect(fake.calls("preview_application_settings")[0]?.args).toEqual({
      source: { kind: "file", path: "C:/backup/选择.kinshoko-settings" },
    });
    expect(fake.calls("restore_application_settings")[0]?.args).toEqual({
      source: { kind: "file", path: "C:/backup/选择.kinshoko-settings" },
      fingerprint: "fixed-backup",
    });
  });

  it("恢复还没回来时改标签外观，只把改的那项叠到恢复的结果上（#321）", async () => {
    let releaseRestore = () => {};
    const backup: ShellSettingsView = { ...defaults, tagDisplay: { style: "bands", high: 0.9, low: 0.2 } };
    const fake = backend({
      preview_application_settings: { fingerprint: "fixed-backup", safeMode: true },
      restore_application_settings: () =>
        new Promise((resolve) => {
          releaseRestore = () => resolve({ settings: backup, safeMode: true, problems: [] });
        }),
      change_setting: ({ change }) => {
        if (change.kind !== "tagDisplay") throw new Error(`unexpected setting change: ${change.kind}`);
        return { ...backup, tagDisplay: change.display };
      },
    });
    render(<SettingsPanel initialTab="backup" />);
    fireEvent.change(await screen.findByRole("textbox", { name: "偏好设置备份文件" }), {
      target: { value: "C:/backup/a.kinshoko-settings" },
    });
    fireEvent.click(screen.getByRole("button", { name: "读取" }));
    fireEvent.click(await screen.findByRole("button", { name: "替换偏好设置" }));
    await tab("标签");
    fireEvent.click(await screen.findByRole("button", { name: "外观" }));
    fireEvent.click(await screen.findByRole("radio", { name: "按出处分组" }));
    releaseRestore();
    await waitFor(() =>
      expect(fake.calls("change_setting")[0]?.args).toEqual({
        change: { kind: "tagDisplay", display: { style: "grouped", high: 0.9, low: 0.2 } },
      }),
    );
    await waitFor(() =>
      expect((screen.getByRole("spinbutton", { name: "高档下限" }) as HTMLInputElement).value).toBe("90"),
    );
  });

  it("恢复排在还没回来的保存之后，迟到的保存不回滚恢复的结果（#321）", async () => {
    let releasePinEdge = () => {};
    // 恢复只换可带走的偏好（钉图边缘是），开机启动这类本机设置不随恢复变。
    const restoredView: ShellSettingsView = { ...defaults, pinEdgeContrast: false, showApproxSource: true };
    const fake = backend({
      change_setting: ({ change }) => {
        if (change.kind !== "pinEdgeContrast") throw new Error(`unexpected setting change: ${change.kind}`);
        return new Promise<ShellSettingsView>((resolve) => {
          releasePinEdge = () => resolve({ ...defaults, pinEdgeContrast: true });
        });
      },
      preview_application_settings: { fingerprint: "fixed-backup", safeMode: true },
      restore_application_settings: { settings: restoredView, safeMode: true, problems: [] },
    });
    const seen: ShellSettingsView[] = [];
    render(<SettingsPanel initialTab="general" onChange={(view) => seen.push(view)} />);
    fireEvent.click(await screen.findByRole("switch", { name: "增强钉图边缘" }));
    await tab("备份");
    fireEvent.change(await screen.findByRole("textbox", { name: "偏好设置备份文件" }), {
      target: { value: "C:/backup/a.kinshoko-settings" },
    });
    fireEvent.click(screen.getByRole("button", { name: "读取" }));
    fireEvent.click(await screen.findByRole("button", { name: "替换偏好设置" }));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(fake.calls("restore_application_settings").length > 0).toBe(false);
    releasePinEdge();
    expect(await screen.findByText(/偏好设置已恢复/)).toBeTruthy();
    expect(seen.map((view) => view.pinEdgeContrast)).toEqual([true, false]);
    await tab("通用");
    expect(screen.getByRole("switch", { name: "增强钉图边缘" }).getAttribute("aria-checked")).toBe("false");
  });
});

describe("设置：分页", () => {
  it("竖排八个分页，导航底部显示版本，切换后显示该页的说明", async () => {
    backend();
    render(<SettingsPanel version="Kinshoko 9.9.9" />);
    const tabs = await screen.findByRole("tablist", { name: "设置分页" });
    expect(
      within(tabs)
        .getAllByRole("tab")
        .map((t) => t.textContent),
    ).toEqual(["通用", "快捷键", "标签", "自动标签", "备份", "安全", "更新", "诊断"]);
    expect(tabs.getAttribute("aria-orientation")).toBe("vertical");
    expect(screen.getByText("Kinshoko 9.9.9")).toBeTruthy();
    expect(screen.getByRole("heading", { name: "通用", level: 3 })).toBeTruthy();
    await tab("安全");
    expect(screen.getByRole("heading", { name: "安全", level: 3 })).toBeTruthy();
    expect(screen.queryByRole("switch", { name: "开机启动" })).toBeNull();
  });

  it("自动打标与模型包在自动标签分页", async () => {
    backend({
      tagging_models: { model: "PixAI Tagger v1.0", selected: null, options: [] },
      tagging_status: { state: "paused" },
    });
    render(<SettingsPanel hasLibrary />);
    await screen.findByRole("switch", { name: "开机启动" });
    await tab("自动标签");
    expect(await screen.findByRole("combobox", { name: "硬件加速" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "导入模型包…" })).toBeTruthy();
    expect(await screen.findByRole("button", { name: "继续" })).toBeTruthy();
  });

  it("可以直接打开自动标签分页", async () => {
    backend({ tagging_models: { model: "PixAI Tagger v1.0", selected: null, options: [] } });
    render(<SettingsPanel initialTab="tagging" />);
    expect(await screen.findByRole("heading", { name: "自动标签", level: 3 })).toBeTruthy();
    expect(await screen.findByText("添加图库后开始")).toBeTruthy();
  });

  it("安全分页的开关跟随并切换主窗口的安全模式", async () => {
    backend();
    let toggled = 0;
    const { rerender } = render(
      <SettingsPanel
        initialTab="safety"
        safe
        onSafeMode={() => {
          toggled++;
        }}
      />,
    );
    const toggle = await screen.findByRole("switch", { name: "安全模式" });
    expect(toggle.getAttribute("aria-checked")).toBe("true");
    expect(screen.getByLabelText("Ctrl+Shift+S")).toBeTruthy();
    fireEvent.click(toggle);
    expect(toggled).toBe(1);
    rerender(
      <SettingsPanel
        initialTab="safety"
        safe={false}
        onSafeMode={() => {
          toggled++;
        }}
      />,
    );
    expect(screen.getByRole("switch", { name: "安全模式" }).getAttribute("aria-checked")).toBe("false");
    expect(screen.getByText("未开启")).toBeTruthy();
  });
});

describe("旧名称在设置窗里逐个确认", () => {
  const plan = (groups = 1): LegacyNameMigrationWorkspace => ({
    libraries: [],
    plan: {
      revision: 1,
      groups: Array.from({ length: groups }, (_, index) => ({
        catalogId: `c${index}`,
        namespace: "general",
        lang: "zh-CN",
        defaultName: "蓝瞳",
        existingPreference: null,
        affectedLibraries: [],
        sources: [],
      })),
    },
  });
  const tags = { inspect_tag_catalog: { libraries: [], catalog: { revision: 1, tags: [], mappings: [] } } };
  const title = "确认旧名称";
  const openNames = async () => {
    expect(await screen.findByText("1 个旧名称待确认")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "逐个确认" }));
    const page = await screen.findByRole("region", { name: title });
    await within(page).findByRole("radio", { name: /跟随默认/ });
    return page;
  };

  it("在右栏换页，不叠对话框；返回后焦点回到进去的按钮，草稿不留", async () => {
    backend({ plan_legacy_names: () => plan(), ...tags });
    render(<SettingsPanel initialTab="tags" />);
    let page = await openNames();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(page.closest(".k-settings")).toBeTruthy();
    const back = within(page).getByRole("button", { name: "返回标签" });
    expect(document.activeElement).toBe(back);
    fireEvent.click(within(page).getByRole("radio", { name: /跟随默认/ }));
    fireEvent.click(back);
    const entry = await screen.findByRole("button", { name: "逐个确认" });
    await waitFor(() => expect(document.activeElement).toBe(entry));
    await waitFor(() => expect(screen.queryByRole("region", { name: title })).toBeNull());
    page = await openNames();
    expect(within(page).getByRole<HTMLInputElement>("radio", { name: /跟随默认/ }).checked).toBe(false);
  });

  it("切到别的分页就放弃这份草稿；还在读时也能离开", async () => {
    let hold = false;
    backend({ plan_legacy_names: () => (hold ? new Promise(() => {}) : plan()), ...tags });
    render(<SettingsPanel initialTab="tags" />);
    await openNames();
    await tab("快捷键");
    await tab("标签");
    expect(screen.queryByRole("region", { name: title })).toBeNull();
    hold = true;
    fireEvent.click(await screen.findByRole("button", { name: "逐个确认" }));
    const page = await screen.findByRole("region", { name: title });
    expect(within(page).getByRole<HTMLButtonElement>("button", { name: "返回标签" }).disabled).toBe(false);
    await tab("快捷键");
    expect(screen.queryByRole("region", { name: title })).toBeNull();
  });

  it("写入期间不能返回、不能切页，并告诉设置窗别关；全部确认后焦点落在当前分页", async () => {
    let finish = () => {};
    let done = false;
    let writes = 0;
    backend({
      plan_legacy_names: () => plan(done ? 0 : 1),
      preview_legacy_names: {
        revision: 1,
        outcomes: [{ catalogId: "c0", lang: "zh-CN", displayName: "蓝瞳", preferenceName: null }],
      },
      confirm_legacy_names: () => {
        writes++;
        return new Promise((resolve) => {
          finish = () => {
            done = true;
            resolve(plan(0));
          };
        });
      },
      ...tags,
    });
    const busy: boolean[] = [];
    render(<SettingsPanel initialTab="tags" onBusyChange={(value) => busy.push(value)} />);
    const page = await openNames();
    expect(busy).toEqual([]);
    fireEvent.click(within(page).getByRole("radio", { name: /跟随默认/ }));
    fireEvent.click(within(page).getByRole("button", { name: "下一个" }));
    const confirm = await within(page).findByRole<HTMLButtonElement>("button", { name: "确认名称" });
    await waitFor(() => expect(confirm.disabled).toBe(false));
    fireEvent.click(confirm);
    fireEvent.click(confirm);
    await waitFor(() => expect(busy).toEqual([true]));
    expect(writes).toBe(1);
    expect(within(page).getByRole<HTMLButtonElement>("button", { name: "返回标签" }).disabled).toBe(true);
    fireEvent.click(screen.getByRole("tab", { name: "快捷键" }));
    expect(screen.getByRole("region", { name: title })).toBeTruthy();
    await act(async () => finish());
    await within(page).findByText("旧名称已确认。");
    expect(busy).toEqual([true, false]);
    fireEvent.click(within(page).getByRole("button", { name: "完成" }));
    // 都确认完，进去的那一行没有了。
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("tab", { name: "标签" })));
  });
});
