// #737 订阅页可点击原型入口：安装 mockIPC 后端，挂载完整 App 壳与左下角原型控制器（不套 StrictMode）。
import { createRoot } from "react-dom/client";
import { installBackend } from "./backend";
import { ProtoBar } from "./ProtoBar";

installBackend();

document.documentElement.dataset.view = "main";
document.documentElement.dataset.theme = "light";

await import("../../../src/styles.css");
await import("./proto.css");

const [{ App }, { RuntimeProvider }, { TipProvider }, { followInterfaceLanguage }] = await Promise.all([
  import("../../../src/App"),
  import("../../../src/RuntimeSupport"),
  import("../../../src/ui/Tip"),
  import("../../../src/i18n"),
]);

followInterfaceLanguage();

createRoot(document.getElementById("root")!).render(
  <TipProvider>
    <RuntimeProvider>
      <App />
    </RuntimeProvider>
    <ProtoBar />
  </TipProvider>,
);

// 默认打开订阅页，除非明确传了 ?section=browse 用于对照库内查看
if (new URLSearchParams(window.location.search).get("section") !== "browse") {
  let done = false;
  const openSubscriptionsTab = () => {
    if (done) return true;
    const btn = document.querySelector<HTMLButtonElement>('.rail [data-section="subscriptions"]');
    if (!btn) return false;
    done = true;
    if (btn.getAttribute("aria-current") !== "page") btn.click();
    return true;
  };
  if (!openSubscriptionsTab()) {
    const observer = new MutationObserver(() => {
      if (openSubscriptionsTab()) observer.disconnect();
    });
    observer.observe(document.body, { childList: true, subtree: true });
    window.setTimeout(() => observer.disconnect(), 4000);
  }
}
