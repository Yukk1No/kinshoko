import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { GuideView } from "../bindings/GuideView";
import { SaveDestinationProvider } from "../library/SaveDestination";
import { createShellSettings } from "../shell/useShellSettings";
import { fakeBackend, shellSettings } from "../test/backend";
import { ToastProvider } from "../ui/Toast";
import { GUIDE_STEPS } from "./flow";
import { GuideHost, type GuideHostProps } from "./GuideHost";
import { onToStrip, tellWindow, type ToStrip } from "./link";

const guide = (shouldOpen: boolean): GuideView => ({
  shouldOpen,
  dismissed: false,
  steps: GUIDE_STEPS.map((step) => ({ step, status: "Pending" })),
});
let heard: ToStrip[];
let stop: () => void;
beforeEach(async () => {
  heard = [];
});
afterEach(() => stop?.());

async function host({ shouldOpen = true, ...props }: Partial<GuideHostProps> & { shouldOpen?: boolean } = {}) {
  const backend = fakeBackend.typed({
    read_guide: guide(shouldOpen),
    update_guide: guide(true),
    show_guide: null,
    shell_settings: shellSettings(),
  });
  backend.on("change_setting:autostart" as never, shellSettings({ autostart: true }) as never);
  await new Promise<void>((ready) => {
    stop = onToStrip((message) => heard.push(message), ready);
  });
  const settings = createShellSettings();
  const all: GuideHostProps = {
    ready: true,
    hasLibrary: true,
    browsing: true,
    settings,
    onBrowse: vi.fn(),
    practice: null,
    ...props,
  };
  const ui = (patch: Partial<GuideHostProps> = {}) => (
    <ToastProvider>
      <SaveDestinationProvider safe={false}>
        <button type="button" className="k-import">
          导入
        </button>
        <GuideHost {...all} {...patch} />
      </SaveDestinationProvider>
    </ToastProvider>
  );
  const view = render(ui());
  await waitFor(() => expect(heard.some((one) => one.kind === "here")).toBe(true));
  return {
    backend,
    onBrowse: all.onBrowse,
    update: (patch: Partial<GuideHostProps>) => view.rerender(ui(patch)),
    tell: (message: Parameters<typeof tellWindow>[0]) => act(() => tellWindow(message)),
    commands: () => backend.calls().map((one) => one.command),
  };
}
const over = () => document.querySelector(".guide-over");

it("该教的时候叫出教程条", async () => {
  const { commands } = await host();
  await waitFor(() => expect(commands()).toContain("show_guide"));
});

it("老用户不叫，也什么都不画", async () => {
  const { commands } = await host({ shouldOpen: false });
  await waitFor(() => expect(commands()).toContain("read_guide"));
  await act(async () => {});
  expect(commands()).not.toContain("show_guide");
  expect(over()).toBeNull();
});

it("教程条指哪里才报样子、才画；收走以后就停", async () => {
  const { tell } = await host();
  expect(heard.some((one) => one.kind === "sight")).toBe(false);
  await tell({ kind: "cue", cue: { scene: "addMore", ring: "import" } });
  await waitFor(() => expect(heard.some((one) => one.kind === "sight")).toBe(true));
  expect(over()).not.toBeNull();
  await tell({ kind: "gone", early: false });
  expect(over()).toBeNull();
});

it("等着按 P 时按错键会说；别的时候不管", async () => {
  const { tell } = await host();
  await tell({ kind: "cue", cue: { scene: "find" } });
  fireEvent.keyDown(document.body, { key: "o" });
  await tell({ kind: "cue", cue: { scene: "pinKey", key: "pin" } });
  fireEvent.keyDown(document.body, { key: "p" });
  fireEvent.keyDown(document.body, { key: "c", ctrlKey: true });
  fireEvent.keyDown(document.body, { key: "x" });
  await waitFor(() => expect(heard.filter((one) => one.kind === "wrongKey")).toEqual([{ kind: "wrongKey", key: "X" }]));
});

it("只有画师拨了开关才写设置", async () => {
  const { tell, commands } = await host();
  await tell({ kind: "cue", cue: { scene: "stayAsk" } });
  await tell({ kind: "gone", early: true });
  expect(commands().filter((one) => one.startsWith("change_setting"))).toEqual([]);
  await tell({ kind: "setting", change: { kind: "autostart", on: true } });
  await waitFor(() =>
    expect(commands().filter((one) => one.startsWith("change_setting"))).toEqual(["change_setting:autostart"]),
  );
});

it("从设置里练一步：叫出教程条并说明是哪一步，不重开整套", async () => {
  const { update, commands } = await host({ shouldOpen: false });
  update({ practice: { step: "shot" } });
  await waitFor(() => expect(heard).toContainEqual({ kind: "here", practice: "shot" }));
  expect(commands()).toContain("show_guide");
  expect(commands()).not.toContain("update_guide");
});

it("接着做：撤回先前的收起", async () => {
  const { update, backend } = await host({ shouldOpen: false });
  update({ practice: { step: null } });
  await waitFor(() =>
    expect(backend.calls("update_guide").map((one) => one.args)).toEqual([{ action: { kind: "reopen" } }]),
  );
});

it("带我回去：没有对话框时回到图片页", async () => {
  const { tell, onBrowse } = await host({ browsing: false });
  await tell({ kind: "back" });
  expect(onBrowse).toHaveBeenCalledOnce();
  expect(screen.queryByRole("dialog")).toBeNull();
});

it("图库还没打开时点示例图，告诉教程条没放成", async () => {
  const { tell } = await host();
  await tell({ kind: "samples" });
  await waitFor(() => expect(heard.some((one) => one.kind === "samplesFailed")).toBe(true));
});
