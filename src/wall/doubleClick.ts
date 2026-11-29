import { doubleClick } from "../ipc";
import { registerDoubleClickLoader } from "./core/doubleClick";

/** 注册系统双击判定设置的 IPC 读取器，确保生产路径下也能从宿主获取系统参数。 */
export function ensureDoubleClickLoader() {
  registerDoubleClickLoader(doubleClick);
}

ensureDoubleClickLoader();

export * from "./core/doubleClick";
