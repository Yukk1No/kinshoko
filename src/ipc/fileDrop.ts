import { commands } from "../bindings/commands";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import type { UnlistenFn } from "@tauri-apps/api/event";
import type { CommandError } from "../bindings/CommandError";
import type { SaveDestination } from "../bindings/SaveDestination";

export type FileDrop =
  | { kind: "enter"; paths: string[] }
  | { kind: "drop"; paths: string[]; destination?: SaveDestination }
  | { kind: "leave" }
  | { kind: "error"; error: unknown };

type FileBridge = {
  __KINSHOKO_FILE_DROP__: (files: FileList, request: string) => void;
};

/** 原生端对一次拖放的回信，`request` 是发出时的 ID。 */
type FileDropReply = { request: string } & ({ paths: string[] } | { error: CommandError });

// 只有当前页面注册。新入口同步接替旧入口，原生监听完成的先后不改变归属。
let receiver: AbortController | undefined;
const PATH_TIMEOUT_MS = 10_000;

export async function onFileDrop(
  handler: (drop: FileDrop) => void,
  owner = new AbortController(),
  prefill?: () => SaveDestination | undefined,
): Promise<UnlistenFn> {
  const release = () => owner.abort();
  if (owner.signal.aborted) return release;
  receiver?.abort();
  receiver = owner;
  // 窗口监听随 signal 自动移除。已开始的文件读取、暂存和原生监听注册仍会返回。
  let active = true;
  // 路径由原生端异步送回，期间可能又拖了一次：按请求 ID 记住每次松手时的文件夹。
  const pending = new Map<string, { destination?: SaveDestination; timer: number }>();
  const take = (request: string) => {
    const batch = pending.get(request);
    if (batch) {
      pending.delete(request);
      window.clearTimeout(batch.timer);
    }
    return batch;
  };
  owner.signal.addEventListener("abort", () => {
    active = false;
    if (receiver === owner) receiver = undefined;
    for (const request of pending.keys()) take(request);
  });
  const deliver = (paths: string[], destination?: SaveDestination) => {
    if (!active) return;
    if (!paths.length || paths.some((path) => !path.trim())) {
      handler({ kind: "error", error: new Error("File drop returned empty paths") });
    } else handler({ kind: "drop", paths, ...(destination ? { destination } : {}) });
  };
  let depth = 0;
  const stage = async (dropped: File[], target: SaveDestination | undefined) => {
    try {
      const paths: string[] = [];
      for (const file of dropped) {
        if (!active) return;
        const bytes = new Uint8Array(await file.arrayBuffer());
        if (!active) return;
        paths.push(
          await commands.desktop.stageDroppedImage(bytes, {
            headers: { "x-file-name": encodeURIComponent(file.name) },
          }),
        );
      }
      deliver(paths, target);
    } catch (error) {
      if (active) handler({ kind: "error", error });
    }
  };
  const files = (event: DragEvent) => event.dataTransfer?.types.includes("Files") === true;
  const clear = () => {
    if (depth === 0) return;
    depth = 0;
    handler({ kind: "leave" });
  };
  const enter = (event: DragEvent) => {
    if (!files(event)) return;
    event.preventDefault();
    if (depth++ === 0) handler({ kind: "enter", paths: [] });
  };
  const over = (event: DragEvent) => {
    if (files(event)) event.preventDefault();
  };
  const leave = (event: DragEvent) => {
    if (files(event) && depth > 0 && --depth === 0) handler({ kind: "leave" });
  };
  const drop = (event: DragEvent) => {
    clear();
    if (!files(event)) return;
    event.preventDefault();
    const dropped = event.dataTransfer!.files;
    if (dropped.length) {
      const folder =
        event.target instanceof Element
          ? event.target.closest<HTMLElement>("[data-folder-id]:not([data-smart])")
          : null;
      const library = folder?.closest<HTMLElement>("[data-library-id]");
      const destination =
        folder?.dataset.folderId && library?.dataset.libraryId
          ? { libraryId: library.dataset.libraryId, folderId: folder.dataset.folderId }
          : prefill?.();
      const request = crypto.randomUUID();
      // 只有同步拒收才暂存虚拟文件。已经发出的请求超时后不能再提交一遍。
      const timer = window.setTimeout(() => {
        if (take(request)) handler({ kind: "error", error: new Error("File drop path request timed out") });
      }, PATH_TIMEOUT_MS);
      pending.set(request, { destination, timer });
      try {
        (window as unknown as FileBridge).__KINSHOKO_FILE_DROP__(dropped, request);
      } catch {
        if (take(request)) void stage(Array.from(dropped), destination);
      }
    }
  };
  const key = (event: KeyboardEvent) => {
    if (event.key === "Escape") clear();
  };
  const options = { capture: true, signal: owner.signal };
  window.addEventListener("dragenter", enter, options);
  window.addEventListener("dragover", over, options);
  window.addEventListener("dragleave", leave, options);
  window.addEventListener("drop", drop, options);
  window.addEventListener("dragend", clear, options);
  window.addEventListener("keydown", key, options);
  // 窗口监听同步交接，注册原生监听的等待期间也可能切走。
  try {
    const stop = await getCurrentWebview().listen<FileDropReply>("kinshoko-file-drop", ({ payload }) => {
      const batch = take(payload.request);
      if (!batch) return;
      if ("error" in payload) handler({ kind: "error", error: payload.error });
      else deliver(payload.paths, batch.destination);
    });
    if (active) owner.signal.addEventListener("abort", () => stop());
    else stop();
  } catch (error) {
    if (active) handler({ kind: "error", error });
    release();
  }
  return release;
}
