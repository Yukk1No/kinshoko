// 教程条的小窗口：正式程序的 GuideStrip，原样引用。窗口本身（不抢焦点、贴着主窗口）由 feat/v14-guide-window 做，这里是一个 iframe。
import { createRoot } from "react-dom/client";
import { connectWindow } from "./bridge";

connectWindow("strip");
await import("../../../src/styles.css");
const [{ GuideStrip }, { TipProvider }, { followInterfaceLanguage }, { loadWindowText }] = await Promise.all([
  import("../../../src/guide/GuideStrip"),
  import("../../../src/ui/Tip"),
  import("../../../src/i18n"),
  import("../../../src/i18n/bundles"),
]);
await loadWindowText("main");
followInterfaceLanguage();
createRoot(document.getElementById("root")!).render(
  <TipProvider>
    <GuideStrip />
  </TipProvider>,
);
