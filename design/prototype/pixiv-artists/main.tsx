// 订阅画师页样本：正式程序的 <App /> 跑在样本后端上，直接打开画师名录。只用来看界面，不进正式程序。
import { createRoot } from "react-dom/client";
import { installBackend } from "./backend";

installBackend();
const params = new URLSearchParams(location.search);
document.documentElement.dataset.view = "main";
document.documentElement.dataset.theme = params.get("theme") ?? "light";
await import("../../../src/styles.css");

const [{ App }, { RuntimeProvider }, { TipProvider }, { followInterfaceLanguage }, { loadWindowText }] =
  await Promise.all([
    import("../../../src/App"),
    import("../../../src/RuntimeSupport"),
    import("../../../src/ui/Tip"),
    import("../../../src/i18n"),
    import("../../../src/i18n/bundles"),
  ]);
await loadWindowText("main");
followInterfaceLanguage();

createRoot(document.getElementById("root")!).render(
  <TipProvider>
    <RuntimeProvider>
      <App />
    </RuntimeProvider>
  </TipProvider>,
);

/** 等到按钮出现再点：先进订阅页，再去画师名录。 */
async function press(label: RegExp) {
  for (;;) {
    const button = [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) =>
      label.test(b.getAttribute("aria-label") ?? ""),
    );
    if (button) return button.click();
    await new Promise((done) => setTimeout(done, 50));
  }
}
await press(/^(订阅|Subscriptions)/);
await press(/^(画师|Artists)$/);
