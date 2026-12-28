import { afterEach, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { emit } from "@tauri-apps/api/event";
import type { ImportTaskSnapshot } from "./bindings/ImportTaskSnapshot";
import { App } from "./App";
import { backend, expandLibrary, library, sent } from "./App.fixtures";
import { dropFiles } from "./test/fileDrop";
import { animations } from "./test/platform";
import { status } from "./subscriptions/subscriptions.fixtures";
import "./test/subscriptionsPage";

afterEach(() => {
  vi.unstubAllGlobals();
  document.documentElement.removeAttribute("style");
  // 后端夹具每次从 T1 开始，不能复用上一个用例已消耗的撤销记录。
  localStorage.clear();
});

/** 直接放进“人物”的那次导入。 */
const intoPeople = (paths: string[]) => ({
  libraryId: "L1",
  source: { paths },
  options: { eagleDeletedContent: "skipDeleted" },
  destination: { libraryId: "L1", folderId: "F1" },
});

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
  expect(await screen.findByText(/无法打开这张图片/)).toBeTruthy();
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

it("两批拖到墙上，切换文件夹后逆序回信，各自按松手时的位置放", async () => {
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
  // 松手时正看着“人物”：不再问，直接放进去。
  await waitFor(() => expect(sent("start_import")).toEqual([intoPeople(["D:\\first.png"])]));
  expect(screen.queryByRole("dialog")).toBeNull();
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
  await waitFor(() => expect(sent("start_import")).toEqual([intoPeople(["D:\\image.png"])]));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(sent("remember_import_destination")).toEqual([]);
  expect(folder.getAttribute("aria-current")).toBeNull();
});

it("第一批的路径还没回来就拖第二批：先拖到空白处的那批仍预填未归类", async () => {
  backend(library);
  render(<App />);
  await screen.findAllByRole("img");
  await expandLibrary();
  const folder = await screen.findByRole("button", { name: /人物.*1/ });
  const [replyFirst, replySecond] = [window, folder].map((target) => dropFiles(target));
  await replyFirst(["D:\\first.png"]);
  await replySecond(["D:\\second.png"]);
  const dialog = await screen.findByRole("dialog", { name: "导入图片" });
  expect(within(dialog).getByText("first.png")).toBeTruthy();
  expect(within(dialog).getByRole("combobox", { name: "文件夹" }).textContent).toContain("未归类");
  expect(await screen.findByText("正在导入，结束后再拖进来")).toBeTruthy();
});

it("第一批的路径还没回来就拖第二批：先拖到文件夹的那批仍放进它，后一批说一声", async () => {
  backend(library);
  render(<App />);
  await screen.findAllByRole("img");
  await expandLibrary();
  const folder = await screen.findByRole("button", { name: /人物.*1/ });
  const [replyFirst, replySecond] = [folder, window].map((target) => dropFiles(target));
  await replyFirst(["D:\\first.png"]);
  await replySecond(["D:\\second.png"]);
  expect(await screen.findByText("正在导入，结束后再拖进来")).toBeTruthy();
  await waitFor(() => expect(sent("start_import")).toEqual([intoPeople(["D:\\first.png"])]));
});

it.each([
  { source: "Eagle 库", answers: { import_contains_eagle: true }, title: "从 Eagle 导入" },
  { source: "备份和图片", answers: { import_backups: ["D:\\backup"] }, title: "导入图片" },
])("拖到文件夹上的有$source时仍先确认，位置预填这个文件夹", async ({ answers, title }) => {
  backend(library, undefined, answers);
  render(<App />);
  await screen.findAllByRole("img");
  await expandLibrary();
  await dropFiles(await screen.findByRole("button", { name: /人物.*1/ }))(["D:\\backup", "D:\\a.png"]);
  const dialog = await screen.findByRole("dialog", { name: title });
  expect(within(dialog).getByRole("combobox", { name: "文件夹" }).textContent).toContain("人物");
  expect(sent("start_import")).toEqual([]);
});

/** 正拖着三张图。 */
const three = { dataTransfer: { types: ["Files"], items: Array.from({ length: 3 }, () => ({ kind: "file" })) } };

async function viewPeople() {
  await screen.findAllByRole("img");
  await expandLibrary();
  const people = await screen.findByRole("button", { name: "人物（1 张）" });
  fireEvent.click(people);
  await waitFor(() => expect(people.getAttribute("aria-current")).toBe("page"));
  return people;
}

it("看着普通文件夹时墙上让出一格写明去向，指到别的行就跟着改，侧栏同一行写会多出几张", async () => {
  backend(library);
  render(<App />);
  const people = await viewPeople();
  const hair = screen.getByRole("button", { name: /^发型/ });
  fireEvent.dragEnter(window, three);
  const slot = await screen.findByRole("img", { name: "松开即可导入 3 张到 人物" });
  expect(slot.textContent).toBe("工作参考人物3 张");
  expect(document.querySelector(".k-drop-hint")).toBeNull();
  expect(people.dataset.drop).toBe("files");
  expect(within(people).getByText("+3")).toBeTruthy();

  fireEvent.dragEnter(hair, three);
  fireEvent.dragOver(hair, three);
  expect(screen.getByRole("img", { name: "松开即可导入 3 张到 发型" }).textContent).toBe("人物发型3 张");
  expect(hair.dataset.drop).toBe("files");
  expect(people.hasAttribute("data-drop")).toBe(false);

  fireEvent.dragLeave(hair, three);
  expect(screen.getByRole("img", { name: "松开即可导入 3 张到 人物" })).toBeTruthy();
  fireEvent.dragLeave(window, three);
  expect(document.querySelector(".wall-drop")).toBeNull();
  expect(people.hasAttribute("data-drop")).toBe(false);
});

it("离开时虚位留一个读屏读不到的副本淡出，做完就拿掉", async () => {
  document.documentElement.style.setProperty("--t", "200ms");
  document.documentElement.style.setProperty("--t-fast", "120ms");
  backend(library);
  render(<App />);
  await viewPeople();
  fireEvent.dragEnter(window, three);
  await screen.findByRole("img", { name: "松开即可导入 3 张到 人物" });
  fireEvent.dragLeave(window, three);
  expect(screen.queryByRole("img", { name: /松开即可导入/ })).toBeNull();
  const ghosts = document.querySelectorAll<HTMLElement>(".wall-drop");
  expect(ghosts).toHaveLength(1);
  expect(ghosts[0].dataset.leaving).toBe("");
  expect(ghosts[0].getAttribute("aria-hidden")).toBe("true");
  expect(ghosts[0].hasAttribute("aria-live")).toBe(false);
  act(() => animations(ghosts[0])[0].finish());
  expect(document.querySelector(".wall-drop")).toBeNull();
});

it("侧栏还没滑到头就离开：淡出的副本照着图片墙那段滑动走，不横跳", async () => {
  document.documentElement.style.setProperty("--t", "200ms");
  document.documentElement.style.setProperty("--t-fast", "120ms");
  backend(library);
  render(<App />);
  await viewPeople();
  fireEvent.dragEnter(window, three);
  await screen.findByRole("img", { name: "松开即可导入 3 张到 人物" });
  const back = [{ translate: "170px" }, { translate: "0px" }];
  Object.defineProperty(document.querySelector(".wall-area > .wall"), "getAnimations", {
    value: () => [
      {
        transitionProperty: "translate",
        startTime: 40,
        effect: { getKeyframes: () => back, getTiming: () => ({ duration: 90 }) },
      },
    ],
  });
  const animate = vi.spyOn(HTMLElement.prototype, "animate");
  fireEvent.dragLeave(window, three);
  const ghost = document.querySelector<HTMLElement>(".wall-drop[data-leaving]")!;
  await waitFor(() => expect(animate).toHaveBeenCalledWith(back, { duration: 90 }));
  const call = animate.mock.calls.findIndex(([keyframes]) => keyframes === back);
  expect(animate.mock.contexts[call]).toBe(ghost);
  expect(animate.mock.results[call].value.startTime).toBe(40);
  animate.mockRestore();
});

it("墙只滚了几像素时，虚位跟着上移，与让位后的图对齐", async () => {
  backend(library);
  render(<App />);
  await viewPeople();
  const slotTop = async (scrolled: number) => {
    document.querySelector("[data-wall-scroller]")!.scrollTop = scrolled;
    fireEvent.dragEnter(window, three);
    const { top } = (await screen.findByRole("img", { name: "松开即可导入 3 张到 人物" })).style;
    fireEvent.dragLeave(window, three);
    return top;
  };
  expect(await slotTop(0)).toBe("12px");
  expect(await slotTop(4)).toBe("8px");
  expect(await slotTop(300)).toBe("12px");
});

it("侧栏收着时拖进来就滑开，离开就收回，开合的记录不变", async () => {
  backend(library);
  render(<App />);
  await viewPeople();
  fireEvent.click(screen.getByRole("button", { name: "收起侧栏" }));
  const sheet = () => document.querySelector<HTMLElement>(".sidebar-slot")!;
  expect(sheet().dataset.collapsed).toBe("true");
  fireEvent.dragEnter(window, three);
  await waitFor(() => expect(sheet().dataset.collapsed).toBe("false"));
  expect(sheet().inert).toBeFalsy();
  expect(document.querySelector(".main-clip")!.hasAttribute("data-borrowed")).toBe(true);
  // 展开按钮还在：侧栏只是借出来，没有真的打开。
  expect(screen.getByRole("button", { name: "展开侧栏" })).toBeTruthy();
  fireEvent.dragLeave(window, three);
  expect(sheet().dataset.collapsed).toBe("true");
  expect(document.querySelector(".main-clip")!.hasAttribute("data-borrowed")).toBe(false);
});

const landed = (imageIds: string[]): ImportTaskSnapshot => ({
  taskId: "T1",
  destination: { libraryId: "L1", folderId: "F1" },
  libraryName: "工作参考",
  folderName: "人物",
  progress: { done: 1, total: 1 },
  finishing: false,
  warnings: [],
  report: {
    cancelled: false,
    fromEagle: false,
    eagleMissing: 0,
    eagleRelocations: [],
    sealedDuplicates: false,
    privateSummary: false,
    trashDuplicates: false,
    items: imageIds.map((imageId) => ({ path: `${imageId}.png`, outcome: { kind: "imported", imageId } })),
  },
});

it.each([
  { place: "眼前的文件夹", viewing: true },
  { place: "别的文件夹", viewing: false },
])("直接放进$place：提示写明张数与去向，能撤销，不在眼前时才带“查看”", async ({ viewing }) => {
  let tasks: ImportTaskSnapshot[] = [];
  backend(library, undefined, {
    import_tasks: () => tasks,
    undo_import_batch: { undoneCount: 2, skippedCount: 0, privateSummary: false },
    dismiss_import: () => null,
  });
  render(<App />);
  let target: Element | Window = window;
  if (viewing) await viewPeople();
  else {
    await screen.findAllByRole("img");
    await expandLibrary();
    target = await screen.findByRole("button", { name: "人物（1 张）" });
  }
  await dropFiles(target)(["D:\\a.png", "D:\\b.png"]);
  await waitFor(() => expect(sent("start_import")).toEqual([intoPeople(["D:\\a.png", "D:\\b.png"])]));
  tasks = [landed(["a", "b"])];
  expect(await screen.findByText("已导入 2 张到 人物", undefined, { timeout: 5000 })).toBeTruthy();
  expect(screen.queryByRole("button", { name: "查看" }) !== null).toBe(!viewing);
  fireEvent.click(screen.getByRole("button", { name: "撤销" }));
  expect(await screen.findByText("已撤销导入")).toBeTruthy();
  expect(sent("undo_import_batch")).toEqual([{ libraryId: "L1", taskId: "T1" }]);
  await waitFor(() => expect(sent("dismiss_import")).toEqual([{ libraryId: "L1", taskId: "T1" }]));
});

it("拖到别的文件夹后点查看，仍能从结果卡撤销原任务", async () => {
  let tasks: ImportTaskSnapshot[] = [];
  backend(library, undefined, {
    import_tasks: () => tasks,
    undo_import_batch: { undoneCount: 1, skippedCount: 0, privateSummary: false },
    dismiss_import: () => null,
  });
  render(<App />);
  await screen.findAllByRole("img");
  await expandLibrary();
  await dropFiles(await screen.findByRole("button", { name: "人物（1 张）" }))(["D:/a.png"]);
  await waitFor(() => expect(sent("start_import")).toEqual([intoPeople(["D:/a.png"])]));
  tasks = [landed(["a"])];
  fireEvent.click(await screen.findByRole("button", { name: "查看" }, { timeout: 5000 }));
  const card = await screen.findByRole("region", { name: "导入结果" });
  fireEvent.click(within(card).getByRole("button", { name: "撤销" }));
  await screen.findByText("已撤销导入");
  expect(sent("undo_import_batch")).toEqual([{ libraryId: "L1", taskId: "T1" }]);
  expect(sent("dismiss_import")).toEqual([{ libraryId: "L1", taskId: "T1" }]);
});

it("外部文件直接进入折起的图库时，停在原地也能临时展开", async () => {
  backend(library);
  render(<App />);
  await screen.findAllByRole("img");
  const header = await screen.findByRole("button", { name: "展开工作参考" });
  fireEvent.dragEnter(header, three);
  fireEvent.dragOver(header, three);
  fireEvent.dragOver(header, three);
  expect(await screen.findByRole("button", { name: "人物（1 张）" }, { timeout: 2500 })).toBeTruthy();
  fireEvent.dragLeave(header, three);
  expect(await screen.findByRole("button", { name: "展开工作参考" })).toBeTruthy();
});
