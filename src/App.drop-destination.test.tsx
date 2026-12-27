import { afterEach, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { emit } from "@tauri-apps/api/event";
import { App } from "./App";
import { backend, expandLibrary, library, sent } from "./App.fixtures";
import { dropFiles } from "./test/fileDrop";
import { status } from "./subscriptions/subscriptions.fixtures";
import "./test/subscriptionsPage";

afterEach(() => vi.unstubAllGlobals());

function sendDrop(target: Element | Window = window, getData = vi.fn()) {
  const bridge = vi.fn<(files: FileList, request: string) => void>();
  vi.stubGlobal("__KINSHOKO_FILE_DROP__", bridge);
  fireEvent.drop(target, { dataTransfer: { types: ["Files"], getData, files: [new File(["image"], "image.png")] } });
  return bridge;
}

it("没有图库时只交给空页一次，隐藏的图片页不请求路径", async () => {
  backend(null, undefined, { open_package: () => Promise.reject({ code: "notAKinshokoFile" }) });
  render(<App />);
  await screen.findByRole("button", { name: "新建图库" });
  const bridge = sendDrop();
  expect(bridge).toHaveBeenCalledTimes(1);
  const request = bridge.mock.calls[0][1];
  await act(() => emit("kinshoko-file-drop", { request, paths: ["D:\\image.png"] }));
  expect(sent("open_package")).toEqual([{ path: "D:\\image.png" }]);
  expect(sent("import_backups")).toEqual([]);
});

it("没有图库时也显示拖放桥返回的错误", async () => {
  backend(null);
  render(<App />);
  await screen.findByRole("button", { name: "新建图库" });
  const request = sendDrop().mock.calls[0][1];
  await act(() => emit("kinshoko-file-drop", { request, error: { code: "imageDecode", detail: "bad image" } }));
  expect(await screen.findByText(/图片解码失败：bad image/)).toBeTruthy();
  expect(sent("open_package")).toEqual([]);
});

it("订阅页不请求路径，切回图片页也不接收离开前的回信", async () => {
  backend(library, undefined, { subscription_status: status(), subscriptions: [] });
  render(<App />);
  await screen.findAllByRole("img");
  const late = dropFiles();
  fireEvent.click(await screen.findByRole("button", { name: "订阅" }));
  await screen.findByRole("main", { name: "订阅" });
  const hidden = sendDrop();
  expect.soft(hidden).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "图片与文件夹" }));
  await screen.findAllByRole("img");
  await late(["D:\\old.png"]);
  expect(sent("import_backups")).toEqual([]);
  await dropFiles()(["D:\\new.png"]);
  expect(await screen.findByText("new.png")).toBeTruthy();
});

it("两批拖到墙上，切换文件夹后逆序回信，各自预填松手时的位置", async () => {
  backend(library);
  render(<App />);
  await screen.findAllByRole("img");
  await expandLibrary();
  fireEvent.click(await screen.findByRole("button", { name: "人物（1 张）" }));
  const first = dropFiles();
  fireEvent.click(screen.getByRole("button", { name: "全部图片（2 张）" }));
  const second = dropFiles();
  await second(["D:\\second.png"]);
  const dialog = await screen.findByRole("dialog", { name: "导入图片" });
  expect(within(dialog).getByRole("combobox", { name: "文件夹" }).textContent).toContain("未归类");
  fireEvent.click(within(dialog).getByRole("button", { name: "取消" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  await first(["D:\\first.png"]);
  const earlier = await screen.findByRole("dialog", { name: "导入图片" });
  expect(within(earlier).getByText("first.png")).toBeTruthy();
  expect(within(earlier).getByRole("combobox", { name: "文件夹" }).textContent).toContain("人物");
});

it("拖过侧栏时只标出指针下的文件夹，离开行、离窗或取消就清除", async () => {
  backend(library);
  render(<App />);
  await screen.findAllByRole("img");
  await expandLibrary();
  const folder = await screen.findByRole("button", { name: /人物.*1/ });
  const files = { dataTransfer: { types: ["Files"] } };
  fireEvent.dragEnter(window, files);
  fireEvent.dragEnter(folder, files);
  fireEvent.dragOver(folder, files);
  expect(folder.hasAttribute("data-drop")).toBe(true);
  expect(screen.getByRole("img", { name: "松开即可导入到 人物" }).textContent).toBe("人物");
  fireEvent.dragLeave(folder, files);
  expect(folder.hasAttribute("data-drop")).toBe(false);
  expect(screen.getByRole("img", { name: "松开即可导入到 工作参考" }).textContent).toBe("工作参考");

  fireEvent.dragOver(folder, files);
  fireEvent.dragLeave(window, files);
  expect(folder.hasAttribute("data-drop")).toBe(false);
  expect(document.querySelector(".k-drop-hint")).toBeNull();
  fireEvent.dragEnter(folder, files);
  fireEvent.dragOver(folder, files);
  expect(folder.hasAttribute("data-drop")).toBe(true);
  fireEvent.keyDown(window, { key: "Escape" });
  expect(folder.hasAttribute("data-drop")).toBe(false);
  expect(document.querySelector(".k-drop-hint")).toBeNull();
});

it("external files dropped on a sidebar folder use that folder without navigating or remembering it", async () => {
  backend(library);
  render(<App />);
  await screen.findAllByRole("img");
  await expandLibrary();
  const folder = await screen.findByRole("button", { name: /人物.*1/ });
  fireEvent.dragEnter(folder, { dataTransfer: { types: ["Files"] } });
  const count = folder.querySelector(".sidebar-count")!;
  fireEvent.dragOver(count, { dataTransfer: { types: ["Files"] } });
  expect(folder.hasAttribute("data-drop")).toBe(true);
  const getData = vi.fn();
  const bridge = sendDrop(count, getData);
  expect(getData).not.toHaveBeenCalled();
  expect(folder.hasAttribute("data-drop")).toBe(false);
  expect(bridge).toHaveBeenCalledTimes(1);
  expect(sent("edit")).toEqual([]);
  await act(() => emit("kinshoko-file-drop", { request: bridge.mock.calls[0][1], paths: ["D:\\image.png"] }));
  const dialog = await screen.findByRole("dialog", { name: "导入图片" });
  expect(within(dialog).getByRole("combobox", { name: "文件夹" }).textContent).toContain("人物");
  const start = within(dialog).getByRole("button", { name: "开始导入" });
  await waitFor(() => expect(start).toHaveProperty("disabled", false));
  fireEvent.click(start);
  await waitFor(() =>
    expect(sent("start_import")).toEqual([
      expect.objectContaining({
        libraryId: "L1",
        source: { paths: ["D:\\image.png"] },
        destination: { libraryId: "L1", folderId: "F1" },
      }),
    ]),
  );
  expect(sent("remember_import_destination")).toEqual([]);
  expect(folder.getAttribute("aria-current")).toBeNull();
});

it.each([
  { first: "文件夹", expected: "人物" },
  { first: "空白处", expected: "未归类" },
])("第一批的路径还没回来就拖第二批：先拖到$first的那批仍预填$expected", async ({ first, expected }) => {
  backend(library);
  render(<App />);
  await screen.findAllByRole("img");
  await expandLibrary();
  const folder = await screen.findByRole("button", { name: /人物.*1/ });
  const targets = first === "文件夹" ? [folder, window] : [window, folder];
  const [replyFirst, replySecond] = targets.map((target) => dropFiles(target));
  await replyFirst(["D:\\first.png"]);
  await replySecond(["D:\\second.png"]);
  const dialog = await screen.findByRole("dialog", { name: "导入图片" });
  expect(within(dialog).getByText("first.png")).toBeTruthy();
  expect(within(dialog).getByRole("combobox", { name: "文件夹" }).textContent).toContain(expected);
  expect(await screen.findByText("正在导入，结束后再拖进来")).toBeTruthy();
});
