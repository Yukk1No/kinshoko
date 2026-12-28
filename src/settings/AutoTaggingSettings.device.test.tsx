import { describe, expect, it } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { emit } from "@tauri-apps/api/event";
import type { ModelChoice } from "../bindings/ModelChoice";
import { chooseOption } from "../test/select";
import { AutoTaggingSettings } from "./AutoTaggingSettings";
import { backend, choice, hardware, running, statusRow } from "./AutoTaggingSettings.fixtures";

describe("remembered tagging session device", () => {
  it("keeps a GPU name only while loading another GPU session", async () => {
    backend({ status: { ...running, device: "directMl", gpu: "RX 6500 XT" } });
    render(<AutoTaggingSettings hasLibrary />);
    await screen.findByText("自动：当前用显卡（RX 6500 XT）");
    await act(async () => {});
    await act(() => emit("tagging-status", { state: "starting", device: "directMl" }));
    expect(screen.getByText("自动：当前用显卡（RX 6500 XT）")).toBeTruthy();
    await act(() => emit("tagging-status", { state: "starting", device: "cpu" }));
    expect(screen.getByText("自动：当前用 CPU")).toBeTruthy();
    await act(() => emit("tagging-status", { state: "starting", device: "directMl" }));
    expect(screen.getByText("自动：当前用显卡")).toBeTruthy();
  });

  it("forgets the device while preparing a different model", async () => {
    backend({ status: running });
    render(<AutoTaggingSettings hasLibrary />);
    await screen.findByText("自动：当前用 CPU");
    await act(async () => {});
    await act(() => emit("tagging-status", { state: "preparing", model: "another model" }));
    expect(screen.getByText("自动：有独显时用显卡")).toBeTruthy();
    await act(() => emit("tagging-status", { state: "paused" }));
    expect(screen.getByText("自动：有独显时用显卡")).toBeTruthy();
    expect(within(statusRow()).getByText("已暂停，还剩 138 张")).toBeTruthy();
  });

  it.each([false, true])("uses the next session device after switching to automatic (paused: %s)", async (paused) => {
    let selected: ModelChoice["selected"] = "cpu";
    backend({
      status: running,
      replies: {
        tagging_models: () => ({ ...choice, selected }),
        tagging_set_device: ({ device }) => {
          selected = device ?? null;
          return { ...choice, selected };
        },
        tagging_resume: null,
      },
    });
    render(<AutoTaggingSettings hasLibrary />);
    await waitFor(async () => expect((await hardware()).textContent).toMatch(/^CPU/));
    await chooseOption(await hardware(), "自动");
    await screen.findByText("自动：有独显时用显卡");
    await act(() => emit("tagging-status", { ...running, tagged: 6 }));
    expect(screen.getByText("自动：当前用 CPU")).toBeTruthy();
    if (paused) {
      await act(() => emit("tagging-status", { state: "paused" }));
      fireEvent.click(await screen.findByRole("button", { name: "继续" }));
    }
    await act(() => emit("tagging-status", { state: "starting", device: "directMl" }));
    expect(screen.queryByText("自动：当前用 CPU")).toBeNull();
    expect(screen.getByText("自动：当前用显卡")).toBeTruthy();
  });
});

it("切换硬件时锁住写入，失败时保留原设备，两个错误各自显示和清除", async () => {
  const change = Promise.withResolvers<ModelChoice>();
  const fake = backend({
    status: running,
    replies: {
      tagging_set_device: () => change.promise,
      tagging_pick_package: "D:/model.zip",
      tagging_import_package: () => {
        throw { code: "message", message: "模型包损坏" };
      },
    },
  });
  render(<AutoTaggingSettings hasLibrary />);
  await screen.findByText("自动：当前用 CPU");
  const select = await hardware();
  const pick = screen.getByRole<HTMLButtonElement>("button", { name: "导入模型包…" });
  const deviceRow = within(screen.getByRole("listitem", { name: "硬件加速" }));
  const packageRow = within(screen.getByRole("listitem", { name: "模型包" }));
  await chooseOption(select, /^显卡/);
  expect(select.hasAttribute("disabled")).toBe(true);
  expect(pick.disabled).toBe(true);
  fireEvent.click(pick);
  expect(fake.calls("tagging_pick_package")).toHaveLength(0);
  await act(async () => change.reject({ code: "message", message: "切换失败" }));
  expect(deviceRow.getByRole("alert").textContent).toBe("切换失败");
  expect(deviceRow.getByText("自动：当前用 CPU")).toBeTruthy();
  expect(packageRow.queryByRole("alert")).toBeNull();
  expect(select.hasAttribute("disabled")).toBe(false);
  fireEvent.click(pick);
  expect((await packageRow.findByRole("alert")).textContent).toBe("模型包损坏");
  expect(deviceRow.getByRole("alert").textContent).toBe("切换失败");
  fake.on("tagging_set_device", { ...choice, selected: "cpu" });
  await chooseOption(select, /^CPU/);
  expect(deviceRow.queryByRole("alert")).toBeNull();
  expect(packageRow.getByRole("alert").textContent).toBe("模型包损坏");
});

it("切回自动时，新会话的设备早于写入回执到达也能保留", async () => {
  const change = Promise.withResolvers<ModelChoice>();
  backend({
    status: running,
    models: { ...choice, selected: "cpu" },
    replies: { tagging_set_device: () => change.promise },
  });
  render(<AutoTaggingSettings hasLibrary />);
  await chooseOption(await hardware(), "自动");
  await act(() => emit("tagging-status", { ...running, device: "directMl", gpu: "RX 6500 XT" }));
  await act(async () => change.resolve(choice));
  expect(screen.getByText("自动：当前用显卡（RX 6500 XT）")).toBeTruthy();
});

it("选择模型包时防止重入，选择失败后在模型包一行提示并解锁", async () => {
  const path = Promise.withResolvers<string | null>();
  const fake = backend({ replies: { tagging_pick_package: () => path.promise } });
  render(<AutoTaggingSettings hasLibrary />);
  const select = await hardware();
  const row = within(screen.getByRole("listitem", { name: "模型包" }));
  const pick = row.getByRole<HTMLButtonElement>("button", { name: "导入模型包…" });
  fireEvent.click(pick);
  fireEvent.click(pick);
  expect(fake.calls("tagging_pick_package")).toHaveLength(1);
  expect(select.hasAttribute("disabled")).toBe(true);
  await act(async () => path.reject({ code: "message", message: "无法选择文件" }));
  expect(row.getByRole("alert").textContent).toBe("无法选择文件");
  expect(pick.disabled).toBe(false);
  expect(select.hasAttribute("disabled")).toBe(false);
});
