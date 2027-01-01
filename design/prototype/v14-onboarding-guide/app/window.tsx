// 主窗口：正式程序的 <App />，原样引用 src/。与正式入口 src/main.tsx 的步骤相同，只是不套 StrictMode
// （开发模式下它会把图片墙缩略图的 ref 清理多跑一遍，图就不加载了）。
import { createRoot } from "react-dom/client";
import { connectWindow } from "./bridge";

const host = connectWindow("window");

// 窗口标题区拖动：正式程序由 Tauri 注入脚本处理 data-tauri-drag-region，这里照它的规则转给外层。
const CONTROL = "button,a,input,textarea,select,[role=button],[role=menuitem],[role=slider],[contenteditable]";
function inDragRegion(target: EventTarget | null) {
  if (!(target instanceof Element) || target.closest(CONTROL)) return false;
  if (target.hasAttribute("data-tauri-drag-region")) return true;
  return target.closest("[data-tauri-drag-region='deep']") !== null;
}
window.addEventListener("mousedown", (event) => {
  if (event.button !== 0 || !inDragRegion(event.target)) return;
  event.preventDefault();
  if (event.detail === 2) return host.windowAction("toggle_maximize");
  const from = { x: event.screenX, y: event.screenY };
  const move = (next: MouseEvent) => host.dragWindow(next.screenX - from.x, next.screenY - from.y, false);
  const up = (next: MouseEvent) => {
    window.removeEventListener("mousemove", move);
    window.removeEventListener("mouseup", up);
    host.dragWindow(next.screenX - from.x, next.screenY - from.y, true);
  };
  window.addEventListener("mousemove", move);
  window.addEventListener("mouseup", up);
});
window.addEventListener("pointermove", (event) => host.pointer(event.clientX, event.clientY), { capture: true });
window.addEventListener("pointerdown", () => host.raise(), { capture: true });
window.addEventListener("contextmenu", (event) => event.preventDefault());
// 真的文件拖进来：正式程序由原生端回路径；这里交给外层登记成“磁盘上的文件”再回。
window.__KINSHOKO_FILE_DROP__ = (files, request) => void host.dropFiles([...files], request);

await import("../../../../src/styles.css");
await import("./planned.css");
// 正式入口还会装上 src/ui/dialogOrigin.ts，弹窗从按钮处放大出来。放大途中按钮的位置一直在变，瞄准的是“开始导入”，
// 按到的是别处；这里不装，弹窗一出来就停在原位。见 REAL-APP.md。
const [{ App }, { RuntimeProvider }, { TipProvider }, { followInterfaceLanguage }, { loadWindowText }, { Extras }] =
  await Promise.all([
    import("../../../../src/App"),
    import("../../../../src/RuntimeSupport"),
    import("../../../../src/ui/Tip"),
    import("../../../../src/i18n"),
    import("../../../../src/i18n/bundles"),
    import("./Extras"),
  ]);
await loadWindowText("main");
followInterfaceLanguage();
createRoot(document.getElementById("root")!).render(
  <TipProvider>
    <RuntimeProvider>
      <App />
    </RuntimeProvider>
    <Extras host={host} />
  </TipProvider>,
);
