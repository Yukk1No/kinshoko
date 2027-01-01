// 钉图右键菜单窗口：正式程序的 DesktopMenuWindow，原样引用。
import { createRoot } from "react-dom/client";
import { connectWindow } from "./bridge";

connectWindow("desktop-menu");
await import("../../../../src/entries/desktop.css");
const [{ DesktopMenuWindow }, { TipProvider }, { followInterfaceLanguage }, { loadWindowText }] = await Promise.all([
  import("../../../../src/desktop/DesktopMenuWindow"),
  import("../../../../src/ui/Tip"),
  import("../../../../src/i18n"),
  import("../../../../src/i18n/bundles"),
]);
await loadWindowText("desktop-menu");
followInterfaceLanguage();
createRoot(document.getElementById("root")!).render(
  <TipProvider>
    <DesktopMenuWindow />
  </TipProvider>,
);
