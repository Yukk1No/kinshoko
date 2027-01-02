// 教程卡的每一幕排在一页上，只用来挑毛病和给人看：GuideCard 就是正式程序画的那一个。
import { mockIPC } from "@tauri-apps/api/mocks";
import type { GuideState } from "../../../src/guide/engine";
import type { Scene } from "../../../src/guide/flow";

mockIPC(() => null, { shouldMockEvents: true });
const query = new URLSearchParams(location.search);
const lang = query.get("lang") === "en" ? "en" : "zh-CN";
document.documentElement.dataset.theme = query.get("theme") ?? "light";
document.documentElement.lang = lang;
(window as unknown as Record<string, string>).__KINSHOKO_INTERFACE_LANG__ = lang;
await import("../../../src/styles.css");
const [{ GuideCard }, { GUIDE_STEPS, NO_SIGHT }, { i18n, loadWindowText }, { createRoot }] = await Promise.all([
  import("../../../src/guide/GuideCard"),
  import("../../../src/guide/flow"),
  import("../../../src/i18n/bundles").then(async (m) => ({ ...m, ...(await import("../../../src/i18n/instance")) })),
  import("react-dom/client"),
]);
await loadWindowText("main");
await i18n.changeLanguage(lang);
const scenes: [Scene, GuideState["note"]?][] = [
  [{ id: "add", step: "add", actions: ["samples"] }],
  [{ id: "addMore", step: "add", actions: ["samples"] }, { id: "resumed", kind: "back" }],
  [{ id: "addMenu", step: "add" }],
  [{ id: "addBusy", step: "add" }],
  [{ id: "find", step: "find" }, { id: "added", kind: "done" }],
  [{ id: "find", step: "find" }, { id: "samplesAdded", kind: "done" }],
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
  [{ id: "stayQuit", step: "stay", actions: ["understood"] }],
  [{ id: "awayPage", step: "find", actions: ["back"] }],
  ...GUIDE_STEPS.map((step): [Scene] => [{ id: "practiced", step, actions: ["finish"], end: true }]),
];
const none = () => {};
createRoot(document.getElementById("root")!).render(
  <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 392px)", gap: 20, padding: 20, background: "var(--bg, #ddd)", width: "max-content" }}>
    {scenes.map(([scene, note = null], at) => {
      const now = GUIDE_STEPS.indexOf(scene.step);
      return (
        // transform 让 position: fixed 的教程卡落在自己这一格里。
        <div key={at} style={{ width: 392, height: scene.id === "stayAsk" ? 236 : lang === "en" ? 200 : 168, transform: "translate(0)" }}>
          <GuideCard
            state={{
              scene,
              note,
              practice: scene.id === "practiced" ? scene.step : null,
              sight: { ...NO_SIGHT, captureKey: scene.id === "shotNoKey" ? null : "F1" },
              view: { shouldOpen: true, dismissed: false, steps: GUIDE_STEPS.map((step, i) => ({ step, status: i < now || scene.end ? "Completed" : "Pending" })) },
            }}
            word={at % 2 ? null : lang === "en" ? "witch" : "夜里"}
            spot={{ x: 0, y: 0 }}
            box={{ current: null }}
            onAction={none} onSetting={none} onKey={none} onSkip={none} onClose={none}
          />
        </div>
      );
    })}
  </div>,
);
