// 教程条的全部画面排在一页上，只用来挑毛病和给人看：GuideStripView 就是正式程序画的那一个。
import { mockIPC } from "@tauri-apps/api/mocks";
import type { GuideState } from "../../../src/guide/engine";
import type { Scene } from "../../../src/guide/flow";

mockIPC(() => null, { shouldMockEvents: true });
const query = new URLSearchParams(location.search);
const lang = query.get("lang") === "en" ? "en" : "zh-CN";
const tall = query.has("low") ? 62 : 108;
document.documentElement.dataset.theme = query.get("theme") ?? "light";
document.documentElement.lang = lang;
(window as unknown as Record<string, string>).__KINSHOKO_INTERFACE_LANG__ = lang;
// 矮的教程条按窗口高度换排法，所以每条放进自己的小页面里。
const only = query.get("only");
await import("../../../src/styles.css");
const [{ GuideStripView }, { GUIDE_STEPS, NO_SIGHT, sceneOf }, { i18n, loadWindowText }, { createRoot }] = await Promise.all([
  import("../../../src/guide/GuideStrip"),
  import("../../../src/guide/flow"),
  import("../../../src/i18n/bundles").then(async (m) => ({ ...m, ...(await import("../../../src/i18n/instance")) })),
  import("react-dom/client"),
]);
void sceneOf;
await loadWindowText("main");
await i18n.changeLanguage(lang);
const pink = { name: lang === "en" ? "Pink" : "樱粉", hex: "#f29db5" };
const scenes: [Scene, GuideState["note"]?][] = [
  [{ id: "add", step: "add", actions: ["samples"] }],
  [{ id: "addMore", step: "add", actions: ["samples"] }, { id: "resumed", kind: "back" }],
  [{ id: "addMenu", step: "add" }],
  [{ id: "addStart", step: "add" }],
  [{ id: "addBusy", step: "add" }],
  [{ id: "find", step: "find" }, { id: "added", kind: "done" }],
  [{ id: "find", step: "find" }, { id: "samplesAdded", kind: "done" }],
  [{ id: "findColor", step: "find", swatch: pink }],
  [{ id: "findEnter", step: "find" }],
  [{ id: "findNone", step: "find" }],
  [{ id: "noPictures", step: "find", actions: ["samples"] }],
  [{ id: "pinPick", step: "pin" }, { id: "found", kind: "done", count: 3 }],
  [{ id: "pinPick", step: "pin" }, { id: "pinClosed", kind: "oops" }],
  [{ id: "pinKey", step: "pin", key: "pin" }],
  [{ id: "pinKey", step: "pin", key: "pin" }, { id: "wrongKey", kind: "oops", key: "O" }],
  [{ id: "pinKey", step: "pin", key: "pin" }, { id: "ime", kind: "oops" }],
  [{ id: "pinMenu", step: "pin" }],
  [{ id: "pinMove", step: "pin", actions: ["placed"] }, { id: "pinnedEarly", kind: "done" }],
  [{ id: "shot", step: "shot", key: "capture" }, { id: "pinned", kind: "done" }],
  [{ id: "shot", step: "shot", key: "capture" }, { id: "cancelled", kind: "oops" }],
  [{ id: "shot", step: "shot", key: "capture" }, { id: "copied", kind: "oops" }],
  [{ id: "shotNoKey", step: "shot", key: "capture" }],
  [{ id: "stayAsk", step: "stay", actions: ["asked"] }, { id: "shot", kind: "done" }],
  [{ id: "stayClose", step: "stay" }],
  [{ id: "stayOpen", step: "stay" }],
  [{ id: "stayQuit", step: "stay", actions: ["understood"] }],
  [{ id: "windowClosed", step: "find" }],
  [{ id: "windowMinimized", step: "find" }],
  [{ id: "awayViewer", step: "find", actions: ["back"] }],
  [{ id: "awayDialog", step: "find", actions: ["back"] }],
  [{ id: "awayPage", step: "find", actions: ["back"] }],
  [{ id: "practiced", step: "find", actions: ["finish"], end: true }],
  [{ id: "ended", step: "stay", actions: ["finish"], end: true }, { id: "reopened", kind: "done" }],
  [{ id: "endedPart", step: "stay", actions: ["finish"], end: true }],
];
const none = () => {};
if (only) document.documentElement.style.overflow = document.body.style.overflow = "hidden";
createRoot(document.getElementById("root")!).render(
  <div style={{ display: "grid", gridTemplateColumns: "640px 640px", gap: 12, padding: only ? 0 : 12, background: "#55545c", width: "max-content" }}>
    {scenes.map(([scene, note = null], at) => {
      if (only && Number(only) !== at) return null;
      if (!only && tall === 62)
        return <iframe key={at} title={scene.id} style={{ width: 640, height: 62, border: 0, colorScheme: "auto" }} src={`${location.pathname}${location.search}&only=${at}`} />;
      const now = GUIDE_STEPS.indexOf(scene.step);
      return (
        // transform 让 position: fixed 的教程条落在自己这一格里。
        <div key={at} style={{ width: 640, height: tall, transform: "translate(0)" }}>
          <GuideStripView
            state={{
              scene,
              note,
              practice: scene.id === "practiced" ? scene.step : null,
              sight: { ...NO_SIGHT, captureKey: scene.id === "shotNoKey" ? null : "F1" },
              view: { shouldOpen: true, dismissed: false, steps: GUIDE_STEPS.map((step, i) => ({ step, status: i < now || scene.end ? "Completed" : "Pending" })) },
            }}
            onAction={none} onSetting={none} onKey={none} onSkip={none} onClose={none}
          />
        </div>
      );
    })}
  </div>,
);
