// 主窗口唯一的打标反馈（#175）：一轮的结果按 id 只弹一次、开机遮罩退场后才弹、圆钮的外圈与预计用时、点击与右键。
import { StrictMode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { emit } from "@tauri-apps/api/event";
import type { TaggingCompletion } from "../bindings/TaggingCompletion";
import type { TaggingSnapshot } from "../bindings/TaggingSnapshot";
import type { TaggingWave } from "../bindings/TaggingWave";
import { i18n } from "../i18n";
import { fakeBackend } from "../test/backend";
import { TaggingActivity } from "./TaggingActivity";
import { TaggingFeedbackProvider, type TaggingSlot, useTaggingButtonShown } from "./TaggingFeedbackProvider";

let fake: ReturnType<typeof fakeBackend.typed>;
function backend(first: TaggingSnapshot | (() => TaggingSnapshot)) {
  fake = fakeBackend.typed({ tagging_status: first, tagging_pause: null, tagging_resume: null });
}

let revision = 0;
/** 带轮次信息的快照；版本自动往上加。 */
function snap(status: TaggingSnapshot, wave: TaggingWave | null, last: TaggingCompletion | null = null) {
  revision += 1;
  return { ...status, feedback: { revision, wave, last } } as TaggingSnapshot;
}
const wave = (id: string, inputOpen: boolean, tagged: number, progress: number | null = null): TaggingWave => ({
  id,
  inputOpen,
  tagged,
  progress,
});
const result = (id: string, count: number, partial = false, ago = 0): TaggingCompletion => ({
  id,
  count,
  partial,
  finishedAtMs: Date.now() - ago,
});
const running = (done = 0, remaining = 10): TaggingSnapshot => ({
  state: "running",
  model: "PixAI",
  device: "directMl",
  gpu: null,
  tagged: done,
  done,
  remaining,
});
const idle: TaggingSnapshot = {
  state: "idle",
  model: "PixAI",
  device: "directMl",
  gpu: null,
  tagged: 0,
  unknown: 0,
  failed: { unreadable: 0, crashed: 0 },
};

const push = (status: TaggingSnapshot) => act(() => emit("tagging-status", status));
const settled = () => waitFor(() => expect(fake.calls("tagging_status").length).toBeGreaterThan(0));
const toasts = () => [...document.querySelectorAll(".k-toast-title")].map((t) => t.textContent ?? "");
const finished = () => toasts().filter((t) => t.startsWith("自动标签：已完成")).length;
const arc = () => document.querySelector(".k-tagging-ring .k-tagging-arc")?.getAttribute("stroke-dasharray") ?? null;
const button = () => document.querySelector<HTMLButtonElement>(".k-tagging-activity");

function tree(ready: boolean, onOpenSettings: () => void) {
  return (
    <TaggingFeedbackProvider ready={ready} onOpenSettings={onOpenSettings}>
      <TaggingActivity />
    </TaggingFeedbackProvider>
  );
}
function mount({ ready = true, strict = false } = {}) {
  const onOpenSettings = vi.fn();
  const view = render(strict ? <StrictMode>{tree(ready, onOpenSettings)}</StrictMode> : tree(ready, onOpenSettings));
  return { ...view, onOpenSettings, ready: (next: boolean) => view.rerender(tree(next, onOpenSettings)) };
}

afterEach(async () => {
  localStorage.clear();
  vi.useRealTimers();
  vi.restoreAllMocks();
  await i18n.changeLanguage("zh-CN");
});

describe("一轮的结果只弹一次（#175）", () => {
  it("一轮跨过几次空档只在结算后弹一次，写这一轮成功的张数", async () => {
    backend(idle);
    mount();
    await settled();
    await push(snap(running(0), wave("w1", true, 0)));
    await push(snap(idle, wave("w1", true, 2)));
    await push(snap(running(2), wave("w1", true, 2)));
    await push(snap(idle, wave("w1", false, 3)));
    expect(finished()).toBe(0);
    await push(snap(idle, null, result("w1", 3)));
    await waitFor(() => expect(toasts()).toEqual(["自动标签：已完成 3 张"]));
    // 同一个结果再推送、或之后别的变化带着它：不再弹。
    await push(snap(idle, null, result("w1", 3)));
    await push(snap({ state: "paused" }, null, result("w1", 3)));
    expect(finished()).toBe(1);
  });

  it("一条 Running 也没收到（都错过了）也照样弹一次", async () => {
    backend(snap(idle, wave("w2", true, 0)));
    mount();
    await settled();
    await push(snap(idle, null, result("w2", 2)));
    await waitFor(() => expect(toasts()).toEqual(["自动标签：已完成 2 张"]));
  });

  it("版本比已收到的低的推送不要：不会因此弹出旧结果", async () => {
    backend(snap(idle, null, result("old", 4, false, 60_000)));
    mount();
    await settled();
    const late = { ...idle, feedback: { revision: 0, wave: null, last: result("late", 1) } } as TaggingSnapshot;
    await push(late);
    await push(snap(idle, null, result("old", 4, false, 60_000)));
    expect(finished()).toBe(0);
  });

  it("第一次读到刚结算的结果（5 秒内）照样弹；超过 5 秒的当作已有的，之后再推送也不补弹", async () => {
    backend(snap(idle, null, result("fresh", 5, false, 2_000)));
    const first = mount();
    await waitFor(() => expect(toasts()).toEqual(["自动标签：已完成 5 张"]));
    first.unmount();
    localStorage.clear();

    backend(snap(idle, null, result("stale", 6, false, 6_000)));
    mount();
    await settled();
    await push(snap(idle, null, result("stale", 6, false, 6_000)));
    await act(async () => {});
    expect(finished()).toBe(0);
  });

  it("开机遮罩还在时先留着，退场后才弹，完整显示 5 秒", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    backend(idle);
    const view = mount({ ready: false });
    await settled();
    await push(snap(idle, null, result("splash", 7)));
    await act(async () => {
      vi.advanceTimersByTime(8_000);
    });
    expect(finished()).toBe(0);
    view.ready(true);
    await waitFor(() => expect(toasts()).toEqual(["自动标签：已完成 7 张"]));
    await act(async () => {
      vi.advanceTimersByTime(4_500);
    });
    expect(finished()).toBe(1);
    await act(async () => {
      vi.advanceTimersByTime(1_000);
    });
    await waitFor(() => expect(finished()).toBe(0));
  });

  it("StrictMode、换语言、重新挂载都不重弹；张数相同、id 不同的两轮各弹一次", async () => {
    backend(snap(idle, null, result("a", 2)));
    const first = mount({ strict: true });
    await waitFor(() => expect(finished()).toBe(1));
    await act(() => i18n.changeLanguage("en"));
    await act(() => i18n.changeLanguage("zh-CN"));
    expect(toasts().length).toBe(1);
    first.unmount();
    mount();
    await settled();
    await act(async () => {});
    expect(finished()).toBe(0);
    await push(snap(idle, null, result("b", 2)));
    await waitFor(() => expect(finished()).toBe(1));
  });

  it("结果提示不关掉常驻的出错提示；换页不重弹", async () => {
    backend(snap({ state: "failed", reason: { code: "message", message: "常驻的原因" } }, null));
    const onOpenSettings = vi.fn();
    const at = (slot: TaggingSlot) => (
      <TaggingFeedbackProvider slot={slot} onOpenSettings={onOpenSettings}>
        <TaggingActivity slot={slot} />
      </TaggingFeedbackProvider>
    );
    const view = render(at("wall"));
    await waitFor(() => expect(toasts()).toEqual(["自动标签出错：常驻的原因"]));
    await push(snap(idle, null, result("kept", 2)));
    await waitFor(() => expect(finished()).toBe(1));
    view.rerender(at("subscriptions"));
    view.rerender(at("empty"));
    await act(async () => {});
    expect(toasts().sort()).toEqual(["自动标签出错：常驻的原因", "自动标签：已完成 2 张"].sort());
  });

  it("只是在加载模型、还没有这一轮时，空页上不单独放圆钮", async () => {
    let solo: boolean | null = null;
    function Probe() {
      solo = useTaggingButtonShown().solo;
      return null;
    }
    backend({ state: "starting" });
    render(
      <TaggingFeedbackProvider onOpenSettings={vi.fn()}>
        <Probe />
      </TaggingFeedbackProvider>,
    );
    await settled();
    await waitFor(() => expect(solo).toBe(false));
    await push(snap({ state: "starting" }, wave("load", true, 0)));
    await waitFor(() => expect(solo).toBe(true));
    await push(
      snap({ state: "needsDownload", model: "x", size: 1, downloaded: 0, fallback: null, cancelled: false }, null),
    );
    await waitFor(() => expect(solo).toBe(true));
  });

  it("这一轮一张也没成功（没有结果）时不弹完成提示", async () => {
    backend(snap(running(0), wave("zero", true, 0)));
    mount();
    await settled();
    await push(snap(idle, null, null));
    await push(snap({ state: "failed", reason: { code: "message", message: "看得见的下一条" } }, null));
    await waitFor(() => expect(toasts()).toContain("自动标签出错：看得见的下一条"));
    expect(finished()).toBe(0);
  });

  it("有图或图库没能处理时同一条改成普通语气，补一句说明，不另弹", async () => {
    backend(idle);
    mount();
    await settled();
    await push(snap(idle, null, result("partial", 3, true)));
    await waitFor(() => expect(toasts()).toEqual(["自动标签：已完成 3 张"]));
    const toast = document.querySelector<HTMLElement>(".k-toast");
    expect(toast?.dataset.tone).toBe("info");
    expect(toast?.textContent).toContain("部分图片或图库暂时无法处理");
  });

  it("读不到打标状态时报一次原因", async () => {
    fake = fakeBackend.typed({
      tagging_status: () => {
        throw { code: "message", message: "后端没有回应" };
      },
    });
    mount();
    await waitFor(() => expect(toasts()).toEqual(["无法读取自动标签状态：后端没有回应"]));
  });
});

describe("圆钮的外圈与预计用时（#175）", () => {
  it("同一轮里分母变大、又开始收图时留着已画的弧，改成不定态，追上后再往前；空档与核对不画满", async () => {
    backend(snap(running(5, 5), wave("w", false, 5, 0.5)));
    mount();
    await waitFor(() => expect(arc()).toBe("50 100"));
    expect(button()?.dataset.pending).toBeUndefined();
    await push(snap(running(6, 9), wave("w", false, 6, 0.4)));
    await waitFor(() => expect(button()?.dataset.pending).toBe("true"));
    expect(arc()).toBe("50 100");
    expect(button()?.getAttribute("aria-label")).toBe("暂停自动标签：正在自动加标签，已完成 6 张");
    await push(snap(running(8, 5), wave("w", false, 8, 0.6)));
    await waitFor(() => expect(arc()).toBe("60 100"));
    expect(button()?.dataset.pending).toBeUndefined();
    await push(snap(running(8, 5), wave("w", true, 8)));
    await waitFor(() => expect(button()?.dataset.pending).toBe("true"));
    expect(arc()).toBe("60 100");
    await push(snap(idle, wave("w", true, 9)));
    await screen.findByRole("button", { name: "自动标签：等待新图，已完成 9 张，打开自动标签设置" });
    expect(arc()).toBe("60 100");
    await push(snap(idle, wave("w", false, 9)));
    await screen.findByRole("button", { name: "自动标签：正在核对自动标签，已完成 9 张，打开自动标签设置" });
    expect(arc()).toBe("60 100");
    // 新的一轮从头画。
    await push(snap(running(0, 4), wave("next", false, 0, 0.2)));
    await waitFor(() => expect(arc()).toBe("20 100"));
  });

  it("收图期间按目前已知的总数画弧，新图进来时跟着变短；收完重新数过后才只前进不后退", async () => {
    // 先来 2 张、打完 1 张：50%。
    backend(snap(running(1, 1), wave("w", true, 1, 0.5)));
    mount();
    await waitFor(() => expect(arc()).toBe("50 100"));
    expect(button()?.dataset.pending).toBeUndefined();
    // 总数还会变：悬停只写已完成几张，不写剩余。
    expect(button()?.getAttribute("aria-label")).toBe("暂停自动标签：正在自动加标签，已完成 1 张");
    // 又来 98 张：不卡在 50%。
    await push(snap(running(2, 98), wave("w", true, 2, 0.02)));
    await waitFor(() => expect(arc()).toBe("2 100"));
    await push(snap(running(40, 10), wave("w", true, 40, 0.8)));
    await waitFor(() => expect(arc()).toBe("80 100"));
    // 收图结束、还没重新数：弧停在原处。
    await push(snap(running(41, 9), wave("w", false, 41)));
    await waitFor(() => expect(button()?.dataset.pending).toBe("true"));
    expect(arc()).toBe("80 100");
    // 数过之后按最终总数画，收图时画过的更长也不算数；从这里起只前进不后退。
    await push(snap(running(42, 58), wave("w", false, 42, 0.42)));
    await waitFor(() => expect(arc()).toBe("42 100"));
    expect(button()?.dataset.pending).toBeUndefined();
    await push(snap(running(43, 77), wave("w", false, 43, 0.36)));
    await waitFor(() => expect(button()?.dataset.pending).toBe("true"));
    expect(arc()).toBe("42 100");
  });

  it("空档里开始收图后，下一批按新的总数画，不停在空档前的弧上", async () => {
    backend(snap(running(9, 1), wave("w", false, 9, 0.9)));
    mount();
    await waitFor(() => expect(arc()).toBe("90 100"));
    await push(snap(idle, wave("w", true, 10)));
    await waitFor(() => expect(button()?.dataset.pending).toBe("true"));
    expect(arc()).toBe("90 100");
    await push(snap(running(10, 40), wave("w", false, 10, 0.2)));
    await waitFor(() => expect(arc()).toBe("20 100"));
    expect(button()?.dataset.pending).toBeUndefined();
  });

  it.each<[string, TaggingSnapshot]>([
    ["暂停", { state: "paused" }],
    ["全屏让出", { state: "yieldedToFullScreen" }],
    ["出错", { state: "failed", reason: { code: "system", detail: "超时" } }],
  ])("%s时收过图，恢复后按新的总数画，不停在之前的弧上", async (_, stopped) => {
    backend(snap(running(9, 1), wave("w", false, 9, 0.9)));
    mount();
    await waitFor(() => expect(arc()).toBe("90 100"));
    await push(snap(stopped, wave("w", true, 9)));
    await push(snap(stopped, wave("w", false, 9)));
    await push(snap(running(10, 40), wave("w", false, 10, 0.2)));
    await waitFor(() => expect(arc()).toBe("20 100"));
    expect(button()?.dataset.pending).toBeUndefined();
  });

  it("同一轮中途重新加载模型时留着已画的弧，加载中暂停也停在那里", async () => {
    backend(snap(running(6, 4), wave("w", false, 6, 0.6)));
    mount();
    await waitFor(() => expect(arc()).toBe("60 100"));
    await push(snap({ state: "starting", device: "directMl" }, wave("w", true, 6)));
    await waitFor(() => expect(button()?.dataset.pending).toBe("true"));
    expect(arc()).toBe("60 100");
    await push(snap({ state: "paused" }, wave("w", true, 6)));
    await waitFor(() => expect(button()?.dataset.pending).toBeUndefined());
    expect(arc()).toBe("60 100");
  });

  it("预计用时不把空档算进每张的用时", async () => {
    let now = 0;
    vi.spyOn(performance, "now").mockImplementation(() => now);
    backend(snap(running(0, 100), wave("eta", false, 0, 0.01)));
    mount();
    await screen.findByRole("button", { name: "暂停自动标签：还剩 100 张" });
    await act(async () => {});
    for (let done = 1; done <= 3; done++) {
      now += 6_000;
      await push(snap(running(done, 100 - done), wave("eta", false, done, 0.02 * done)));
    }
    await screen.findByRole("button", { name: "暂停自动标签：还剩 97 张，约 10 分钟" });
    await push(snap(idle, wave("eta", false, 3)));
    now += 600_000;
    await push(snap(running(4, 96), wave("eta", false, 4, 0.1)));
    await screen.findByRole("button", { name: "暂停自动标签：还剩 96 张，约 10 分钟" });
  });
});

describe("没有用显卡、要等很久时说一声", () => {
  const cpu = (done: number, remaining: number): TaggingSnapshot =>
    ({ ...running(done, remaining), device: "cpu" }) as TaggingSnapshot;
  const estimates = () => toasts().filter((t) => t.startsWith("自动标签还需约"));
  let now = 0;
  function clock() {
    now = 0;
    vi.spyOn(performance, "now").mockImplementation(() => now);
  }
  /** 从头打一轮，每张 48 秒，打完 `done` 张。 */
  async function tagImages(id: string, total: number, done: number) {
    await push(snap(cpu(0, total), wave(id, false, 0, 0)));
    for (let n = 1; n <= done; n++) {
      now += 48_000;
      await push(snap(cpu(n, total - n), wave(id, false, n, n / total)));
    }
  }

  it("打完第一张就写大概还要多久，这一轮只说一次", async () => {
    clock();
    backend(idle);
    mount();
    await settled();
    await tagImages("w", 58, 1);
    await waitFor(() => expect(estimates()).toEqual(["自动标签还需约 46 分钟"]));
    expect(document.querySelector(".k-toast")?.textContent).toContain("还剩 57 张，期间可以照常使用");
    now += 48_000;
    await push(snap(cpu(2, 56), wave("w", false, 2, 0.03)));
    await act(async () => {});
    expect(estimates()).toHaveLength(1);
  });

  it("记得上一次的速度：下一轮一开始就说", async () => {
    clock();
    backend(idle);
    const first = mount();
    await settled();
    await tagImages("one", 3, 2);
    expect(estimates()).toEqual([]);
    first.unmount();
    backend(idle);
    mount();
    await settled();
    await push(snap(cpu(0, 100), wave("two", false, 0, 0)));
    await waitFor(() => expect(estimates()).toEqual(["自动标签还需约 1 小时"]));
  });

  it("一张图打到一半时收完图，这张的用时仍从头算", async () => {
    clock();
    backend(idle);
    mount();
    await settled();
    await push(snap(cpu(0, 58), wave("w", true, 0, 0)));
    now += 47_000;
    await push(snap(cpu(0, 58), wave("w", false, 0, 0)));
    now += 1_000;
    await push(snap(cpu(1, 57), wave("w", false, 1, 0.02)));
    await waitFor(() => expect(estimates()).toEqual(["自动标签还需约 46 分钟"]));
  });

  it("上一轮只有一张图也记得速度；那张没打上时不记", async () => {
    clock();
    backend(idle);
    mount();
    await settled();
    const ended = (tagged: number) => ({ ...idle, device: "cpu", tagged }) as TaggingSnapshot;
    await push(snap(cpu(0, 1), wave("bad", false, 0, 0)));
    now += 1_000;
    await push(snap(ended(0), wave("bad", false, 0)));
    expect(localStorage.getItem("kinshoko.tagging.cpuSpeed")).toBeNull();
    await push(snap(cpu(0, 1), wave("one", false, 0, 0)));
    now += 48_000;
    await push(snap(ended(1), wave("one", false, 1)));
    await push(snap(ended(1), null));
    await push(snap(cpu(0, 57), wave("many", false, 0, 0)));
    await waitFor(() => expect(estimates()).toEqual(["自动标签还需约 46 分钟"]));
  });

  it("还在收图时不说，数清之后按最后的张数说", async () => {
    clock();
    backend(idle);
    mount();
    await settled();
    await push(snap(cpu(0, 10), wave("w", true, 0, 0)));
    now += 48_000;
    await push(snap(cpu(1, 9), wave("w", true, 1, 0.1)));
    await act(async () => {});
    expect(estimates()).toEqual([]);
    await push(snap(cpu(1, 57), wave("w", false, 1, 0.02)));
    await waitFor(() => expect(estimates()).toEqual(["自动标签还需约 46 分钟"]));
  });

  it("说过之后又来了很多图、要等的时间翻倍时再说一次", async () => {
    clock();
    backend(idle);
    mount();
    await settled();
    await tagImages("w", 11, 1);
    await waitFor(() => expect(estimates()).toEqual(["自动标签还需约 8 分钟"]));
    await push(snap(cpu(1, 300), wave("w", true, 1, 0.01)));
    await push(snap(cpu(1, 300), wave("w", false, 1, 0.01)));
    await waitFor(() => expect(estimates()).toContain("自动标签还需约 4 小时"));
  });

  it("5 分钟内能打完、或用显卡时不说", async () => {
    clock();
    backend(idle);
    mount();
    await settled();
    await tagImages("short", 6, 1);
    await push(snap(idle, null));
    await push(snap(running(0, 900), wave("gpu", false, 0, 0)));
    for (let n = 1; n <= 4; n++) {
      now += 2_000;
      await push(snap(running(n, 900 - n), wave("gpu", false, n, n / 900)));
    }
    await screen.findByRole("button", { name: "暂停自动标签：还剩 896 张，约 30 分钟" });
    expect(estimates()).toEqual([]);
  });

  it("窗口重开时同一轮不再说", async () => {
    clock();
    backend(idle);
    const first = mount();
    await settled();
    await tagImages("w", 58, 1);
    await waitFor(() => expect(estimates()).toHaveLength(1));
    first.unmount();
    backend(snap(cpu(2, 56), wave("w", false, 2, 0.03)));
    mount();
    await screen.findByRole("button", { name: "暂停自动标签：还剩 56 张，约 45 分钟" });
    expect(estimates()).toEqual([]);
  });
});

describe("点击与右键（#175 已定）", () => {
  it("打标中单击暂停；右键有暂停与自动标签设置", async () => {
    backend(snap(running(1), wave("r", true, 1)));
    const { onOpenSettings } = mount();
    const target = await screen.findByRole("button", { name: "暂停自动标签：正在自动加标签，已完成 1 张" });
    fireEvent.click(target);
    await waitFor(() => expect(fake.calls("tagging_pause")).toHaveLength(1));
    expect(onOpenSettings).not.toHaveBeenCalled();
    fireEvent.contextMenu(target, { clientX: 10, clientY: 10 });
    expect(await screen.findByRole("menuitem", { name: "暂停自动标签" })).toBeTruthy();
    fireEvent.click(screen.getByRole("menuitem", { name: "自动标签设置" }));
    expect(onOpenSettings).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["等待新图", true],
    ["正在核对自动标签", false],
  ])("空档（%s）单击打开设置，不暂停；右键可以暂停", async (text, inputOpen) => {
    backend(snap(idle, wave("g", inputOpen, 2)));
    const { onOpenSettings } = mount();
    const target = await screen.findByRole("button", { name: `自动标签：${text}，已完成 2 张，打开自动标签设置` });
    fireEvent.keyDown(target, { key: "Enter" });
    fireEvent.click(target);
    expect(onOpenSettings).toHaveBeenCalledTimes(1);
    expect(fake.calls("tagging_pause")).toHaveLength(0);
    expect(target.querySelector(".k-tagging-next")).not.toBeNull();
    fireEvent.contextMenu(target, { clientX: 10, clientY: 10 });
    fireEvent.click(await screen.findByRole("menuitem", { name: "暂停自动标签" }));
    await waitFor(() => expect(fake.calls("tagging_pause")).toHaveLength(1));
  });
});
