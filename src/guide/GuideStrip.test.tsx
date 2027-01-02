import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import type { GuideStep } from "../bindings/GuideStep";
import type { GuideView } from "../bindings/GuideView";
import { fakeBackend } from "../test/backend";
import { GUIDE_STEPS, NO_ACTIVITY, NO_SIGHT } from "./flow";
import { GuideStrip } from "./GuideStrip";
import { onToWindow, tellStrip, type ToWindow } from "./link";

const view = (done: GuideStep[]): GuideView => ({
  shouldOpen: true,
  dismissed: false,
  steps: GUIDE_STEPS.map((step) => ({ step, status: done.includes(step) ? "Completed" : "Pending" })),
});
let stop: () => void;
afterEach(() => stop());

async function strip(done: GuideStep[] = []) {
  const order: string[] = [];
  const heard: ToWindow[] = [];
  const note = (name: string, reply: unknown) => () => {
    order.push(name);
    return reply as never;
  };
  const backend = fakeBackend.typed({
    read_guide: view(done),
    read_guide_activity: NO_ACTIVITY,
    update_guide: note("update_guide", view(done)),
    hide_guide: note("hide_guide", null),
    start_capture: note("start_capture", null),
  });
  await new Promise<void>((ready) => {
    stop = onToWindow((message) => {
      heard.push(message);
      order.push(message.kind);
    }, ready);
  });
  render(<GuideStrip />);
  await waitFor(() => expect(heard).toContainEqual({ kind: "hello" }));
  // 进度和信号读到以后，主窗口报到才开始。
  await waitFor(() => expect(backend.calls("read_guide_activity")).not.toHaveLength(0));
  await act(async () => tellStrip({ kind: "here" }));
  await act(async () => tellStrip({ kind: "sight", sight: { ...NO_SIGHT, page: "wall", captureKey: "F1" } }));
  return { backend, heard, order };
}
const click = (name: string) => act(async () => void fireEvent.click(screen.getByRole("button", { name })));

it("收起时先记下、先告诉主窗口，最后才关自己", async () => {
  const { backend, order } = await strip();
  await screen.findByText("先放几张图进来");
  order.length = 0;
  await click("收起教程");
  await waitFor(() => expect(order).toContain("hide_guide"));
  expect(order.indexOf("gone")).toBeLessThan(order.indexOf("hide_guide"));
  expect(backend.calls("update_guide").map((one) => one.args)).toEqual([{ action: { kind: "close" } }]);
});

it("关窗那一步先问两项；不拨开关直接选好，不写任何设置", async () => {
  const { heard } = await strip(["add", "find", "pin", "shot"]);
  const choices = await screen.findAllByRole("switch");
  expect(choices.map((one) => one.getAttribute("aria-checked"))).toEqual(["true", "false"]);
  await click("选好了");
  await screen.findByText("点右上角的 ×，关掉图库");
  expect(heard.some((one) => one.kind === "setting")).toBe(false);
});

it("拨了开机启动，只把这一项交给主窗口去写", async () => {
  const { heard } = await strip(["add", "find", "pin", "shot"]);
  const autostart = await screen.findByRole("switch", { name: "开机启动" });
  await act(async () => void fireEvent.click(autostart));
  expect(heard.filter((one) => one.kind === "setting")).toEqual([
    { kind: "setting", change: { kind: "autostart", on: true } },
  ]);
});

it("键帽点了和按键一样：截图直接开始框选", async () => {
  const { backend } = await strip(["add", "find", "pin"]);
  fireEvent.click(await screen.findByRole("button", { name: "F1" }));
  await waitFor(() => expect(backend.calls("start_capture")).toHaveLength(1));
});
