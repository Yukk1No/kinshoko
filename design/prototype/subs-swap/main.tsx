// 切页动效原型：正式程序的 <App /> 跑在假后端上，用来看图片页与订阅页之间的过渡。一次性代码，不进正式程序。
import { createRoot } from "react-dom/client";
import { installBackend } from "./backend";
import { applyPose } from "./pose";
import { Bar } from "./Bar";
import { installThumbs } from "./thumbs";

installBackend();
installThumbs();
applyPose();
document.documentElement.dataset.view = "main";
await import("../../../src/styles.css");
await import("./swap.css");

const [{ App }, { RuntimeProvider }, { TipProvider }, { followInterfaceLanguage }, { loadWindowText }] = await Promise.all([
  import("../../../src/App"), import("../../../src/RuntimeSupport"), import("../../../src/ui/Tip"), import("../../../src/i18n"), import("../../../src/i18n/bundles"),
]);
await loadWindowText("main");
followInterfaceLanguage();

createRoot(document.getElementById("root")!).render(
  <TipProvider>
    <RuntimeProvider><App /></RuntimeProvider>
    <Bar />
  </TipProvider>,
);
