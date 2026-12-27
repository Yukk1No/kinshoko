import { afterEach, beforeEach, expect, it, onTestFinished, vi } from "vitest";
import { fireEvent } from "@testing-library/react";
import { onFileDrop } from "../ipc";
import bridge from "../../src-tauri/src/file_drop.js?raw";
import config from "../../src-tauri/tauri.conf.json";

const { listen, unlisten, post, invoke } = vi.hoisted(() => ({
  listen: vi.fn(),
  unlisten: vi.fn(),
  post: vi.fn(),
  invoke: vi.fn(),
}));
vi.mock("@tauri-apps/api/webview", () => ({ getCurrentWebview: () => ({ listen }) }));
vi.mock("./invoke", () => ({ invoke }));

let stop: (() => void) | undefined;
const handler = vi.fn();
const transformCallback = vi.fn(() => 42);
const unregisterCallback = vi.fn();
const initialize = (origin = location.origin) =>
  window.eval(
    bridge
      .replace('"__KINSHOKO_APP_ORIGIN__"', JSON.stringify(origin))
      .replace('"__KINSHOKO_INVOKE_KEY__"', '"test-key"'),
  );
/** 第 `nth` 次发给原生端的请求 ID（从 0 数，负数从末尾数）。 */
const requestOf = (nth = -1): string => JSON.parse(post.mock.calls.at(nth)![0]).payload.request;
const reply = (outcome: { paths: string[] } | { error: unknown }, request = requestOf()) =>
  listen.mock.calls[0][1]({ payload: { request, ...outcome } });
const files = [new File(["image"], "image.png"), new File([], "folder")];
const transfer = { types: ["Files"], files };
const drag = (type: string, dataTransfer: object = transfer) => {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperty(event, "dataTransfer", { value: dataTransfer });
  window.dispatchEvent(event);
  return event;
};

beforeEach(async () => {
  vi.clearAllMocks();
  invoke.mockReset();
  listen.mockResolvedValue(unlisten);
  vi.stubGlobal("chrome", { webview: { postMessageWithAdditionalObjects: post } });
  vi.stubGlobal("__TAURI_INTERNALS__", { transformCallback, unregisterCallback });
  vi.stubGlobal("__KINSHOKO_FILE_DROP__", undefined);
  initialize();
  stop = await onFileDrop(handler);
});
afterEach(() => {
  stop?.();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function openOverlay(role: string) {
  const overlay = document.createElement("div");
  overlay.setAttribute("role", role);
  document.body.append(overlay);
  onTestFinished(() => overlay.remove());
  return overlay;
}

it.each(["menu", "dialog", "alertdialog"])("%s 打开时不提示也不发送拖放，关闭后立即恢复", (role) => {
  const overlay = openOverlay(role);
  expect(drag("dragenter").defaultPrevented).toBe(true);
  expect(drag("dragover").defaultPrevented).toBe(true);
  expect(drag("drop").defaultPrevented).toBe(true);
  expect(handler).not.toHaveBeenCalled();
  expect(post).not.toHaveBeenCalled();

  overlay.remove();
  drag("dragenter");
  expect(handler).toHaveBeenLastCalledWith({ kind: "enter", paths: [] });
  drag("drop");
  reply({ paths: ["next.png"] });
  expect(drops()).toEqual([{ kind: "drop", paths: ["next.png"] }]);
});

it.each(["menu", "dialog", "alertdialog"])("松手后才打开 %s，消费原生回信但不导入", (role) => {
  drag("drop");
  const old = requestOf();
  const overlay = openOverlay(role);
  reply({ paths: ["old.png"] }, old);
  expect(handler).not.toHaveBeenCalled();

  overlay.remove();
  reply({ paths: ["old.png"] }, old);
  drag("drop");
  reply({ paths: ["next.png"] });
  expect(drops()).toEqual([{ kind: "drop", paths: ["next.png"] }]);
});

it("悬停中打开模态框，清掉嵌套拖入提示，松手不再发送", () => {
  drag("dragenter");
  drag("dragenter");
  const modal = openOverlay("dialog");
  modal.setAttribute("aria-modal", "true");
  drag("dragover");
  expect(handler).toHaveBeenLastCalledWith({ kind: "leave" });
  drag("drop");
  expect(post).not.toHaveBeenCalled();
  modal.remove();
  drag("dragenter");
  expect(handler).toHaveBeenLastCalledWith({ kind: "enter", paths: [] });
});

it("弹窗挡住原生错误和超时回信，清掉正在显示的拖入提示", () => {
  vi.useFakeTimers();
  drag("drop");
  drag("drop");
  drag("dragenter");
  openOverlay("alertdialog");
  reply({ error: { code: "imageDecode" } });
  expect(handler).toHaveBeenLastCalledWith({ kind: "leave" });
  vi.advanceTimersByTime(10_000);
  expect(handler).toHaveBeenCalledTimes(2);
});

it("虚拟文件暂存期间打开弹窗，暂存完成也不导入", async () => {
  post.mockImplementationOnce(() => {
    throw new TypeError("virtual file");
  });
  const file = new File([], "image.png");
  Object.defineProperty(file, "arrayBuffer", { value: async () => new ArrayBuffer(0) });
  const staged = Promise.withResolvers<string>();
  invoke.mockReturnValueOnce(staged.promise);
  drag("drop", { types: ["Files"], files: [file] });
  await vi.waitFor(() => expect(invoke).toHaveBeenCalledOnce());
  openOverlay("alertdialog");
  staged.resolve("staged.png");
  await vi.waitFor(() => expect(invoke).toHaveResolved());
  expect(handler).not.toHaveBeenCalled();
});

it("轻提示和已隐藏的浮层不阻挡外拖", () => {
  openOverlay("dialog").className = "k-toast";
  openOverlay("menu").hidden = true;
  drag("drop");
  reply({ paths: ["next.png"] });
  expect(drops()).toEqual([{ kind: "drop", paths: ["next.png"] }]);
});

it("一批超时只报错一次，不暂存或重发，迟到回信不影响下一批", () => {
  vi.useFakeTimers();
  drag("drop");
  const old = requestOf();
  vi.advanceTimersByTime(9_999);
  expect(handler).not.toHaveBeenCalled();
  drag("drop");
  vi.advanceTimersByTime(1);
  expect(handler).toHaveBeenCalledWith({ kind: "error", error: expect.any(Error) });
  expect(handler.mock.calls[0][0].error.message).toMatch(/timed out/);
  expect(post).toHaveBeenCalledTimes(2);
  expect(invoke).not.toHaveBeenCalled();
  reply({ paths: ["late.png"] }, old);
  reply({ error: { code: "system", detail: "late" } }, old);
  reply({ paths: ["next.png"] });
  reply({ paths: ["duplicate.png"] });
  expect(handler).toHaveBeenCalledTimes(2);
  expect(handler).toHaveBeenLastCalledWith({ kind: "drop", paths: ["next.png"] });
  expect(vi.getTimerCount()).toBe(0);
  drag("drop");
  reply({ paths: ["new.png"] });
  expect(handler).toHaveBeenLastCalledWith({ kind: "drop", paths: ["new.png"] });
});

it("卸载时撤掉所有计时器，已经排队的回信也不再交付", () => {
  vi.useFakeTimers();
  drag("drop");
  drag("drop");
  expect(vi.getTimerCount()).toBe(2);
  stop?.();
  expect(vi.getTimerCount()).toBe(0);
  reply({ paths: ["old.png"] });
  expect(handler).not.toHaveBeenCalled();
});

it.each([[], [""], ["a.png", " "]].map((paths) => ({ paths })))("空路径报错一次，不导入半批 $paths", ({ paths }) => {
  vi.useFakeTimers();
  drag("drop");
  reply({ paths });
  reply({ paths: ["duplicate.png"] });
  expect(handler.mock.calls).toEqual([[{ kind: "error", error: expect.any(Error) }]]);
  expect(vi.getTimerCount()).toBe(0);
});

it("交接时只有新入口能暂存虚拟文件，旧入口的迟到回信作废", async () => {
  drag("drop");
  const old = requestOf();
  const current = vi.fn();
  const previous = stop;
  stop = await onFileDrop(current);
  reply({ paths: ["old.png"] }, old);
  expect.soft(handler).not.toHaveBeenCalled();
  const file = new File([], "virtual.png");
  Object.defineProperty(file, "arrayBuffer", { value: async () => new ArrayBuffer(0) });
  post.mockImplementationOnce(() => {
    throw new TypeError("virtual file");
  });
  invoke.mockResolvedValueOnce("staged.png");
  drag("drop", { types: ["Files"], files: [file] });
  previous?.();
  await vi.waitFor(() => expect(current).toHaveBeenCalledWith({ kind: "drop", paths: ["staged.png"] }));
  expect(post).toHaveBeenCalledTimes(2);
  expect(invoke).toHaveBeenCalledTimes(1);
});

it("原生监听注册得慢，完成时也不能重新接管已经交给新页面的拖放", async () => {
  const delayed = Promise.withResolvers<() => void>();
  const detach = vi.fn();
  listen.mockReturnValueOnce(delayed.promise);
  const stale = onFileDrop(handler);
  const current = vi.fn();
  stop = await onFileDrop(current);
  delayed.resolve(detach);
  await stale;
  expect(detach).toHaveBeenCalledTimes(1);
  drag("drop");
  expect(post).toHaveBeenCalledTimes(1);
  listen.mock.calls.at(-1)![1]({ payload: { request: requestOf(), paths: ["new.png"] } });
  expect(current).toHaveBeenCalledWith({ kind: "drop", paths: ["new.png"] });
  expect(handler).not.toHaveBeenCalled();
});

it("只接受 Files：内部图片、文件夹与普通文本拖动不阻止也不显示导入提示", () => {
  for (const types of [[], ["text/plain"], ["application/x-kinshoko-images"], ["application/x-kinshoko-folder"]]) {
    for (const type of ["dragenter", "dragover", "dragleave", "drop"]) {
      expect(drag(type, { types, files }).defaultPrevented).toBe(false);
    }
  }
  expect(handler).not.toHaveBeenCalled();
  expect(post).not.toHaveBeenCalled();
});

it("文件进入子元素不闪烁，最后离开才关闭提示，重复离开不让计数变负数", () => {
  expect(drag("dragenter").defaultPrevented).toBe(true);
  drag("dragenter");
  expect(drag("dragover").defaultPrevented).toBe(true);
  drag("dragleave");
  expect(handler.mock.calls).toEqual([[{ kind: "enter", paths: [] }]]);
  drag("dragleave");
  drag("dragleave");
  expect(handler.mock.calls).toEqual([[{ kind: "enter", paths: [] }], [{ kind: "leave" }]]);
  drag("dragenter");
  expect(handler).toHaveBeenLastCalledWith({ kind: "enter", paths: [] });
});

it("放下时清理嵌套状态并原样发送对象标记与 FileList，收到本窗口的路径才导入", () => {
  drag("dragenter");
  drag("dragenter");
  expect(drag("drop").defaultPrevented).toBe(true);
  expect(handler).toHaveBeenLastCalledWith({ kind: "leave" });
  expect(JSON.parse(post.mock.calls[0][0])).toEqual({
    cmd: "file_drop_ack",
    callback: 42,
    error: 42,
    payload: { kind: "kinshoko-file-drop", version: 2, request: expect.stringMatching(/^[0-9a-f-]{36}$/) },
    __TAURI_INVOKE_KEY__: "test-key",
  });
  expect(typeof post.mock.calls[0][0]).toBe("string");
  expect(transformCallback).toHaveBeenCalledWith(expect.any(Function), true);
  expect(post.mock.calls[0][1]).toBe(files);
  expect(listen).toHaveBeenCalledWith("kinshoko-file-drop", expect.any(Function));
  reply({ paths: ["D:\\image.png", "D:\\folder"] });
  expect(handler).toHaveBeenLastCalledWith({ kind: "drop", paths: ["D:\\image.png", "D:\\folder"] });
  drag("dragenter");
  expect(handler).toHaveBeenLastCalledWith({ kind: "enter", paths: [] });
});

it("空文件拖放只清理提示，不发送桥接消息", () => {
  drag("dragenter");
  drag("drop", { types: ["Files"], files: [] });
  expect(handler).toHaveBeenLastCalledWith({ kind: "leave" });
  expect(post).not.toHaveBeenCalled();
  expect(invoke).not.toHaveBeenCalled();
});

it("stages virtual files as raw bytes after the disk bridge throws", async () => {
  post.mockImplementationOnce(() => {
    throw new TypeError("virtual file");
  });
  const file = new File([new Uint8Array([1, 2, 3])], "雪 image.jpg");
  Object.defineProperty(file, "arrayBuffer", { value: async () => new Uint8Array([1, 2, 3]).buffer });
  invoke.mockResolvedValueOnce("C:\\staged\\image.png");
  drag("drop", { types: ["text/html", "Files"], files: [file] });
  await vi.waitFor(() => expect(handler).toHaveBeenCalledWith({ kind: "drop", paths: ["C:\\staged\\image.png"] }));
  expect(invoke).toHaveBeenCalledWith("plugin:desktop|stage_dropped_image", new Uint8Array([1, 2, 3]), {
    headers: { "x-file-name": encodeURIComponent(file.name) },
  });
});

it.each([false, true])(
  "snapshots the folder for virtual files without leaking it after failure=%s",
  async (failure) => {
    post.mockImplementationOnce(() => {
      throw new TypeError("virtual file");
    });
    const file = new File([], "image.png");
    Object.defineProperty(file, "arrayBuffer", { value: async () => new ArrayBuffer(0) });
    const error = new Error("cannot stage image");
    let finish!: () => void;
    invoke.mockImplementationOnce(
      () =>
        new Promise<string>((resolve, reject) => {
          finish = () => (failure ? reject(error) : resolve("staged.png"));
        }),
    );
    const library = document.createElement("section");
    library.dataset.libraryId = "L";
    const folder = document.createElement("button");
    folder.dataset.folderId = "F";
    library.append(folder);
    document.body.append(library);
    fireEvent.drop(folder, { dataTransfer: { types: ["Files"], files: [file] } });
    folder.dataset.folderId = "changed";
    library.remove();
    await vi.waitFor(() => expect(invoke).toHaveBeenCalledTimes(1));
    finish();
    await vi.waitFor(() =>
      expect(handler).toHaveBeenLastCalledWith(
        failure
          ? { kind: "error", error }
          : {
              kind: "drop",
              paths: ["staged.png"],
              destination: { libraryId: "L", folderId: "F" },
              direct: true,
            },
      ),
    );
    drag("drop");
    reply({ paths: ["D:\\next.png"] });
    expect(handler).toHaveBeenLastCalledWith({ kind: "drop", paths: ["D:\\next.png"] });
  },
);

it("allows raw IPC requests in the release content security policy", () => {
  const connect = config.app.security.csp.split(";").find((directive) => directive.trim().startsWith("connect-src "));
  expect(connect?.trim().split(/\s+/)).toEqual(expect.arrayContaining(["ipc:", "http://ipc.localhost"]));
});

it.each(["stage", "read"])("reports virtual file %s failures instead of silently dropping them", async (failure) => {
  post.mockImplementationOnce(() => {
    throw new TypeError("virtual file");
  });
  const error = new Error("cannot read image");
  const file = new File([], "image.png");
  Object.defineProperty(file, "arrayBuffer", {
    value:
      failure === "read"
        ? async () => {
            throw error;
          }
        : async () => new ArrayBuffer(0),
  });
  invoke.mockRejectedValueOnce(error);
  drag("drop", { types: ["Files"], files: [file] });
  await vi.waitFor(() => expect(handler).toHaveBeenCalledWith({ kind: "error", error }));
  expect(handler).not.toHaveBeenCalledWith(expect.objectContaining({ kind: "drop" }));
});

it("stages all files before delivering one drop and ignores completion after unsubscribe", async () => {
  post.mockImplementationOnce(() => {
    throw new TypeError("virtual file");
  });
  const file = new File([], "image.png");
  Object.defineProperty(file, "arrayBuffer", { value: async () => new ArrayBuffer(0) });
  let finish!: (path: string) => void;
  invoke.mockResolvedValueOnce("first.png").mockImplementationOnce(
    () =>
      new Promise<string>((resolve) => {
        finish = resolve;
      }),
  );
  drag("drop", { types: ["Files"], files: [file, file] });
  await vi.waitFor(() => expect(invoke).toHaveBeenCalledTimes(2));
  expect(handler).not.toHaveBeenCalled();
  stop?.();
  stop = undefined;
  finish("second.png");
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(handler).not.toHaveBeenCalled();
});

it("snapshots the sidebar folder at drop, not at the later native path reply", () => {
  const library = document.createElement("section");
  library.dataset.libraryId = "other-library";
  const folder = document.createElement("button");
  folder.dataset.folderId = "target-folder";
  const count = document.createElement("span");
  folder.append(count);
  library.append(folder);
  document.body.append(library);
  fireEvent.drop(count, { dataTransfer: transfer });
  folder.dataset.folderId = "changed-folder";
  library.remove();
  drag("dragenter");
  drag("dragleave");
  reply({ paths: ["D:\\image.png"] });
  expect(handler).toHaveBeenLastCalledWith({
    kind: "drop",
    paths: ["D:\\image.png"],
    destination: { libraryId: "other-library", folderId: "target-folder" },
    direct: true,
  });
  drag("drop");
  reply({ paths: ["D:\\next.png"] });
  expect(handler).toHaveBeenLastCalledWith({ kind: "drop", paths: ["D:\\next.png"] });
});

it("智能文件夹及其子元素拒收文件，不回退到正在看的文件夹，也不请求路径或暂存", async () => {
  const prefill = vi.fn(() => into("A"));
  stop = await onFileDrop(handler, undefined, prefill);
  const smart = sidebarFolder("SF");
  smart.dataset.smart = "";
  const name = document.createElement("span");
  smart.append(name);
  for (const target of [smart, name]) {
    fireEvent.dragEnter(target, { dataTransfer: transfer });
    expect(fireEvent.drop(target, { dataTransfer: transfer })).toBe(false);
    expect(handler).toHaveBeenLastCalledWith({ kind: "leave" });
  }
  smart.parentElement!.remove();
  expect(prefill).not.toHaveBeenCalled();
  expect(post).not.toHaveBeenCalled();
  expect(invoke).not.toHaveBeenCalled();
  expect(drops()).toEqual([]);
  drag("drop");
  expect(prefill).toHaveBeenCalledTimes(1);
  expect(post).toHaveBeenCalledTimes(1);
});

it("empty drops on a folder do not leak its destination to a later drop", () => {
  const library = document.createElement("section");
  library.dataset.libraryId = "L";
  const folder = document.createElement("button");
  folder.dataset.folderId = "F";
  library.append(folder);
  document.body.append(library);
  fireEvent.drop(folder, { dataTransfer: { types: ["Files"], files: [] } });
  library.remove();
  expect(post).not.toHaveBeenCalled();
  drag("drop");
  reply({ paths: ["D:\\next.png"] });
  expect(handler).toHaveBeenLastCalledWith({ kind: "drop", paths: ["D:\\next.png"] });
});

const sidebarFolder = (id: string) => {
  const library = document.createElement("section");
  library.dataset.libraryId = "L";
  const folder = document.createElement("button");
  folder.dataset.folderId = id;
  library.append(folder);
  document.body.append(library);
  return folder;
};
const drops = () => handler.mock.calls.map(([drop]) => drop).filter((drop) => drop.kind === "drop");
const into = (folderId: string) => ({ destination: { libraryId: "L", folderId }, direct: true });

it.each([
  { order: "先后", replies: [0, 1] },
  { order: "颠倒", replies: [1, 0] },
])("连续两次拖放各用各的文件夹，回信顺序$order都一样", ({ replies }) => {
  fireEvent.drop(sidebarFolder("A"), { dataTransfer: transfer });
  fireEvent.drop(sidebarFolder("B"), { dataTransfer: transfer });
  const results = [
    { kind: "drop", paths: ["D:\\a.png"], ...into("A") },
    { kind: "drop", paths: ["D:\\b.png"], ...into("B") },
  ];
  for (const nth of replies) reply({ paths: results[nth].paths }, requestOf(nth));
  expect(drops()).toEqual(replies.map((nth) => results[nth]));
});

it("第一次读路径失败时说明原因，第二次仍用自己的文件夹", () => {
  fireEvent.drop(sidebarFolder("A"), { dataTransfer: transfer });
  fireEvent.drop(sidebarFolder("B"), { dataTransfer: transfer });
  const error = { code: "system", detail: "path" };
  reply({ error }, requestOf(0));
  expect(handler).toHaveBeenLastCalledWith({ kind: "error", error });
  reply({ paths: ["D:\\b.png"] }, requestOf(1));
  expect(drops()).toEqual([{ kind: "drop", paths: ["D:\\b.png"], ...into("B") }]);
});

it("等磁盘路径时又拖进浏览器图片，前一次的文件夹不丢", async () => {
  fireEvent.drop(sidebarFolder("A"), { dataTransfer: transfer });
  post.mockImplementationOnce(() => {
    throw new TypeError("virtual file");
  });
  const file = new File([], "image.png");
  Object.defineProperty(file, "arrayBuffer", { value: async () => new ArrayBuffer(0) });
  invoke.mockResolvedValueOnce("staged.png");
  fireEvent.drop(sidebarFolder("B"), { dataTransfer: { types: ["Files"], files: [file] } });
  reply({ paths: ["D:\\a.png"] }, requestOf(0));
  await vi.waitFor(() => expect(drops()).toHaveLength(2));
  expect(drops()).toEqual([
    { kind: "drop", paths: ["D:\\a.png"], ...into("A") },
    { kind: "drop", paths: ["staged.png"], ...into("B") },
  ]);
});

it("拖进来时报出件数，只数文件；浏览器没给出拖放项时不猜", () => {
  drag("dragenter", { ...transfer, items: [{ kind: "file" }, { kind: "string" }, { kind: "file" }] });
  expect(handler).toHaveBeenLastCalledWith({ kind: "enter", paths: [], count: 2 });
  drag("dragleave");
  drag("dragenter", { ...transfer, items: [] });
  expect(handler).toHaveBeenLastCalledWith({ kind: "enter", paths: [] });
});

/** 拖放项：文件，或（`folder`）一个文件夹。 */
const item = (folder: boolean) => ({ kind: "file", webkitGetAsEntry: () => ({ isDirectory: folder }) });

it("拖着文件夹时记住位置，但不算直接放进去", () => {
  fireEvent.drop(sidebarFolder("A"), { dataTransfer: { ...transfer, items: [item(false), item(true)] } });
  reply({ paths: ["D:\\参考"] });
  fireEvent.drop(sidebarFolder("B"), { dataTransfer: { ...transfer, items: [item(false)] } });
  reply({ paths: ["D:\\b.png"] });
  expect(drops()).toEqual([
    { kind: "drop", paths: ["D:\\参考"], destination: { libraryId: "L", folderId: "A" } },
    { kind: "drop", paths: ["D:\\b.png"], ...into("B") },
  ]);
});

it("没有指着文件夹行时，用松手那一刻正在看的位置与是否直接放", async () => {
  stop?.();
  let viewed = { destination: { libraryId: "L", folderId: "A" as string | null }, direct: true };
  stop = await onFileDrop(handler, undefined, () => viewed);
  drag("drop");
  viewed = { destination: { libraryId: "L", folderId: null }, direct: false };
  listen.mock.calls.at(-1)![1]({ payload: { request: requestOf(), paths: ["D:\\a.png"] } });
  drag("drop");
  listen.mock.calls.at(-1)![1]({ payload: { request: requestOf(), paths: ["D:\\b.png"] } });
  expect(drops()).toEqual([
    { kind: "drop", paths: ["D:\\a.png"], ...into("A") },
    { kind: "drop", paths: ["D:\\b.png"], destination: { libraryId: "L", folderId: null } },
  ]);
});

it("不认识的请求 ID 和重复的回信都不导入", () => {
  drag("drop");
  reply({ paths: ["D:\\other.png"] }, "unknown");
  expect(drops()).toEqual([]);
  reply({ paths: ["D:\\image.png"] });
  reply({ paths: ["D:\\image.png"] });
  expect(drops()).toEqual([{ kind: "drop", paths: ["D:\\image.png"] }]);
});

it("桥接不向外部来源暴露发送入口，也不把调用密钥写进函数体", () => {
  const send = Reflect.get(window, "__KINSHOKO_FILE_DROP__");
  expect(send.toString()).not.toContain("test-key");
  Reflect.set(window, "__KINSHOKO_FILE_DROP__", undefined);
  initialize("https://other.example");
  expect(Reflect.get(window, "__KINSHOKO_FILE_DROP__")).toBeUndefined();
});

it("桥接发送失败时释放确认回调", () => {
  post.mockImplementationOnce(() => {
    throw new Error("bridge failed");
  });
  expect(() => Reflect.get(window, "__KINSHOKO_FILE_DROP__")(files, "request")).toThrow("bridge failed");
  expect(unregisterCallback).toHaveBeenCalledWith(42);
});

it.each(["dragend", "Escape", "drop"])("取消或内部放下也清理提示：%s", (cancel) => {
  drag("dragenter");
  drag("dragenter");
  if (cancel === "Escape") fireEvent.keyDown(window, { key: "Escape" });
  else if (cancel === "drop") drag("drop", { types: ["application/x-kinshoko-images"] });
  else window.dispatchEvent(new Event("dragend"));
  expect(handler).toHaveBeenLastCalledWith({ kind: "leave" });
  drag("dragleave");
  drag("dragenter");
  expect(handler).toHaveBeenLastCalledWith({ kind: "enter", paths: [] });
  expect(post).not.toHaveBeenCalled();
});

it("取消订阅会移除窗口监听与原生路径监听", () => {
  stop?.();
  stop = undefined;
  drag("dragenter");
  drag("drop");
  expect(handler).not.toHaveBeenCalled();
  expect(post).not.toHaveBeenCalled();
  expect(unlisten).toHaveBeenCalledTimes(1);
});
