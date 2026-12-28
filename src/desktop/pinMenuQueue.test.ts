import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PinMenuAction } from "../ipc";
import { keepsMenuOpen, PinMenuQueue } from "./pinMenuQueue";

/** 每个动作都等测试放行。 */
function gated() {
  const sent: PinMenuAction[] = [];
  const release: (() => void)[] = [];
  const queue = new PinMenuQueue((action) => {
    sent.push(action);
    return new Promise<void>((resolve) => release.push(resolve));
  });
  const settle = async () => {
    release.shift()?.();
    for (let i = 0; i < 4; i++) await Promise.resolve();
  };
  return { queue, sent, settle };
}

describe("钉图菜单里连着做的动作", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it("只有翻转、旋转与透明度做完菜单留着", () => {
    const stays: PinMenuAction[] = ["flipH", "flipV", "rotateCw", "rotateCcw", "opacity:40"];
    const closes: PinMenuAction[] = [
      "lock",
      "actualSize",
      "collect",
      "copy",
      "reveal",
      "openInKinshoko",
      "edgeHide",
      "groupMove",
      "close",
    ];
    expect(stays.filter(keepsMenuOpen)).toEqual(stays);
    expect(closes.filter(keepsMenuOpen)).toEqual([]);
  });

  it("一次只做一个，次序不变；没轮到的透明度只留最后一档", async () => {
    const { queue, sent, settle } = gated();
    for (const action of ["flipH", "opacity:60", "opacity:50", "rotateCw", "opacity:40", "opacity:30"] as const)
      queue.push(action);
    expect(sent).toEqual(["flipH"]);
    for (let i = 0; i < 4; i++) await settle();
    expect(sent).toEqual(["flipH", "opacity:50", "rotateCw", "opacity:30"]);
  });

  it("空着时立刻收尾；还有在做的就等做完", async () => {
    const { queue, settle } = gated();
    const done = vi.fn();
    queue.finish(done);
    expect(done).toHaveBeenCalledTimes(1);
    queue.push("flipH");
    queue.push("flipV");
    queue.finish(done);
    await settle();
    expect(done).toHaveBeenCalledTimes(1);
    await settle();
    expect(done).toHaveBeenCalledTimes(2);
    vi.runAllTimers();
    expect(done).toHaveBeenCalledTimes(2);
  });

  it("有一项一直没有结果时，等一会儿也收尾，没轮到的不再做", async () => {
    const { queue, sent, settle } = gated();
    const done = vi.fn();
    queue.push("flipH");
    queue.push("flipV");
    queue.finish(done);
    vi.advanceTimersByTime(499);
    expect(done).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(done).toHaveBeenCalledTimes(1);
    await settle();
    expect(sent).toEqual(["flipH"]);
    expect(done).toHaveBeenCalledTimes(1);
  });

  it("一项失败不挡住后面的", async () => {
    const send = vi.fn((_action: PinMenuAction) => Promise.resolve());
    send.mockRejectedValueOnce(new Error("坏了"));
    const queue = new PinMenuQueue(send);
    queue.push("flipH");
    queue.push("flipV");
    for (let i = 0; i < 4; i++) await Promise.resolve();
    expect(send.mock.calls).toEqual([["flipH"], ["flipV"]]);
  });
});
