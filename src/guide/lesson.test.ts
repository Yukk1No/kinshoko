import { expect, it, vi } from "vitest";
import rust from "../../src-tauri/src/shell/close_lesson.rs?raw";
import type { Scene } from "./flow";
import { createCloseLesson } from "./lesson";
import source from "./lesson.ts?raw";

const scene = (id: Scene["id"]): Scene => ({ id, step: "stay" });

it("只在教关图库的两幕报告，离开或收起时撤回；窗口正在关时不撤", () => {
  const tell = vi.fn();
  const lesson = createCloseLesson(tell);
  lesson(scene("shot"));
  lesson(scene("stayAsk"));
  lesson(scene("stayAsk"));
  lesson(scene("aside"));
  lesson(scene("stayClose"));
  lesson(scene("waiting"));
  lesson(null);
  expect(tell.mock.calls.map(([message]) => message)).toEqual([
    { kind: "gone", early: false },
    { kind: "cue", cue: { scene: "stayAsk" } },
    { kind: "cue", cue: { scene: "stayClose" } },
    { kind: "gone", early: false },
  ]);
});

it("两幕的名字和后端认的一样", () => {
  for (const id of ["stayAsk", "stayClose"]) {
    expect(rust).toContain(`"${id}"`);
    expect(source).toContain(`"${id}"`);
  }
});
