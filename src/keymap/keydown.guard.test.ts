import { act, cleanup, fireEvent, renderHook, screen } from "@testing-library/react";
import type { RefObject } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ImportControl } from "../library/ImportMenu";
import { ToastProvider, useToast } from "../ui/Toast";
import { usePasteShortcut } from "../wall/wallInteractions";
import { useImportShortcut } from "../workspace/useImportShortcut";
import { useInspectorShortcut } from "../workspace/useInspectorShortcut";
import { noOverlayOpen, overlayOpen } from "./overlay";

const sources = import.meta.glob<string>(["../**/*.{ts,tsx}", "!../**/*.test.*", "!../test/**"], {
  query: "?raw",
  import: "default",
  eager: true,
});

// 同目录的文件键以 `./` 开头，其余以 `../` 开头；统一成仓库里的路径。
const srcPath = (key: string) => key.replace(/^\.\//, "src/keymap/").replace(/^\.\.\//, "src/");

// #839 §3.1：窗口或文档级的 keydown 监听只留这几处，每处写明为什么不走页面内快捷键注册表。
// 新的页面内快捷键进 `registry.ts` 的声明表、用 `usePageKeymap` 接入；确实要加监听时，在这里登记并写理由。
const KEYDOWN_LISTENERS = new Map<string, string>([
  ["src/keymap/usePageKeymap.ts", "注册表的窗口级接入点本身"],
  [
    "src/desktop/CaptureOverlay.tsx",
    "截图窗口是独立页面；键位登记在声明表的 capture 作用域，Enter 落在 dock 按钮上时要让给按钮（#839 D-K2）",
  ],
  ["src/shell/paneFit.ts", "浮动面板按 Esc 收起，属于“Esc 收起浮层”一类（#839 D-K1，K-2 处理）"],
  ["src/pixiv/usePixivTray.ts", "捕获阶段任意按键取消测量，是交互状态，不是快捷键"],
  ["src/ipc/fileDrop.ts", "拖动中按 Esc 取消，捕获阶段，只在拖动期间存在"],
  ["src/library/folderDrag.ts", "拖动中按 Esc 取消，捕获阶段，只在拖动期间存在"],
  [
    "src/ui/PickerPopover.tsx",
    "选择浮层开着、焦点在触发器上时按 Esc 只收浮层：触发器由调用方画，监听挂在触发器上，只在开着时存在（#839 D-K1）",
  ],
  ["src/ui/dialogOrigin.ts", "对话框动画的组件内部键盘协议，捕获阶段"],
  ["src/ui/menu/cascade.ts", "菜单键盘导航的组件内部协议，捕获阶段"],
  [
    "src/guide/GuideHost.tsx",
    "教程等画师按 P 时，认出按成了别的键或被输入法拦下，只在教程卡上说一声、不处理按键；捕获阶段，只在那一幕存在",
  ],
  ["src/App.fixtures.tsx", "测试夹具"],
]);

const KEYDOWN_LISTENER = /addEventListener\(\s*["'`]keydown["'`]/g;
// 输入法守卫只在 `src/keymap/` 实现一次（`isImeComposing`）；别处用 `isComposingKey` 或 KeymapRegistry。
const IME_CHECK = /\bisComposing\b|\b(?:keyCode|which)\s*[!=]==?\s*229\b|\b229\s*[!=]==?\s*[\w.]*\b(?:keyCode|which)\b/;

describe("窗口级按键监听护栏", () => {
  it("keydown 监听只出现在登记过的文件里，每个文件一处", () => {
    const found = new Map<string, number>();
    for (const [key, source] of Object.entries(sources)) {
      const count = source.match(KEYDOWN_LISTENER)?.length ?? 0;
      if (count > 0) found.set(srcPath(key), count);
    }
    const unlisted = [...found.keys()].filter((path) => !KEYDOWN_LISTENERS.has(path));
    const repeated = [...found].filter(([, count]) => count > 1).map(([path]) => path);
    const stale = [...KEYDOWN_LISTENERS.keys()].filter((path) => !found.has(path));
    expect({ unlisted, repeated, stale }).toEqual({ unlisted: [], repeated: [], stale: [] });
  });

  it("输入法判断只出现在 src/keymap/ 里", () => {
    const offenders = Object.entries(sources)
      .map(([key, source]) => [srcPath(key), source] as const)
      .filter(([path, source]) => !path.startsWith("src/keymap/") && IME_CHECK.test(source))
      .map(([path]) => path);
    expect(offenders).toEqual([]);
  });

  it("扫描规则认得出违规写法", () => {
    expect('window.addEventListener("keydown", onKey)'.match(KEYDOWN_LISTENER)).toHaveLength(1);
    expect("document.addEventListener(\n  'keydown',\n  onKey, true)".match(KEYDOWN_LISTENER)).toHaveLength(1);
    expect('window.addEventListener("keyup", onKey)'.match(KEYDOWN_LISTENER)).toBeNull();
    expect(IME_CHECK.test("if (e.nativeEvent.isComposing) return;")).toBe(true);
    expect(IME_CHECK.test("if (event.keyCode === 229) return;")).toBe(true);
    expect(IME_CHECK.test("if (isComposingKey(e)) return;")).toBe(false);
    expect(IME_CHECK.test("// 不弹浏览器菜单（#229）")).toBe(false);
  });
});

function overlay(role: string, attributes: Record<string, string> = {}, root: ParentNode = document.body) {
  const element = document.createElement("div");
  element.setAttribute("role", role);
  for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value);
  root.append(element);
  return element;
}

describe("共用的“浮层开着”判断", () => {
  afterEach(() => document.body.replaceChildren());
  it("ignores menus inside hidden or inert containers", () => {
    for (const attribute of ["hidden", "inert"]) overlay("menu", {}, overlay("group", { [attribute]: "" }));
    expect(noOverlayOpen()).toBe(true);
    overlay("dialog");
    expect(noOverlayOpen()).toBe(false);
  });

  it("对话框、提醒对话框、菜单都算，行内浮层也算", () => {
    expect(overlayOpen()).toBe(false);
    expect(noOverlayOpen()).toBe(true);
    for (const role of ["dialog", "alertdialog", "menu"]) {
      const element = overlay(role);
      expect(overlayOpen()).toBe(true);
      expect(noOverlayOpen()).toBe(false);
      element.remove();
    }
    overlay("listbox");
    expect(overlayOpen()).toBe(false);
  });

  it("可以只查一棵子树", () => {
    const root = document.createElement("div");
    overlay("menu", {}, root);
    expect(overlayOpen(root)).toBe(true);
    expect(overlayOpen()).toBe(false);
  });
});

describe("对话框或菜单开着时，图片墙的快捷键不响应", () => {
  afterEach(() => {
    cleanup();
    document.body.replaceChildren();
  });

  function mountShortcuts() {
    const toggle = vi.fn();
    const files = vi.fn();
    const paste = vi.fn();
    const scroller = document.createElement("div");
    document.body.append(scroller);
    const control = { current: { files } as unknown as ImportControl } satisfies RefObject<ImportControl | null>;
    renderHook(() => {
      useInspectorShortcut(toggle, false);
      useImportShortcut(control, false);
      usePasteShortcut({ onPaste: paste, viewerOpen: false, getScroller: () => scroller });
    });
    const press = () => {
      fireEvent.keyDown(document.body, { key: "i" });
      fireEvent.keyDown(document.body, { key: "o", ctrlKey: true });
      fireEvent.keyDown(document.body, { key: "v", ctrlKey: true });
    };
    return { toggle, files, paste, press };
  }

  it("没有浮层时 I、Ctrl+O 和 Ctrl+V 都响应", () => {
    const { toggle, files, paste, press } = mountShortcuts();
    press();
    expect(toggle).toHaveBeenCalledTimes(1);
    expect(files).toHaveBeenCalledTimes(1);
    expect(paste).toHaveBeenCalledTimes(1);
  });

  it.each(["success", "error"] as const)("%s 轻提示显示时 Ctrl+V 和 Ctrl+O 立即导入", async (tone) => {
    const { files, paste, press } = mountShortcuts();
    const { result } = renderHook(useToast, { wrapper: ToastProvider });
    act(() => {
      result.current.show({ title: "导入结果", tone });
    });
    await screen.findByText("导入结果");
    press();
    expect.soft(paste).toHaveBeenCalledTimes(1);
    expect.soft(files).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["右键菜单", "menu", {}],
    ["智能文件夹条件纸签", "dialog", { class: "k-popup search-lead-card" }],
    ["提醒对话框", "alertdialog", {}],
    ["模态对话框", "dialog", { "aria-modal": "true" }],
    // 行内浮层（查找框的相近标签、别名编辑）不是模态，但这里沿用宽口径（#839 D-K3=A）。
    ["行内浮层", "dialog", {}],
  ])("%s与轻提示同时显示时 I、Ctrl+O 和 Ctrl+V 都不响应", (_name, role, attributes) => {
    const { toggle, files, paste, press } = mountShortcuts();
    overlay("dialog", { class: "k-toast", "aria-modal": "false" });
    const element = overlay(role, attributes);
    press();
    expect(toggle).not.toHaveBeenCalled();
    expect(files).not.toHaveBeenCalled();
    expect(paste).not.toHaveBeenCalled();

    element.remove();
    press();
    expect(paste).toHaveBeenCalledTimes(1);
    expect(toggle).toHaveBeenCalledTimes(1);
    expect(files).toHaveBeenCalledTimes(1);
  });
});

it("行内重命名和 Dock 的 Esc 由 escapeKey 协调", () => {
  for (const path of ["../ui/NameInput.tsx", "../ui/Dock.tsx"]) {
    expect(sources[path], path).not.toMatch(/["']Escape["']/);
    expect(sources[path], path).toMatch(/\bescapeKey\(/);
  }
});
