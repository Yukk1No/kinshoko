// 截图框选窗口：正式程序的 CaptureOverlay，原样引用。
import { createRoot } from "react-dom/client";
import { connectWindow } from "./bridge";

connectWindow("capture");
await import("../../../../src/entries/desktop.css");
const [{ CaptureOverlay }, { TipProvider }, { followInterfaceLanguage }, { loadWindowText }] = await Promise.all([
  import("../../../../src/desktop/CaptureOverlay"),
  import("../../../../src/ui/Tip"),
  import("../../../../src/i18n"),
  import("../../../../src/i18n/bundles"),
]);
await loadWindowText("capture");
followInterfaceLanguage();
createRoot(document.getElementById("root")!).render(
  <TipProvider>
    <CaptureOverlay />
  </TipProvider>,
);
