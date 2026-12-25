// 应用壳设置（#321）：标签外观草稿跨恢复时怎样叠在已接受的设置上。
import { describe, expect, it } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ShellSettingsView } from "../bindings/ShellSettingsView";
import type { TagDisplay } from "../bindings/TagDisplay";
import { backend, defaults } from "../settings/SettingsPanel.fixtures";
import { pushStateChanged } from "../test/stateChanged";
import { createShellSettings, useShellSettings } from "./useShellSettings";

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("标签外观草稿", () => {
  it("恢复之前的外观保存失败，只清掉那一段的草稿；恢复之后排着的改动照样显示并写入", async () => {
    const backup: ShellSettingsView = { ...defaults, tagDisplay: { style: "bands", high: 0.9, low: 0.2 } };
    const replies: Record<string, (() => void)[]> = { tag: [], restore: [] };
    const sent: TagDisplay[] = [];
    let failNextTag = true;
    backend({
      change_setting: ({ change }) => {
        if (change.kind !== "tagDisplay") throw new Error(`unexpected setting change: ${change.kind}`);
        const display = change.display;
        sent.push(display);
        const fail = failNextTag;
        failNextTag = false;
        return new Promise<ShellSettingsView>((resolve, reject) =>
          replies.tag.push(() => (fail ? reject("无法写入设置文件") : resolve({ ...backup, tagDisplay: display }))),
        );
      },
      restore_application_settings: () =>
        new Promise((resolve) =>
          replies.restore.push(() => resolve({ settings: backup, safeMode: true, problems: [] })),
        ),
    });
    const settings = createShellSettings();
    await settings.load();
    settings.changeTagDisplay({ high: 0.85 });
    const restored = settings.restore({ kind: "file", path: "C:/backup/a.kinshoko-settings" }, "fixed-backup");
    settings.changeTagDisplay({ style: "grouped" });
    expect(settings.state().tagDraft?.style).toBe("grouped");
    await tick();
    replies.tag.shift()!();
    await tick();
    expect(settings.state().tagDraft?.style).toBe("grouped");
    replies.restore.shift()!();
    await restored;
    await tick();
    expect(settings.state().tagDraft).toEqual({ style: "grouped", high: 0.9, low: 0.2 });
    replies.tag.shift()!();
    await tick();
    expect(sent.at(-1)).toEqual({ style: "grouped", high: 0.9, low: 0.2 });
    expect(settings.state().tagDraft).toBeNull();
    expect(settings.state().view?.tagDisplay).toEqual({ style: "grouped", high: 0.9, low: 0.2 });
  });
});

describe("快捷键的注册状态在后台变了", () => {
  it("离开游戏后有键没注册回来：开着的设置重读，标出原因；下次恢复了又去掉", async () => {
    const withProblem = (taken: boolean): ShellSettingsView => ({
      ...defaults,
      shortcuts: defaults.shortcuts.map((binding) => ({ ...binding, problem: taken ? { kind: "taken" } : null })),
    });
    let taken = false;
    backend({ shell_settings: () => Promise.resolve(withProblem(taken)) });
    const { result } = renderHook(() => useShellSettings());
    await waitFor(() => expect(result.current.view?.shortcuts[0].problem).toBeNull());
    await tick();

    for (taken of [true, false]) {
      await act(() => pushStateChanged(["shortcuts"]));
      await waitFor(() =>
        expect(result.current.view?.shortcuts.map((binding) => binding.problem?.kind ?? null)).toEqual(
          defaults.shortcuts.map(() => (taken ? "taken" : null)),
        ),
      );
    }
  });
});

describe("useShellSettings 加载失败文案", () => {
  it("读取设置失败时经过 errorText 翻译，不直接显示 [object Object]（#716）", async () => {
    backend({
      shell_settings: () => Promise.reject({ code: "io", detail: "disk error" }),
    });
    const { result } = renderHook(() => useShellSettings());
    await waitFor(() => expect(result.current.loadError).not.toBeNull());
    expect(result.current.loadError).not.toContain("[object Object]");
    expect(result.current.loadError).toContain("disk error");
  });
});
