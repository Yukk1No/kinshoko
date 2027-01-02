import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { GuideActivity } from "../bindings/GuideActivity";
import type { GuideStep } from "../bindings/GuideStep";
import type { GuideView } from "../bindings/GuideView";
import { onBackendEvent } from "../ipc/stateEvents";
import { SaveDestinationProvider } from "../library/SaveDestination";
import { createShellSettings } from "../shell/useShellSettings";
import { fakeBackend, shellSettings } from "../test/backend";
import { ToastProvider } from "../ui/Toast";
import { GUIDE_STEPS, NO_ACTIVITY } from "./flow";
import { GuideHost, type GuideHostProps } from "./GuideHost";
import { rememberCourse } from "./memory";

const guide = (shouldOpen: boolean, done: readonly GuideStep[] = []): GuideView => ({
  shouldOpen,
  dismissed: false,
  steps: GUIDE_STEPS.map((step) => ({ step, status: done.includes(step) ? "Completed" : "Pending" })),
});
/** jsdom 不排版：给每个元素一个看得见的位置，教程才认得出界面。 */
beforeEach(() => {
  rememberCourse(null);
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(400, 20, 120, 32));
});
afterEach(() => vi.restoreAllMocks());

async function host({
  shouldOpen = true,
  done = [],
  activity = {},
  ...props
}: Partial<GuideHostProps> & { shouldOpen?: boolean; done?: GuideStep[]; activity?: Partial<GuideActivity> } = {}) {
  const view = guide(shouldOpen, done);
  const backend = fakeBackend.typed({
    read_guide: view,
    read_guide_activity: { ...NO_ACTIVITY, ...activity },
    update_guide: view,
    hide_guide: null,
    shell_settings: shellSettings({
      shortcuts: [{ action: "capture", accelerator: "F1", problem: null }],
    }),
  });
  backend.on("change_setting:autostart" as never, shellSettings({ autostart: true }) as never);
  const told: unknown[] = [];
  const stop = await onBackendEvent("guide-to-window", (message) => told.push(message));
  const settings = createShellSettings();
  await settings.load();
  const all: GuideHostProps = {
    ready: true,
    hasLibrary: true,
    browsing: true,
    settings,
    onBrowse: vi.fn(),
    onMore: vi.fn(),
    practice: null,
    ...props,
  };
  const ui = (patch: Partial<GuideHostProps> = {}) => (
    <ToastProvider>
      <SaveDestinationProvider safe={false}>
        <button type="button" className="k-import">
          导入
        </button>
        <div className="wall">
          <div className="card" data-id="1" aria-selected="true" />
        </div>
        <GuideHost {...all} {...patch} />
      </SaveDestinationProvider>
    </ToastProvider>
  );
  const rendered = render(ui());
  await waitFor(() => expect(backend.calls().map((one) => one.command)).toContain("read_guide_activity"));
  await act(async () => {});
  return {
    backend,
    told,
    onMore: all.onMore,
    onBrowse: all.onBrowse,
    update: (patch: Partial<GuideHostProps>) => rendered.rerender(ui(patch)),
    commands: () => backend.calls().map((one) => one.command),
    stop,
  };
}
const card = () => screen.queryByRole("region", { name: "新手教程" });
const say = () => card()?.querySelector("h2")?.textContent;

it("该教的时候，教程卡在主窗口里出来，从没做完的那一步说起", async () => {
  const { commands } = await host({ done: ["add", "find", "pin"] });
  await waitFor(() => expect(say()).toBe("按 F1，框一块屏幕"));
  // 主窗口开着时从不叫出桌面上的小窗口。
  expect(commands().some((one) => one.includes("show_guide"))).toBe(false);
});

it("老用户什么也不出来，也不发任何事件", async () => {
  const { told } = await host({ shouldOpen: false });
  expect(card()).toBeNull();
  expect(document.querySelector(".guide-over")).toBeNull();
  expect(told).toEqual([]);
});

it("选中了图就教按 P；按成别的键说一声，不拦按键", async () => {
  await host({ done: ["add", "find"] });
  await waitFor(() => expect(say()).toBe("按 P，钉到桌面上"));
  const other = new KeyboardEvent("keydown", { key: "x", bubbles: true, cancelable: true });
  act(() => void document.body.dispatchEvent(other));
  expect(other.defaultPrevented).toBe(false);
  expect(card()!.textContent).toContain("刚才按的是 X");
  const pressed = vi.fn();
  window.addEventListener("keydown", pressed);
  fireEvent.click(screen.getByRole("button", { name: "按 P，钉到桌面上" }));
  window.removeEventListener("keydown", pressed);
  expect(pressed.mock.calls[0][0]).toMatchObject({ key: "p", code: "KeyP" });
});

it("点教程卡不抢走墙上的焦点", async () => {
  await host({ done: ["add", "find", "pin"] });
  await waitFor(() => expect(card()).not.toBeNull());
  expect(fireEvent.mouseDown(card()!)).toBe(false);
});

it("关图库那一步先问两项设置；只有拨了开关才写，收起不写", async () => {
  const { commands, told } = await host({ done: ["add", "find", "pin", "shot"] });
  await waitFor(() => expect(say()).toBe("图库关掉以后"));
  const changes = () => commands().filter((one) => one.startsWith("change_setting"));
  expect(changes()).toEqual([]);
  fireEvent.click(screen.getByRole("switch", { name: "开机启动" }));
  await waitFor(() => expect(changes()).toEqual(["change_setting:autostart"]));
  fireEvent.click(screen.getByRole("button", { name: "选好了" }));
  await waitFor(() => expect(say()).toBe("点右上角的 ×，关掉图库"));
  fireEvent.click(screen.getByRole("button", { name: "收起教程" }));
  await waitFor(() => expect(card()).toBeNull());
  expect(changes()).toHaveLength(1);
  expect(told).toEqual([
    { kind: "cue", cue: { scene: "stayAsk" } },
    { kind: "cue", cue: { scene: "stayClose" } },
    { kind: "gone", early: false },
  ]);
});

it("中途收起：记成先不看，并指出在哪里能再打开", async () => {
  const { backend } = await host({ done: ["add", "find", "pin"] });
  await waitFor(() => expect(card()).not.toBeNull());
  fireEvent.click(screen.getByRole("button", { name: "收起教程" }));
  await waitFor(() =>
    expect(backend.calls("update_guide").map((one) => one.args)).toEqual([{ action: { kind: "close" } }]),
  );
  expect(card()).toBeNull();
});

it("图库关掉又打开：接着走，最后一步做完出来收尾的对话框", async () => {
  const first = await host({ done: ["add", "find", "pin", "shot"] });
  await waitFor(() => expect(say()).toBe("图库关掉以后"));
  fireEvent.click(screen.getByRole("button", { name: "选好了" }));
  await waitFor(() => expect(say()).toBe("点右上角的 ×，关掉图库"));
  // 主窗口真的没了：页面卸掉，只剩存下的记忆。
  first.stop();
  cleanup();

  const { backend, onMore } = await host({ done: ["add", "find", "pin", "shot"], activity: { reopened: true } });
  expect(await screen.findByRole("dialog", { name: "五步都会了" })).toBeTruthy();
  expect(backend.calls("update_guide").map((one) => one.args)).toContainEqual({
    action: { kind: "complete", step: "stay" },
  });
  fireEvent.click(screen.getByRole("button", { name: "看其他功能" }));
  expect(onMore).toHaveBeenCalledOnce();
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
});

it("软件重新启动后，旧的记忆作废", async () => {
  localStorage.setItem(
    "kinshoko.guide.course",
    JSON.stringify({ practice: "shot", base: NO_ACTIVITY, last: NO_ACTIVITY, pinnedAt: NO_ACTIVITY }),
  );
  await host({ shouldOpen: false });
  expect(card()).toBeNull();
  expect(localStorage.getItem("kinshoko.guide.course")).toBeNull();
});

it("从设置里练一步：只出那一步，不重开整套", async () => {
  const { update, commands } = await host({ shouldOpen: false, done: [...GUIDE_STEPS] });
  update({ practice: { step: "shot" } });
  await waitFor(() => expect(say()).toBe("按 F1，框一块屏幕"));
  expect(screen.queryByRole("button", { name: "跳过这步" })).toBeNull();
  expect(commands()).not.toContain("update_guide");
});

it("接着做：撤回先前的收起", async () => {
  const { update, backend } = await host({ shouldOpen: false });
  update({ practice: { step: null } });
  await waitFor(() =>
    expect(backend.calls("update_guide").map((one) => one.args)).toContainEqual({ action: { kind: "reopen" } }),
  );
});

it("带我回去：回到图片页", async () => {
  const { onBrowse } = await host({ browsing: false, done: ["add", "find"] });
  fireEvent.click(await screen.findByRole("button", { name: "带我回去" }));
  expect(onBrowse).toHaveBeenCalledOnce();
});
