import { afterEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { emit } from "@tauri-apps/api/event";
import type { TaggingSnapshot } from "../bindings/TaggingSnapshot";
import type { TaggingStatus } from "../bindings/TaggingStatus";
import { AutoTaggingSettings } from "./AutoTaggingSettings";
import { TaggingFeedbackProvider } from "../tagging/TaggingFeedbackProvider";
import { useTaggingStatus } from "../tagging/useTaggingStatus";
import { chooseOption, optionNames } from "../test/select";
import { backend, choice, hardware, running, statusRow } from "./AutoTaggingSettings.fixtures";

afterEach(() => {
  delete window.__KINSHOKO_TEST_PICKS__;
  localStorage.clear();
  vi.restoreAllMocks();
});

function StatusObserver() {
  useTaggingStatus();
  return null;
}

it("写出大概还要多久，暂停时留着", async () => {
  let now = 0;
  vi.spyOn(performance, "now").mockImplementation(() => now);
  backend({ status: running });
  render(
    <TaggingFeedbackProvider onOpenSettings={() => {}}>
      <AutoTaggingSettings hasLibrary />
    </TaggingFeedbackProvider>,
  );
  await screen.findByText("自动：当前用 CPU");
  expect(within(statusRow()).getByText("已完成 5 张，还剩 138 张（CPU）")).toBeTruthy();
  await act(async () => {});
  now = 12_000;
  await act(() => emit("tagging-status", { ...running, tagged: 6, done: 6, remaining: 137 }));
  expect(within(statusRow()).getByText("已完成 6 张，还剩 137 张（CPU），约 28 分钟")).toBeTruthy();
  await act(() => emit("tagging-status", { state: "paused" }));
  expect(within(statusRow()).getByText("已暂停，还剩 137 张，约 28 分钟")).toBeTruthy();
});

describe("remembered tagging status", () => {
  it.each([
    { state: "needsDownload", model: "x", size: 10, downloaded: 0, fallback: null, cancelled: false },
    { state: "noDevice", reasons: [] },
    { state: "failed", reason: { code: "downloadFailed", detail: "timeout" } },
    { state: "downloading", model: "x", downloaded: 0, total: 10 },
  ] satisfies TaggingStatus[])("forgets a device invalidated by $state", async (status) => {
    backend({ status: running });
    render(<AutoTaggingSettings hasLibrary />);
    await screen.findByText("自动：当前用 CPU");
    await act(async () => {});
    await act(() => emit("tagging-status", status));
    await act(() => emit("tagging-status", { state: "paused" }));
    expect(screen.getByText("自动：有独显时用显卡")).toBeTruthy();
    expect(within(statusRow()).getByText("已暂停")).toBeTruthy();
  });

  it("keeps CPU and remaining through pause and model loading", async () => {
    backend({ status: running });
    render(<AutoTaggingSettings hasLibrary />);
    await screen.findByText("自动：当前用 CPU");
    await act(async () => {});
    await act(() => emit("tagging-status", { state: "paused" }));
    expect(screen.getByText("自动：当前用 CPU")).toBeTruthy();
    expect(within(statusRow()).getByText("已暂停，还剩 138 张")).toBeTruthy();
    for (const status of [
      { state: "starting" },
      { state: "preparing", model: "x" },
      { state: "yieldedToFullScreen" },
    ]) {
      await act(() => emit("tagging-status", status));
      expect(screen.getByText("自动：当前用 CPU")).toBeTruthy();
    }
  });

  it("remembers before settings mounts", async () => {
    const fake = backend({ status: running });
    render(<StatusObserver />);
    await act(async () => {});
    await act(() => emit("tagging-status", { state: "paused" }));
    fake.on("tagging_status", { state: "paused" });
    render(<AutoTaggingSettings hasLibrary />);
    await screen.findByText("自动：当前用 CPU");
    expect(within(statusRow()).getByText("已暂停，还剩 138 张")).toBeTruthy();
  });

  it("forgets the device after changing hardware selection", async () => {
    backend({
      status: running,
      replies: { tagging_set_device: ({ device }) => ({ ...choice, selected: device ?? null }) },
    });
    render(<AutoTaggingSettings hasLibrary />);
    await screen.findByText("自动：当前用 CPU");
    await act(async () => {});
    await act(() => emit("tagging-status", { state: "paused" }));
    expect(within(statusRow()).getByText("已暂停，还剩 138 张")).toBeTruthy();
    await chooseOption(await hardware(), /CPU，/);
    await chooseOption(await hardware(), "自动");
    await waitFor(() => expect(screen.getByText("自动：有独显时用显卡")).toBeTruthy());
  });
});

describe("设置 › 自动标签 › 自动打标", () => {
  it.each<[string, TaggingSnapshot, RegExp, string | null]>([
    ["加载模型", { state: "starting" }, /正在加载模型…/, "暂停"],
    ["校验模型", { state: "preparing", model: "PixAI Tagger v1.0 (GPU)" }, /正在加载模型…/, "暂停"],
    [
      "打标",
      { state: "running", model: "x", device: "directMl", gpu: "RX 6500 XT", tagged: 12, done: 0, remaining: 30 },
      /已完成 12 张，还剩 30 张（显卡）/,
      "暂停",
    ],
    ["暂停", { state: "paused" }, /已暂停/, "继续"],
    ["全屏程序在前台", { state: "yieldedToFullScreen" }, /因全屏程序或演示模式暂停，回到桌面后自动继续/, "暂停"],
    [
      "打完",
      {
        state: "idle",
        model: "x",
        device: "cpu",
        gpu: null,
        tagged: 0,
        unknown: 0,
        failed: { unreadable: 0, crashed: 0 },
      },
      /已全部完成/,
      null,
    ],
    // 有图库暂时打不开、数不出还剩几张时，不报已全部完成（#414）。
    [
      "有图库打不开",
      {
        state: "idle",
        model: "x",
        device: "cpu",
        gpu: null,
        tagged: 0,
        unknown: 1,
        failed: { unreadable: 0, crashed: 0 },
      },
      /^1 个图库暂时无法读取$/,
      null,
    ],
    // 轮次中间的空档与还在收图（#175）：不写已全部完成，可以暂停。
    ...([true, false] as const).map((inputOpen): [string, TaggingSnapshot, RegExp, string] => [
      inputOpen ? "空档等新图" : "空档核对",
      {
        state: "idle",
        model: "x",
        device: "cpu",
        gpu: null,
        tagged: 9,
        unknown: 0,
        failed: { unreadable: 0, crashed: 0 },
        feedback: { revision: 4, wave: { id: "w", inputOpen, tagged: 4, progress: null }, last: null },
      },
      inputOpen ? /^等待新图，已完成 4 张$/ : /^正在核对自动标签，已完成 4 张$/,
      "暂停",
    ]),
    [
      "这一轮还在收图",
      {
        ...running,
        feedback: { revision: 5, wave: { id: "w", inputOpen: true, tagged: 3, progress: null }, last: null },
      },
      /^正在自动加标签，已完成 3 张（CPU）$/,
      "暂停",
    ],
    [
      "收图结束但总量还在核对",
      {
        ...running,
        remaining: 186,
        feedback: { revision: 6, wave: { id: "w", inputOpen: false, tagged: 3, progress: null }, last: null },
      },
      /^正在自动加标签，已完成 3 张（CPU）$/,
      "暂停",
    ],
    [
      "没有可用设备",
      { state: "noDevice", reasons: [{ code: "taggingNoGpu" }, { code: "taggingRamShort", need: "5.4 GB" }] },
      /自动标签不可用：没有独立显卡；可用内存不够（需要约 5.4 GB）/,
      null,
    ],
    ["出错", { state: "failed", reason: { code: "downloadFailed", detail: "超时" } }, /下载失败.*稍后会自动重试/, null],
  ])("%s时显示对应的状态与操作", async (_, status, text, action) => {
    backend({ status });
    render(<AutoTaggingSettings hasLibrary />);
    await waitFor(() => expect(within(statusRow()).getByText(text)).toBeTruthy());
    const buttons = within(statusRow())
      .queryAllByRole("button")
      .map((b) => b.textContent);
    expect(buttons).toEqual(action === null ? [] : [action]);
    expect(statusRow().querySelector(".is-warn")).toBeNull();
  });

  // 有图没有完成（#475）：不报已全部完成，可以查看与重试；同时有图库打不开时两句都写。
  it.each<[string, number, string]>([
    ["有图没有完成", 0, "3 张没有完成"],
    ["同时有图库打不开", 1, "1 个图库暂时无法读取，3 张没有完成"],
  ])("%s时写出张数，可以查看与重试", async (_, unknown, text) => {
    const fake = backend({
      status: {
        state: "idle",
        model: "x",
        device: "cpu",
        gpu: null,
        tagged: 0,
        unknown,
        failed: { unreadable: 2, crashed: 1 },
      },
      replies: { tagging_retry_failed: null },
    });
    const shown: string[] = [];
    render(<AutoTaggingSettings hasLibrary onShowUnfinished={() => shown.push("shown")} />);
    await waitFor(() => expect(within(statusRow()).getByText(text)).toBeTruthy());
    const retry = within(statusRow()).getByRole("button", { name: "重试" });
    expect(retry.classList.contains("is-warn")).toBe(true);
    expect(retry.querySelector("svg")).toBeNull();
    expect(within(statusRow()).getByRole("button", { name: "查看" }).classList.contains("is-warn")).toBe(false);
    const warning = within(statusRow()).getByText(text);
    expect(warning.classList.contains("is-warn")).toBe(true);
    expect(warning.querySelector("svg.kubai-icon-triangle-alert")?.getAttribute("width")).toBe("13");
    expect(warning.querySelector("svg")?.getAttribute("aria-hidden")).toBe("true");
    expect(
      within(statusRow())
        .getAllByRole("button")
        .map((b) => b.textContent),
    ).toEqual(["查看", "重试"]);
    fireEvent.click(within(statusRow()).getByRole("button", { name: "查看" }));
    expect(shown).toEqual(["shown"]);
    fireEvent.click(within(statusRow()).getByRole("button", { name: "重试" }));
    await waitFor(() => expect(fake.calls()).toContainEqual({ command: "tagging_retry_failed", args: {} }));
  });

  it("首次使用显示需要下载的大小，确认后才下载", async () => {
    const fake = backend({
      status: {
        state: "needsDownload",
        model: "x",
        size: 992_916_002,
        downloaded: 0,
        fallback: null,
        cancelled: false,
      },
      replies: { tagging_download: null },
    });
    render(<AutoTaggingSettings hasLibrary />);
    await waitFor(() => expect(within(statusRow()).getByText(/需要下载模型（947 MB）/)).toBeTruthy());
    expect(fake.calls("tagging_download").length > 0).toBe(false);
    fireEvent.click(within(statusRow()).getByRole("button", { name: "下载" }));
    await waitFor(() => expect(fake.calls()).toContainEqual({ command: "tagging_download", args: {} }));
  });

  it("下载过一部分时按钮是继续下载", async () => {
    backend({
      status: {
        state: "needsDownload",
        model: "x",
        size: 1_000_000_000,
        downloaded: 250_000_000,
        fallback: null,
        cancelled: false,
      },
    });
    render(<AutoTaggingSettings hasLibrary />);
    expect(await screen.findByRole("button", { name: "继续下载（已下载 25%）" })).toBeTruthy();
  });

  it("自动档退回 CPU 时写明原因与要下载的大小", async () => {
    backend({
      status: {
        state: "needsDownload",
        model: "x",
        size: 1_984_062_544,
        downloaded: 0,
        fallback: [{ code: "taggingGpuUnreliable" }],
        cancelled: false,
      },
    });
    render(<AutoTaggingSettings hasLibrary />);
    await waitFor(() =>
      expect(
        within(statusRow()).getByText("显卡不可用：显卡多次出错，本次不再使用，改用 CPU 需下载 1.8 GB"),
      ).toBeTruthy(),
    );
    expect(within(statusRow()).getByRole("button", { name: "下载" })).toBeTruthy();
  });

  it("下载中显示进度条、百分比与已下载／总大小", async () => {
    backend({ status: { state: "starting" } });
    render(<AutoTaggingSettings hasLibrary />);
    await screen.findByText(/正在加载模型…/);
    await act(() =>
      emit("tagging-status", { state: "downloading", model: "x", downloaded: 500_000_000, total: 1_000_000_000 }),
    );
    expect(await within(statusRow()).findByText("正在下载模型 50%（477 MB / 954 MB）")).toBeTruthy();
    expect(within(statusRow()).getByRole("progressbar").getAttribute("aria-valuenow")).toBe("50");
  });

  it("下载中可以暂停或取消（#213）", async () => {
    const fake = backend({
      status: { state: "downloading", model: "x", downloaded: 1, total: 2 },
      replies: { tagging_pause: null, tagging_cancel_download: null },
    });
    render(<AutoTaggingSettings hasLibrary />);
    fireEvent.click(await within(statusRow()).findByRole("button", { name: "暂停" }));
    await waitFor(() => expect(fake.calls()).toContainEqual({ command: "tagging_pause", args: {} }));
    fireEvent.click(within(statusRow()).getByRole("button", { name: "取消下载" }));
    await waitFor(() => expect(fake.calls()).toContainEqual({ command: "tagging_cancel_download", args: {} }));
  });

  it("暂停与继续", async () => {
    const fake = backend({
      status: { state: "running", model: "x", device: "cpu", gpu: null, tagged: 0, done: 0, remaining: 1 },
      replies: { tagging_pause: null, tagging_resume: null },
    });
    render(<AutoTaggingSettings hasLibrary />);
    fireEvent.click(await screen.findByRole("button", { name: "暂停" }));
    await waitFor(() => expect(fake.calls()).toContainEqual({ command: "tagging_pause", args: {} }));
    await act(() => emit("tagging-status", { state: "paused" }));
    fireEvent.click(await screen.findByRole("button", { name: "继续" }));
    await waitFor(() => expect(fake.calls()).toContainEqual({ command: "tagging_resume", args: {} }));
  });

  it("按钮的命令失败时提示原因（#529）", async () => {
    backend({
      status: { state: "running", model: "x", device: "cpu", gpu: null, tagged: 0, done: 0, remaining: 1 },
      replies: {
        tagging_pause: () => {
          throw { code: "message", message: "子进程没有回应" };
        },
      },
    });
    render(<AutoTaggingSettings hasLibrary />);
    fireEvent.click(await screen.findByRole("button", { name: "暂停" }));
    expect(
      await screen.findByText("自动标签操作没有完成：子进程没有回应", { selector: ".k-toast-title" }),
    ).toBeTruthy();
  });

  it("打开的图库读不到、别的图库照常打标时，状态与暂停照常显示（#414）", async () => {
    backend({ status: { state: "running", model: "x", device: "cpu", gpu: null, tagged: 3, done: 0, remaining: 9 } });
    render(<AutoTaggingSettings hasLibrary={false} />);
    await waitFor(() => expect(within(statusRow()).getByText(/已完成 3 张，还剩 9 张/)).toBeTruthy());
    expect(within(statusRow()).getByRole("button", { name: "暂停" })).toBeTruthy();
  });

  it("还没有资料库时说明打开图库后才开始", async () => {
    backend({
      status: {
        state: "idle",
        model: "x",
        device: "cpu",
        gpu: null,
        tagged: 0,
        unknown: 0,
        failed: { unreadable: 0, crashed: 0 },
      },
    });
    render(<AutoTaggingSettings hasLibrary={false} />);
    await waitFor(() => expect(within(statusRow()).getByText("添加图库后开始")).toBeTruthy());
  });
});

describe("设置 › 自动标签 › 模型", () => {
  it("模型只读显示，没有下拉框", async () => {
    backend();
    render(<AutoTaggingSettings hasLibrary />);
    const row = await screen.findByRole("listitem", { name: "模型" });
    expect(within(row).getByText("PixAI Tagger v1.0")).toBeTruthy();
    expect(within(row).queryByRole("combobox")).toBeNull();
  });

  it("硬件加速有自动、显卡、CPU 三项，注明需求与是否已下载，不出现精度字样", async () => {
    backend();
    render(<AutoTaggingSettings hasLibrary />);
    const select = await hardware();
    expect(select.textContent).toBe("自动");
    expect(await optionNames(select)).toEqual([
      "自动",
      "显卡，显存约 1.7 GB，已下载",
      "CPU，内存约 4.7 GB，需下载 1.8 GB",
    ]);
    expect(document.body.textContent).not.toMatch(/FP16|FP32|精度/);
  });

  it("选自动时写出实际在用的档", async () => {
    backend({
      status: {
        state: "running",
        model: "x",
        device: "directMl",
        gpu: "AMD Radeon RX 6500 XT",
        tagged: 1,
        done: 0,
        remaining: 1,
      },
    });
    render(<AutoTaggingSettings hasLibrary />);
    await hardware();
    expect(await screen.findByText("自动：当前用显卡（AMD Radeon RX 6500 XT）")).toBeTruthy();
  });

  it("选自动而还没决定时写有独显时用显卡", async () => {
    backend({ status: { state: "starting" } });
    render(<AutoTaggingSettings hasLibrary />);
    await hardware();
    expect(await screen.findByText("自动：有独显时用显卡")).toBeTruthy();
  });

  it("选一档即保存，并显示这一档的需求", async () => {
    const fake = backend({ replies: { tagging_set_device: (args) => ({ ...choice, selected: args.device ?? null }) } });
    render(<AutoTaggingSettings hasLibrary />);
    await chooseOption(await hardware(), /^CPU/);
    await waitFor(async () => expect((await hardware()).textContent).toMatch(/^CPU/));
    expect(fake.calls("tagging_set_device")[0]?.args).toEqual({ device: "cpu" });
    expect(screen.getByText("CPU，内存约 4.7 GB，需下载 1.8 GB", { selector: ".k-list-meta" })).toBeTruthy();

    await chooseOption(await hardware(), "自动");
    await waitFor(() => expect(fake.calls("tagging_set_device").at(-1)?.args).toEqual({ device: null }));
  });

  it("换档之前开始的重新读取晚到时，不把刚选的档盖回去", async () => {
    let release = () => {};
    let reads = 0;
    backend({
      replies: {
        tagging_set_device: (args) => ({ ...choice, selected: args.device ?? null }),
        // 第一次读取立即返回；之后（状态到达触发的重新读取）等换档完成后才送回换档前的结果。
        tagging_models: () =>
          reads++ > 0
            ? new Promise((done) => {
                release = () => done(choice);
              })
            : choice,
      },
    });
    render(<AutoTaggingSettings hasLibrary />);
    await waitFor(() => expect(reads).toBe(2));
    await chooseOption(await hardware(), /^CPU/);
    await waitFor(async () => expect((await hardware()).textContent).toMatch(/^CPU/));
    await act(async () => {
      release();
    });
    expect((await hardware()).textContent).toMatch(/^CPU/);
  });

  it("下载完成后重新读取各档是否已下载", async () => {
    let downloaded = false;
    backend({
      status: { state: "downloading", model: "x", downloaded: 1, total: 2 },
      replies: {
        tagging_models: () => ({ ...choice, options: [choice.options[0], { ...choice.options[1], downloaded }] }),
      },
    });
    render(<AutoTaggingSettings hasLibrary />);
    await waitFor(async () =>
      expect(await optionNames(await hardware())).toContainEqual(expect.stringMatching(/CPU，.*需下载/)),
    );
    downloaded = true;
    await act(() =>
      emit("tagging-status", {
        state: "idle",
        model: "x",
        device: "cpu",
        gpu: null,
        tagged: 0,
        unknown: 0,
        failed: { unreadable: 0, crashed: 0 },
      }),
    );
    await waitFor(async () => expect(await optionNames(await hardware())).toContain("CPU，内存约 4.7 GB，已下载"));
  });

  it("从文件导入模型包，校验通过后显示已下载", async () => {
    window.__KINSHOKO_TEST_PICKS__ = ["D:\\离线\\pixai.zip"];
    const fake = backend({
      replies: {
        tagging_import_package: { ...choice, options: [choice.options[0], { ...choice.options[1], downloaded: true }] },
      },
    });
    render(<AutoTaggingSettings hasLibrary />);
    fireEvent.click(await screen.findByRole("button", { name: "导入模型包…" }));
    expect(await screen.findByText("模型包已导入")).toBeTruthy();
    // 提示与各档的重新读取不在同一次渲染里到：等下拉框里的那一档变成已下载。
    await waitFor(async () => expect(await optionNames(await hardware())).toContain("CPU，内存约 4.7 GB，已下载"));
    expect(fake.calls("tagging_import_package")[0]?.args).toEqual({ path: "D:\\离线\\pixai.zip" });
  });

  it("模型包校验不过时显示原因", async () => {
    window.__KINSHOKO_TEST_PICKS__ = ["D:\\坏包.zip"];
    backend({
      replies: {
        tagging_import_package: () => {
          throw { code: "message", message: "模型包校验失败：model.onnx 已损坏" };
        },
      },
    });
    render(<AutoTaggingSettings hasLibrary />);
    fireEvent.click(await screen.findByRole("button", { name: "导入模型包…" }));
    const alert = await screen.findByRole("alert");
    expect(within(alert).getByText("模型包校验失败：model.onnx 已损坏")).toBeTruthy();
  });
});

it("首次读不到模型仍显示硬件设置，可以重试，重读中不能重复提交", async () => {
  const fake = backend({
    replies: {
      tagging_models: () => {
        throw { code: "message", message: "读取失败" };
      },
    },
  });
  render(<AutoTaggingSettings hasLibrary />);
  await act(async () => {});
  expect(screen.getByRole("listitem", { name: "硬件加速" })).toBeTruthy();
  const notice = await screen.findByRole("alert");
  expect(notice.textContent).toContain("无法读取模型设置：读取失败");
  const retry = within(notice).getByRole<HTMLButtonElement>("button", { name: "重试" });
  const read = Promise.withResolvers<typeof choice>();
  fake.on("tagging_models", () => read.promise);
  const before = fake.calls("tagging_models").length;
  fireEvent.click(retry);
  expect(retry.disabled).toBe(true);
  fireEvent.click(retry);
  expect(fake.calls("tagging_models")).toHaveLength(before + 1);
  await act(async () => read.resolve(choice));
  expect((await hardware()).textContent).toBe("自动");
  expect(screen.queryByRole("alert")).toBeNull();
});

it("刷新失败时仍能看到旧的硬件选择，重试后显示新值", async () => {
  const fake = backend({ models: { ...choice, selected: "cpu" } });
  render(<AutoTaggingSettings hasLibrary />);
  await hardware();
  await act(async () => {});
  fake.on("tagging_models", () => {
    throw { code: "message", message: "刷新失败" };
  });
  await act(() => emit("tagging-status", running));
  expect((await hardware()).textContent).toMatch(/^CPU/);
  expect(screen.getByText(choice.model)).toBeTruthy();
  const notice = screen.getByRole("alert");
  expect(notice.textContent).toContain("刷新失败");
  fake.on("tagging_models", choice);
  fireEvent.click(within(notice).getByRole("button", { name: "重试" }));
  await waitFor(async () => expect((await hardware()).textContent).toBe("自动"));
  expect(screen.queryByRole("alert")).toBeNull();
});
