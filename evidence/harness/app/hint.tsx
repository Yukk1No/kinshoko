// 桌面小提示：正式程序的 GuideHint 和它自己的样式入口，原样引用。什么时候出来、摆在哪里由替身桌面定。
import { createRoot } from "react-dom/client";
import { connectWindow } from "./bridge";

connectWindow("hint");
await import("../../../src/entries/guide.css");
const [{ GuideHint }, { followInterfaceLanguage }, { loadWindowText }] = await Promise.all([
  import("../../../src/guide/GuideHint"),
  import("../../../src/i18n"),
  import("../../../src/i18n/bundles"),
]);
await loadWindowText("main");
followInterfaceLanguage();
createRoot(document.getElementById("root")!).render(<GuideHint />);
