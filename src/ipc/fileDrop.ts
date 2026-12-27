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

/** 文件或文件夹拖进主窗口：进入、松开（带路径）、离开。 */
export async function onFileDrop(handler: (drop: FileDrop) => void): Promise<UnlistenFn> {
  // 路径由原生端异步送回，期间可能又拖了一次：按请求 ID 记住每次松手时的文件夹。
  const pending = new Map<string, SaveDestination | undefined>();
  const stop = await getCurrentWebview().listen<FileDropReply>("kinshoko-file-drop", ({ payload }) => {
    if (!pending.has(payload.request)) return;
    const target = pending.get(payload.request);
    pending.delete(payload.request);
    if ("error" in payload) handler({ kind: "error", error: payload.error });
    else handler({ kind: "drop", paths: payload.paths, ...(target ? { destination: target } : {}) });
  });
  let depth = 0;
  let active = true;
  const stage = async (dropped: File[], target: SaveDestination | undefined) => {
    try {
      const paths: string[] = [];
      for (const file of dropped) {
        const bytes = new Uint8Array(await file.arrayBuffer());
        paths.push(
          await commands.desktop.stageDroppedImage(bytes, {
            headers: { "x-file-name": encodeURIComponent(file.name) },
          }),
        );
      }
      if (active) handler({ kind: "drop", paths, ...(target ? { destination: target } : {}) });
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
          : undefined;
      const request = crypto.randomUUID();
      pending.set(request, destination);
      try {
        (window as unknown as FileBridge).__KINSHOKO_FILE_DROP__(dropped, request);
      } catch {
        pending.delete(request);
        void stage(Array.from(dropped), destination);
      }
    }
  };
  const key = (event: KeyboardEvent) => {
    if (event.key === "Escape") clear();
  };
  window.addEventListener("dragenter", enter, true);
  window.addEventListener("dragover", over, true);
  window.addEventListener("dragleave", leave, true);
  window.addEventListener("drop", drop, true);
  window.addEventListener("dragend", clear, true);
  window.addEventListener("keydown", key, true);
  return () => {
    active = false;
    window.removeEventListener("dragenter", enter, true);
    window.removeEventListener("dragover", over, true);
    window.removeEventListener("dragleave", leave, true);
    window.removeEventListener("drop", drop, true);
    window.removeEventListener("dragend", clear, true);
    window.removeEventListener("keydown", key, true);
    stop();
  };
}
