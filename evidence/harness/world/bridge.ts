// 外层桌面交给各窗口页面的接口。真实产品里这一层是 Tauri 外壳与 Windows。
export type WindowKind = "window" | "capture" | "desktop-menu" | "strip";
export type Attached = { window: Window; emit: (event: string, payload: unknown) => void };
export type HostBridge = {
  theme: () => "light" | "dark";
  invoke: (kind: WindowKind, command: string, args: unknown, from: Window) => Promise<unknown>;
  attach: (kind: WindowKind, page: Attached) => void;
  globalKey: (event: KeyboardEvent) => void;
  windowAction: (action: "toggle_maximize" | "minimize" | "close") => void;
  dragWindow: (dx: number, dy: number, end: boolean) => void;
  pointer: (x: number, y: number) => void;
  raise: () => void;
  dropFiles: (files: File[], request: string) => Promise<void>;
  /** 教程与设置里新增的几行要用的状态。 */
  world: typeof import("./store");
  /** 页面之间的事件：教程条和主窗口靠它说话。 */
  relay: (event: string, payload: unknown) => void;
};
