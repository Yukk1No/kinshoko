import { act, fireEvent } from "@testing-library/react";
import { emit } from "@tauri-apps/api/event";
import { vi } from "vitest";

/** 把磁盘文件拖放到 `target` 上，路径还没回来。返回的函数模拟原生端按这次的请求 ID 回信。 */
export function dropFiles(target: Element | Window = window) {
  const bridge = vi.fn<(files: FileList, request: string) => void>();
  vi.stubGlobal("__KINSHOKO_FILE_DROP__", bridge);
  fireEvent.drop(target, { dataTransfer: { types: ["Files"], files: [new File(["image"], "image.png")] } });
  const request = bridge.mock.calls[0]?.[1];
  if (!request) throw new Error("the drop never reached the bridge");
  return (paths: string[]) => act(() => emit("kinshoko-file-drop", { request, paths }));
}
