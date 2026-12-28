import { createRoot } from "react-dom/client";
import { installBackend, replies } from "../main-window-material/backend";
import { installDesk } from "./desk";

installDesk(replies);
installBackend();
// Record any plugin fallbacks accepted by the material prototype.
const bridge = (window as any).__TAURI_INTERNALS__;
const invoke = bridge.invoke;
const seen = new Set<string>();
bridge.invoke = (command: string, ...args: unknown[]) => {
  const name = command.replace(/^plugin:[^|]+\|/, "");
  if (!(name in replies) && !seen.has(command)) {
    console.info("[bridge]", command);
    seen.add(command);
  }
  return invoke.call(bridge, command, ...args);
};
document.documentElement.dataset.view = "main";
document.documentElement.dataset.variant = "now";
document.documentElement.dataset.theme = new URLSearchParams(location.search).get("theme") ?? "light";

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
