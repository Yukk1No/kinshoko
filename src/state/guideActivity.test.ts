import { emit } from "@tauri-apps/api/event";
import { expect, it, vi } from "vitest";
import { fakeBackend } from "../test/backend";
import { guideActivityMirror, guideSteps } from "./onboarding";

const activity = {
  importing: true,
  added: false,
  importsFinished: 0,
  workspace: { search: "clear" as const, selected: false },
  picked: true,
  found: false,
  pinned: true,
  pins: 1,
  moved: true,
  moves: 1,
  capturesFinished: 0,
  capture: null,
  shot: false,
  closed: true,
  reopened: false,
};
it("replays early progress then refreshes on guide actions while main is gone", async () => {
  const backend = fakeBackend.typed({ read_guide_activity: activity });
  const snapshot = () => guideActivityMirror.snapshot("guide").value;
  const stop = guideActivityMirror.subscribe("guide", () => {});
  try {
    await vi.waitFor(() => expect(snapshot()).toEqual(activity));
    const next = { ...activity, importing: false, importsFinished: 1, added: true };
    backend.on("read_guide_activity", next);
    await emit("state-changed", { topics: ["guide-activity"] });
    await vi.waitFor(() => expect(snapshot()).toEqual(next));
  } finally {
    stop();
  }
});

it("keeps an import busy while crediting other actions in any order without changing saved progress", () => {
  const saved = [
    { step: "add", status: "Pending" },
    { step: "find", status: "Skipped" },
    { step: "pin", status: "Pending" },
    { step: "shot", status: "Completed" },
    { step: "stay", status: "Pending" },
  ] as const;
  const states = (facts: typeof activity) => guideSteps(saved, facts).map((item) => item.status);
  expect(states(activity)).toEqual(["Importing", "Skipped", "Completed", "Completed", "Pending"]);
  expect(states({ ...activity, importing: false, found: true, reopened: true })).toEqual([
    "Pending",
    "Completed",
    "Completed",
    "Completed",
    "Completed",
  ]);
  expect(states({ ...activity, added: true })[0]).toBe("Completed");
  expect(saved[0].status).toBe("Pending");
});
