import { commands } from "../bindings/commands";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import type { UnlistenFn } from "@tauri-apps/api/event";
import type { CommandError } from "../bindings/CommandError";
import type { SaveDestination } from "../bindings/SaveDestination";
import { coveredByOverlay } from "../keymap/overlay";

export type FileDrop =
  /** `count` 是拖着的件数；松手前浏览器只给件数，读不到名称和画面，也可能连件数都没有。 */
  | { kind: "enter"; paths: string[]; count?: number }
  /** `direct`：松手时指明了一个普通文件夹，拖的也都是文件。 */
  | { kind: "drop"; paths: string[]; destination?: SaveDestination; direct?: boolean }
  | { kind: "leave" }
  | { kind: "error"; error: unknown };

/** 松手处没有指着文件夹行时放到哪里。`direct`：正在看的就是这个普通文件夹。 */
export type DropPrefill = { destination: SaveDestination; direct: boolean };

type FileBridge = {
  __KINSHOKO_FILE_DROP__: (files: FileList, request: string) => void;
};

/** 原生端对一次拖放的回信，`request` 是发出时的 ID。 */
type FileDropReply = { request: string } & ({ paths: string[] } | { error: CommandError });

// 只有当前页面注册。新入口同步接替旧入口，原生监听完成的先后不改变归属。
let receiver: AbortController | undefined;
const PATH_TIMEOUT_MS = 10_000;

// 首次 dragenter 时导入栏还没挂上拖动提示，给它留住指针所在的行。
let enteredTarget: EventTarget | null = null;

/** 没指着行时才回退到当前视图；指着智能文件夹（有行但没有目标）则拒收。 */
export function fileDropRow(target: EventTarget | null = enteredTarget): {
  row: HTMLElement;
  destination: SaveDestination | null;
} | null {
  const row = target instanceof Element ? target.closest<HTMLElement>("[data-folder-id]") : null;
  if (row?.hasAttribute("data-smart")) return { row, destination: null };
  const libraryId = row?.closest<HTMLElement>("[data-library-id]")?.dataset.libraryId;
  const folderId = row?.dataset.folderId;
  return row && libraryId && folderId ? { row, destination: { libraryId, folderId } } : null;
}

const fileItems = (transfer: DataTransfer | null) =>
  Array.from(transfer?.items ?? []).filter((item) => item.kind === "file");
/** 拖放项只在 drop 事件里能认出文件夹，要当场读。 */
const holdsFolder = (transfer: DataTransfer | null) =>
  fileItems(transfer).some((item) => item.webkitGetAsEntry?.()?.isDirectory);

export async function onFileDrop(
  handler: (drop: FileDrop) => void,
  owner = new AbortController(),
  prefill?: () => DropPrefill | undefined,
  onBlockedReply?: () => void,
): Promise<UnlistenFn> {
  const release = () => owner.abort();
  if (owner.signal.aborted) return release;
  receiver?.abort();
  receiver = owner;
  // 窗口监听随 signal 自动移除。已开始的文件读取、暂存和原生监听注册仍会返回。
  let active = true;
  // 路径由原生端异步送回，期间可能又拖了一次：按请求 ID 记住每次松手时的文件夹。
  const pending = new Map<string, { target?: DropPrefill; timer: number }>();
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
    if (receiver === owner) {
      receiver = undefined;
      enteredTarget = null;
    }
    for (const request of pending.keys()) take(request);
  });
  let depth = 0;
  const clear = () => {
    if (depth === 0) return;
    depth = 0;
    enteredTarget = null;
    handler({ kind: "leave" });
  };
  // 外拖作用于整个页面。浮层可能在悬停或等路径期间打开，轻提示不挡拖放。
  const canReceive = (onBlocked?: () => void) => {
    if (!active) return false;
    if (!coveredByOverlay(document.body)) return true;
    clear();
    onBlocked?.();
    return false;
  };
  const fail = (error: unknown) => {
    if (canReceive()) handler({ kind: "error", error });
  };
  const deliver = (paths: string[], target?: DropPrefill) => {
    if (!canReceive(onBlockedReply)) return;
    if (!paths.length || paths.some((path) => !path.trim())) {
      handler({ kind: "error", error: new Error("File drop returned empty paths") });
      return;
    }
    handler({
      kind: "drop",
      paths,
      ...(target && { destination: target.destination }),
      ...(target?.direct && { direct: true }),
    });
  };
  const stage = async (dropped: File[], target: DropPrefill | undefined) => {
    try {
      const paths: string[] = [];
      for (const file of dropped) {
        if (!canReceive()) return;
        const bytes = new Uint8Array(await file.arrayBuffer());
        if (!canReceive()) return;
        paths.push(
          await commands.desktop.stageDroppedImage(bytes, {
            headers: { "x-file-name": encodeURIComponent(file.name) },
          }),
        );
      }
      deliver(paths, target);
    } catch (error) {
      fail(error);
    }
  };
  const files = (event: DragEvent) => event.dataTransfer?.types.includes("Files") === true;
  const enter = (event: DragEvent) => {
    if (!files(event)) return;
    event.preventDefault();
    if (!canReceive()) return;
    enteredTarget = event.target;
    if (depth++ > 0) return;
    const count = fileItems(event.dataTransfer).length;
    handler({ kind: "enter", paths: [], ...(count > 0 && { count }) });
  };
  const over = (event: DragEvent) => {
    if (!files(event)) return;
    event.preventDefault();
    if (depth) canReceive();
  };
  const leave = (event: DragEvent) => {
    if (!files(event) || !depth) return;
    if (depth === 1) clear();
    else depth--;
  };
  const drop = (event: DragEvent) => {
    clear();
    if (!files(event)) return;
    event.preventDefault();
    if (!canReceive()) return;
    const dropped = event.dataTransfer!.files;
    if (dropped.length) {
      const destination = fileDropRow(event.target)?.destination;
      if (destination === null) return;
      const pointed = destination ? { destination, direct: true } : prefill?.();
      const target = pointed && { ...pointed, direct: pointed.direct && !holdsFolder(event.dataTransfer) };
      const request = crypto.randomUUID();
      // 只有同步拒收才暂存虚拟文件。已经发出的请求超时后不能再提交一遍。
      const timer = window.setTimeout(() => {
        if (take(request)) fail(new Error("File drop path request timed out"));
      }, PATH_TIMEOUT_MS);
      pending.set(request, { target, timer });
      try {
        (window as unknown as FileBridge).__KINSHOKO_FILE_DROP__(dropped, request);
      } catch {
        if (take(request)) void stage(Array.from(dropped), target);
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
      if ("error" in payload) fail(payload.error);
      else deliver(payload.paths, batch.target);
    });
    if (active) owner.signal.addEventListener("abort", () => stop());
    else stop();
  } catch (error) {
    if (active) handler({ kind: "error", error });
    release();
  }
  return release;
}
