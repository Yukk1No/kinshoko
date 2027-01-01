import { afterEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import floats from "../wall/wall-floats.css?raw";
import { cssRule } from "../ui/cssRule";
import { tipText } from "../test/tip";
import { emit } from "@tauri-apps/api/event";
import type { TaggingStatus } from "../bindings/TaggingStatus";
import { AutoTaggingSettings } from "../settings/AutoTaggingSettings";
import { TaggingActivity } from "./TaggingActivity";
import { TaggingFeedbackProvider } from "./TaggingFeedbackProvider";
import { fakeBackend } from "../test/backend";

let fake: ReturnType<typeof fakeBackend.typed>;
/** 前端发出的命令，按先后。 */
const actions = () => fake.calls();

/** 后端：`tagging_status` 回答所有资料库合计的状态（#414）；推送用 `push`。 */
function backend(status: TaggingStatus) {
  fake = fakeBackend.typed({
    tagging_status: status,
    tagging_pause: null,
    tagging_resume: null,
    tagging_download: null,
    tagging_retry_failed: null,
  });
}

const push = (status: TaggingStatus) => act(() => emit("tagging-status", status));

/** 圆钮只画主窗口唯一的打标反馈给的视图：单独渲染时也包一层 Provider。 */
function mount(onOpenSettings = vi.fn(), collapsed = false) {
  const view = render(
    <TaggingFeedbackProvider onOpenSettings={onOpenSettings}>
      <TaggingActivity collapsed={collapsed} />
    </TaggingFeedbackProvider>,
  );
  return { ...view, onOpenSettings };
}

const running = (tagged: number, done = 0, remaining = 1): TaggingStatus => ({
  state: "running",
  model: "PixAI",
  device: "directMl",
  gpu: "RX 6500 XT",
  tagged,
  done,
  remaining,
});
const idle = (tagged: number): TaggingStatus => ({
  state: "idle",
  model: "PixAI",
  device: "directMl",
  gpu: "RX 6500 XT",
  tagged,
  unknown: 0,
  failed: { unreadable: 0, crashed: 0 },
});
const needsDownload = (downloaded = 0, cancelled = false): TaggingStatus => ({
  state: "needsDownload",
  model: "PixAI",
  size: 992_916_002,
  downloaded,
  fallback: null,
  cancelled,
});
const downloading = (downloaded: number): TaggingStatus => ({
  state: "downloading",
  model: "PixAI",
  downloaded,
  total: 1_000_000_000,
});
/** 等待后端首次读取与订阅都到位，后面的推送才收得到。 */
const settled = () => waitFor(() => expect(actions().some((a) => a.command === "tagging_status")).toBe(true));
/** 正在显示的通知标题（Base UI 另有一份播报副本，不算）。 */
const toasts = () => [...document.querySelectorAll(".k-toast-title")].map((t) => t.textContent ?? "");
const shown = (pattern: RegExp) => toasts().filter((t) => pattern.test(t)).length;
const icon = () => screen.queryByRole("button", { name: /自动标签/ });

afterEach(() => {
  localStorage.clear();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("缩放滑块左边的打标图标", () => {
  it("设置和圆钮在收图、核对、暂停与比例回退时都只报本轮完成数，核准后才显示剩余", async () => {
    backend(running(55, 3, 186));
    fake.on("tagging_models", { model: "PixAI", selected: null, options: [] });
    render(
      <TaggingFeedbackProvider onOpenSettings={() => {}}>
        <TaggingActivity collapsed={false} />
        <AutoTaggingSettings hasLibrary />
      </TaggingFeedbackProvider>,
    );
    await screen.findByRole("button", { name: "暂停自动标签：还剩 186 张" });
    const row = () => screen.getByRole("listitem", { name: "状态" }).textContent;
    const update = (revision: number, inputOpen: boolean, progress: number | null, paused = false) =>
      act(() =>
        emit("tagging-status", {
          ...(paused ? { state: "paused" } : running(55, 3, revision < 4 ? 186 : 900)),
          feedback: { revision, wave: { id: "w", inputOpen, tagged: 3, progress }, last: null },
        }),
      );
    const checkDone = () => {
      expect(row()).toContain("已完成 3 张");
      expect(row()).not.toContain("还剩");
      expect(icon()?.getAttribute("aria-label")).toBe("暂停自动标签：正在自动加标签，已完成 3 张");
    };
    await update(1, true, 0.5);
    checkDone();
    await update(2, false, null);
    checkDone();
    await update(3, false, null, true);
    expect(row()).toContain("已暂停，已完成 3 张");
    expect(icon()?.getAttribute("aria-label")).toBe("继续自动标签：已暂停，已完成 3 张");
    await update(4, false, 0);
    expect(row()).toContain("已完成 3 张，还剩 900 张");
    expect(icon()?.getAttribute("aria-label")).toBe("暂停自动标签：还剩 900 张");
    await update(5, false, 0.4);
    await update(6, false, 0.3);
    checkDone();
  });

  it("打标时显示还剩几张，点击暂停（#475），不打开设置", async () => {
    backend(running(128, 0, 88));
    const { onOpenSettings } = mount();
    const button = await screen.findByRole("button", { name: "暂停自动标签：还剩 88 张" });
    expect(await tipText(button)).toBe("还剩 88 张");
    expect(button.dataset.activity).toBe("busy");
    // 悬停时图标变成暂停：两枚图标叠在一起，CSS 切换。
    expect(button.querySelector(".k-tagging-next")).not.toBeNull();
    fireEvent.click(button);
    await waitFor(() => expect(actions().some((a) => a.command === "tagging_pause")).toBe(true));
    expect(onOpenSettings).not.toHaveBeenCalled();
  });

  it("打标时是“自动标签”那枚 Kubai 星，只有小星明暗", async () => {
    backend(running(128, 0, 88));
    mount();
    const button = await screen.findByRole("button", { name: /暂停自动标签/ });
    const now = button.querySelector(".k-tagging-now")!;
    expect(now.querySelectorAll("svg")).toHaveLength(1);
    // 样式按库里的分层认小星；升级图标包后分层改了名，小星会悄悄不再明暗，靠这里发现。
    const selector = '.k-tagging-now .kubai-icon-sparkles [data-l="small"]';
    expect(button.querySelectorAll(selector)).toHaveLength(1);
    expect(cssRule(floats, selector).animation).toContain("k-tagging-twinkle");
  });

  it("点击后命令失败时提示原因（#529）", async () => {
    backend(running(128, 0, 88));
    fake.on("tagging_pause", () => {
      throw { code: "message", message: "子进程没有回应" };
    });
    mount();
    fireEvent.click(await screen.findByRole("button", { name: "暂停自动标签：还剩 88 张" }));
    await waitFor(() => expect(toasts()).toContain("自动标签操作没有完成：子进程没有回应"));
  });

  it("暂停时点击继续，标签留着暂停前还剩的张数", async () => {
    backend(running(10, 0, 88));
    mount();
    await screen.findByRole("button", { name: /还剩 88 张/ });
    await push({ state: "paused" });
    const button = await screen.findByRole("button", { name: "继续自动标签：已暂停，还剩 88 张" });
    fireEvent.click(button);
    await waitFor(() => expect(actions().some((a) => a.command === "tagging_resume")).toBe(true));
  });

  it("打完几张后按最近几张的用时写出预计用时；暂停时留着", async () => {
    let now = 0;
    vi.spyOn(performance, "now").mockImplementation(() => now);
    backend(running(0, 0, 100));
    mount();
    await screen.findByRole("button", { name: "暂停自动标签：还剩 100 张" });
    // 先让首次状态的 effect 记下起点，再拨钟；否则起点会记在拨钟之后（CI 上偶发“约 7 分钟”）。
    await act(async () => {});
    for (let done = 1; done <= 3; done++) {
      now += 6_000;
      await push(running(done, done, 100 - done));
    }
    // 每张 6 秒，还剩 97 张：约 10 分钟。
    await screen.findByRole("button", { name: "暂停自动标签：还剩 97 张，约 10 分钟" });
    await push({ state: "paused" });
    await screen.findByRole("button", { name: "继续自动标签：已暂停，还剩 97 张，约 10 分钟" });
  });

  it("右键有暂停与自动标签设置，没有忽略", async () => {
    backend(running(1));
    const { onOpenSettings } = mount();
    fireEvent.contextMenu(await screen.findByRole("button", { name: /暂停自动标签/ }), { clientX: 10, clientY: 10 });
    fireEvent.click(await screen.findByRole("menuitem", { name: "自动标签设置" }));
    expect(onOpenSettings).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("menuitem", { name: "忽略" })).toBeNull();
  });

  it("右下角收起时（#180）换成小圆点，状态仍可读", async () => {
    backend(running(128));
    mount(vi.fn(), true);
    const dot = await screen.findByRole("img", { name: "自动标签：还剩 1 张" });
    expect(dot.classList.contains("k-tagging-dot")).toBe(true);
    expect(dot.dataset.activity).toBe("busy");
    expect(icon()).toBeNull();
  });

  it.each<[string, TaggingStatus, string]>([
    ["下载", downloading(450_000_000), "正在下载自动标签模型 45%"],
    ["加载模型", { state: "starting" }, "正在加载自动标签模型"],
    ["校验模型", { state: "preparing", model: "PixAI" }, "正在核对自动标签模型"],
  ])("%s时显示并写出进度，点击暂停", async (_, status, text) => {
    backend(status);
    mount();
    const button = await screen.findByRole("button", { name: `暂停自动标签：${text}` });
    expect(button.dataset.activity).toBe("busy");
  });

  it("暂停时显示暂停", async () => {
    backend({ state: "paused" });
    mount();
    const button = await screen.findByRole("button", { name: /自动标签：已暂停/ });
    expect(button.dataset.activity).toBe("paused");
  });

  it("全屏程序在前台时显示暂停，并说明是自动暂停（#212）", async () => {
    backend({ state: "yieldedToFullScreen" });
    mount();
    const button = await screen.findByRole("button", { name: /自动标签：因全屏程序暂停/ });
    expect(button.dataset.activity).toBe("paused");
  });

  it("外圈进度环（#372）：下载看字节，打标看这一轮处理过的张数，暂停时停在原处", async () => {
    const arc = () => document.querySelector(".k-tagging-arc")?.getAttribute("stroke-dasharray");
    backend(downloading(450_000_000));
    mount();
    await screen.findByRole("button", { name: /45%/ });
    expect(arc()).toBe("45 100");
    await push(running(40, 1, 3));
    await waitFor(() => expect(arc()).toBe("25 100"));
    await push({ state: "paused" });
    await screen.findByRole("button", { name: /已暂停/ });
    expect(arc()).toBe("25 100");
    await push({ state: "yieldedToFullScreen" });
    await screen.findByRole("button", { name: /因全屏程序暂停/ });
    expect(arc()).toBe("25 100");
  });

  it("加载模型时没有进度，只有整圈底环", async () => {
    backend({ state: "starting" });
    mount();
    const button = await screen.findByRole("button", { name: /正在加载自动标签模型/ });
    expect(button.dataset.pending).toBe("true");
    expect(document.querySelector(".k-tagging-arc")).toBeNull();
  });

  // 底圈和弧同色时，按钮大小下看不出弧，又是一整圈。
  it("弧停着等比例时底圈不换成强调色，由弧自己明暗；没有弧时才整圈明暗", () => {
    const busy = '[data-activity="busy"][data-pending]';
    expect(floats).not.toMatch(/\[data-pending\] \.k-tagging-track\s*[,{]/);
    expect(cssRule(floats, `${busy} .k-tagging-track:only-child`).stroke).toBe("var(--accent)");
    expect(cssRule(floats, `${busy} .k-tagging-arc`).animation).toMatch(/^k-tagging-arc-breathe /);
  });

  it("多选收起时右上角是迷你进度环", async () => {
    backend(running(10, 1, 1));
    mount(vi.fn(), true);
    const dot = await screen.findByRole("img", { name: /还剩 1 张/ });
    expect(dot.querySelector(".k-tagging-arc")?.getAttribute("stroke-dasharray")).toBe("50 100");
  });

  it("打完时不显示", async () => {
    backend(running(1));
    mount();
    await screen.findByRole("button", { name: /自动标签/ });
    await push(idle(3));
    await waitFor(() => expect(icon()).toBeNull());
  });

  // 停住、等画师处理的状态留一个静止图标：关掉通知后仍能从这里去设置。
  it.each<[string, TaggingStatus, RegExp]>([
    ["没有可用设备", { state: "noDevice", reasons: [{ code: "taggingNoGpu" }] }, /自动标签不可用/],
    ["出错", { state: "failed", reason: { code: "system", detail: "超时" } }, /自动标签出错/],
  ])("%s时留一个静止图标，点开去设置", async (_, status, name) => {
    const onOpenSettings = vi.fn();
    backend(status);
    mount(onOpenSettings);
    const button = await screen.findByRole("button", { name });
    expect(button.dataset.activity).toBe("stopped");
    expect(button.dataset.pending).toBeUndefined();
    expect(document.querySelector(".k-tagging-arc")).toBeNull();
    fireEvent.click(button);
    expect(onOpenSettings).toHaveBeenCalled();
  });

  it("停住的状态没有动作，悬停不变形", async () => {
    backend({ state: "failed", reason: { code: "system", detail: "超时" } });
    mount();
    const button = await screen.findByRole("button", { name: /自动标签出错，打开自动标签设置/ });
    expect(button.querySelector(".k-tagging-next")).toBeNull();
  });

  it("停住的状态在多选收起时不挂小圆点", async () => {
    backend(needsDownload());
    mount(vi.fn(), true);
    await settled();
    await act(async () => {});
    expect(document.querySelector(".k-tagging-dot")).toBeNull();
  });
});

describe("需要下载模型（#609）：不弹通知，打标图标就是下载按钮", () => {
  it("图标写模型大小，点一下开始下载，不打开设置", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    backend(needsDownload());
    const { onOpenSettings } = mount();
    const button = await screen.findByRole("button", {
      name: "下载自动标签模型：需要下载自动标签模型（947 MB），点击开始下载",
    });
    expect(button.dataset.activity).toBe("stopped");
    await act(async () => {
      vi.advanceTimersByTime(60_000);
    });
    expect(toasts()).toEqual([]);
    expect(actions().map((a) => a.command)).not.toContain("tagging_download");

    fireEvent.click(button);
    await waitFor(() => expect(actions().map((a) => a.command)).toContain("tagging_download"));
    expect(onOpenSettings).not.toHaveBeenCalled();
    expect(toasts()).toEqual([]);
  });

  it("下载过一部分时写已下载多少，点击继续", async () => {
    backend(needsDownload(248_229_000));
    mount();
    expect(
      await screen.findByRole("button", { name: /需要下载自动标签模型（947 MB），已下载 25%，点击继续/ }),
    ).toBeTruthy();
  });

  it("下载命令失败时提示原因", async () => {
    backend(needsDownload());
    fake.on("tagging_download", () => {
      throw { code: "message", message: "网络不通" };
    });
    mount();
    fireEvent.click(await screen.findByRole("button", { name: /下载自动标签模型：/ }));
    await waitFor(() => expect(toasts()).toContain("无法下载自动标签模型：网络不通"));
  });

  it("下载中取消（#213）后回到需要下载：不弹通知，图标留着", async () => {
    backend(downloading(100));
    mount();
    await settled();
    await push(needsDownload(500_000_000, true));
    expect(await screen.findByRole("button", { name: /需要下载自动标签模型/ })).toBeTruthy();
    expect(toasts()).toEqual([]);
  });
});

describe("需要下载模型时在圆钮旁边写出来", () => {
  const mountRoomy = () =>
    render(
      <TaggingFeedbackProvider onOpenSettings={() => {}}>
        <TaggingActivity roomy />
      </TaggingFeedbackProvider>,
    );
  /** 旁边写的字；正让开的旧内容不算。 */
  const words = () => document.querySelector(".k-island-layer:not([aria-hidden]) > .k-pill-ask")?.textContent ?? null;

  it("写用处、大小和“下载”，点了开始下载，旁边换成进度，下完收回圆钮", async () => {
    backend(needsDownload());
    mountRoomy();
    await waitFor(() => expect(words()).toBe("下载模型后自动加标签947 MB下载"));
    fireEvent.click(screen.getByRole("button", { name: "下载" }));
    await waitFor(() => expect(actions().map((a) => a.command)).toContain("tagging_download"));
    await push(downloading(370_000_000));
    await waitFor(() => expect(words()).toBe("正在下载模型 37%"));
    await push(running(0));
    await waitFor(() => expect(words()).toBeNull());
    expect(icon()).toBeTruthy();
  });

  it("下载过一部分时写已下载多少和“继续”", async () => {
    backend(needsDownload(248_229_000));
    mountRoomy();
    await waitFor(() => expect(words()).toBe("下载模型后自动加标签已下载 25%继续"));
  });

  it("收成图标后圆钮还在，重开也不再写；换了模型再写一次", async () => {
    backend(needsDownload());
    const first = mountRoomy();
    fireEvent.click(await screen.findByRole("button", { name: "收成图标" }));
    await waitFor(() => expect(words()).toBeNull());
    expect(screen.getByRole("button", { name: /下载自动标签模型：/ })).toBeTruthy();
    first.unmount();

    mountRoomy();
    await screen.findByRole("button", { name: /下载自动标签模型：/ });
    expect(words()).toBeNull();
    await push({ ...needsDownload(), model: "另一个模型" } as TaggingStatus);
    await waitFor(() => expect(words()).toContain("下载模型后自动加标签"));
  });

  it("画师自己取消下载后只留圆钮", async () => {
    backend(downloading(100));
    mountRoomy();
    await waitFor(() => expect(words()).toBe("正在下载模型 0%"));
    await push(needsDownload(500_000_000, true));
    await screen.findByRole("button", { name: /需要下载自动标签模型/ });
    await waitFor(() => expect(words()).toBeNull());
  });
});

describe("完成类通知", () => {
  it("下载完成弹一次“已下载自动标签模型”，5 秒后消失", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    backend(downloading(100));
    mount();
    await settled();
    await push(downloading(900_000_000));
    await push({ state: "preparing", model: "PixAI" });
    await push({ state: "starting" });
    await waitFor(() => expect(shown(/已下载自动标签模型/)).toBe(1));
    await act(async () => {
      vi.advanceTimersByTime(6_000);
    });
    await waitFor(() => expect(screen.queryByText("已下载自动标签模型")).toBeNull());
  });

  it.each<[string, TaggingStatus]>([
    ["出错", { state: "failed", reason: { code: "message", message: "下载失败：超时" } }],
    ["中断回到需要下载", needsDownload(500_000_000)],
  ])("下载%s不算下载完成", async (_, next) => {
    backend(downloading(100));
    mount();
    await settled();
    await push(next);
    await screen.findByRole("button", { name: /需要下载自动标签模型|自动标签出错/ });
    expect(shown(/已下载自动标签模型/)).toBe(0);
  });

  it("下载中暂停（#213）不算下载完成", async () => {
    backend(downloading(100));
    mount();
    await settled();
    await push({ state: "paused" });
    expect(await screen.findByRole("button", { name: /自动标签：已暂停/ })).toBeTruthy();
    expect(shown(/已下载自动标签模型/)).toBe(0);
  });
});

describe("出错与不可用的通知去重", () => {
  it("出错时写出原因、不自动消失；后端反复重试时同一个原因只弹一次", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    backend({ state: "failed", reason: { code: "message", message: "下载失败：超时" } });
    mount();
    expect((await screen.findByRole("alert")).textContent).toContain("自动标签出错：下载失败：超时");
    await push({ state: "failed", reason: { code: "message", message: "下载失败：超时" } });
    await push({ state: "failed", reason: { code: "message", message: "下载失败：超时" } });
    await act(async () => {
      vi.advanceTimersByTime(60_000);
    });
    expect(shown(/下载失败：超时/)).toBe(1);

    await push({ state: "failed", reason: { code: "message", message: "磁盘已满" } });
    await waitFor(() => expect(shown(/磁盘已满/)).toBe(1));
  });

  it("重试经过加载、打标或下载再失败时，同一个原因也只弹一次；打完一轮后再出错重新报", async () => {
    backend({ state: "failed", reason: { code: "message", message: "打标子进程崩溃" } });
    mount();
    await waitFor(() => expect(shown(/打标子进程崩溃/)).toBe(1));
    await push({ state: "starting" });
    await push(running(0));
    await push({ state: "failed", reason: { code: "message", message: "打标子进程崩溃" } });
    await push(downloading(10));
    await push({ state: "failed", reason: { code: "message", message: "打标子进程崩溃" } });
    expect(shown(/打标子进程崩溃/)).toBe(1);

    await push(idle(0));
    await push({ state: "failed", reason: { code: "message", message: "打标子进程崩溃" } });
    await waitFor(() => expect(shown(/打标子进程崩溃/)).toBe(2));
  });

  it("不可用时写出原因、不自动消失；本次启动内同一个原因只弹一次", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    backend({ state: "noDevice", reasons: [{ code: "message", message: "内存不足" }] });
    mount();
    await waitFor(() => expect(toasts()).toEqual(["自动标签不可用：内存不足"]));
    await push({ state: "noDevice", reasons: [{ code: "message", message: "内存不足" }] });
    await act(async () => {
      vi.advanceTimersByTime(60_000);
    });
    expect(shown(/内存不足/)).toBe(1);

    fireEvent.click(screen.getByRole("button", { name: "关闭提示" }));
    await waitFor(() => expect(shown(/内存不足/)).toBe(0));
    await push({ state: "starting" });
    await push({ state: "noDevice", reasons: [{ code: "message", message: "内存不足" }] });
    await push({ state: "noDevice", reasons: [{ code: "taggingNoGpu" }] });
    await waitFor(() => expect(toasts()).toEqual(["自动标签不可用：没有独立显卡"]));
  });
});
