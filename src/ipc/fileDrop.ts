import { commands } from "../bindings/commands";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import type { UnlistenFn } from "@tauri-apps/api/event";
import type { SaveDestination } from "../bindings/SaveDestination";

export type FileDrop =
  | { kind: "enter"; paths: string[] }
  | { kind: "drop"; paths: string[]; destination?: SaveDestination }
  | { kind: "leave" }
  | { kind: "error"; error: unknown };

type FileBridge = {
  __KINSHOKO_FILE_DROP__: (files: FileList) => void;
};

type DroppedUrls = {
  imageUrl?: string;
  sourceUrl?: string;
};

function normalizeHttpUrl(raw: string | null | undefined): string | undefined {
  const trimmed = raw?.trim();
  if (!trimmed) return undefined;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === "http:" || parsed.protocol === "https:") return parsed.href;
  } catch {
    return undefined;
  }
  return undefined;
}

function readTransferData(transfer: DataTransfer, mime: string): string {
  return typeof transfer.getData === "function" ? transfer.getData(mime) : "";
}

function parseUriList(raw: string): string | undefined {
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const url = normalizeHttpUrl(trimmed);
    if (url) return url;
  }
  return undefined;
}

function parseHtmlUrls(html: string): { imgSrc?: string; linkHref?: string } {
  if (!html.trim()) return {};
  const doc = new DOMParser().parseFromString(html, "text/html");
  const img = doc.querySelector("img[src]");
  const imgSrc = normalizeHttpUrl(img?.getAttribute("src"));
  const linkHref = normalizeHttpUrl(img?.closest("a[href]")?.getAttribute("href"));
  return { imgSrc, linkHref };
}

function extractDroppedUrls(transfer: DataTransfer): DroppedUrls {
  const { imgSrc, linkHref } = parseHtmlUrls(readTransferData(transfer, "text/html"));
  const uriListUrl = parseUriList(readTransferData(transfer, "text/uri-list"));
  const imageUrl = imgSrc ?? uriListUrl;
  const sourceUrl = linkHref ?? uriListUrl ?? imageUrl;
  return { imageUrl, sourceUrl };
}

function dropDestination(target: EventTarget | null): SaveDestination | undefined {
  const folder = target instanceof Element ? target.closest<HTMLElement>("[data-folder-id]:not([data-smart])") : null;
  const library = folder?.closest<HTMLElement>("[data-library-id]");
  return folder?.dataset.folderId && library?.dataset.libraryId
    ? { libraryId: library.dataset.libraryId, folderId: folder.dataset.folderId }
    : undefined;
}

function isSupportedDrop(event: DragEvent): boolean {
  const types = event.dataTransfer?.types;
  if (!types) return false;
  const list = Array.from(types);
  if (list.some((type) => type.startsWith("application/x-kinshoko-"))) return false;
  return list.includes("Files") || list.includes("text/uri-list") || list.includes("text/html");
}

/** 文件或文件夹拖进主窗口：进入、松开（带路径）、离开。 */
export async function onFileDrop(handler: (drop: FileDrop) => void): Promise<UnlistenFn> {
  let destination: SaveDestination | undefined;
  const stop = await getCurrentWebview().listen<string[]>("kinshoko-file-drop", ({ payload }) => {
    const target = destination;
    destination = undefined;
    handler({ kind: "drop", paths: payload, ...(target ? { destination: target } : {}) });
  });
  let depth = 0;
  let active = true;
  const stage = async (dropped: File[], target: SaveDestination | undefined, sourceUrl: string | undefined) => {
    try {
      const paths: string[] = [];
      for (const file of dropped) {
        const bytes = new Uint8Array(await file.arrayBuffer());
        const headers: Record<string, string> = { "x-file-name": encodeURIComponent(file.name) };
        if (sourceUrl) headers["x-source-url"] = encodeURIComponent(sourceUrl);
        paths.push(await commands.desktop.stageDroppedImage(bytes, { headers }));
      }
      if (active) handler({ kind: "drop", paths, ...(target ? { destination: target } : {}) });
    } catch (error) {
      if (active) handler({ kind: "error", error });
    }
  };
  const stageUrl = async (url: string, sourceUrl: string | undefined, target: SaveDestination | undefined) => {
    try {
      const path = await commands.desktop.stageDroppedUrl({
        url,
        ...(sourceUrl ? { sourceUrl } : {}),
      });
      if (active) handler({ kind: "drop", paths: [path], ...(target ? { destination: target } : {}) });
    } catch (error) {
      if (active) handler({ kind: "error", error });
    }
  };
  const clear = () => {
    if (depth === 0) return;
    depth = 0;
    handler({ kind: "leave" });
  };
  const enter = (event: DragEvent) => {
    if (!isSupportedDrop(event)) return;
    event.preventDefault();
    if (depth++ === 0) handler({ kind: "enter", paths: [] });
  };
  const over = (event: DragEvent) => {
    if (isSupportedDrop(event)) event.preventDefault();
  };
  const leave = (event: DragEvent) => {
    if (isSupportedDrop(event) && depth > 0 && --depth === 0) handler({ kind: "leave" });
  };
  const drop = (event: DragEvent) => {
    clear();
    if (!isSupportedDrop(event)) return;
    event.preventDefault();
    const transfer = event.dataTransfer!;
    const dropped = transfer.files;
    const urls = extractDroppedUrls(transfer);
    if (dropped?.length) {
      destination = dropDestination(event.target);
      try {
        (window as unknown as FileBridge).__KINSHOKO_FILE_DROP__(dropped);
      } catch {
        const target = destination;
        destination = undefined;
        void stage(Array.from(dropped), target, urls.sourceUrl);
      }
      return;
    }
    if (urls.imageUrl) {
      const target = dropDestination(event.target);
      void stageUrl(urls.imageUrl, urls.sourceUrl, target);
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
