import { describe, expect, it } from "vitest";
import type { GuideStep } from "../bindings/GuideStep";
import type { GuideView } from "../bindings/GuideView";
import {
  advance,
  type Course,
  GUIDE_STEPS,
  type GuideInput,
  type GuideSight,
  type GuideSignals,
  NO_SIGHT,
  NO_SIGNALS,
  sceneOf,
  settleNote,
  startCourse,
} from "./flow";

const view = (done: GuideStep[] = [], skipped: GuideStep[] = []): GuideView => ({
  shouldOpen: true,
  dismissed: false,
  steps: GUIDE_STEPS.map((step) => ({
    step,
    status: done.includes(step) ? "Completed" : skipped.includes(step) ? "Skipped" : "Pending",
  })),
});
const wall: GuideSight = { ...NO_SIGHT, page: "wall" };

/** 一程教程：每次给出变了的信号与界面，进度照后端的规则记下来。 */
function course(done: GuideStep[] = [], practice: GuideStep | null = null, signals: Partial<GuideSignals> = {}) {
  let input: GuideInput = { view: view(done), signals: { ...NO_SIGNALS, ...signals }, sight: wall };
  let at: Course = startCourse(input, practice);
  const completed = new Set(done);
  const skipped = new Set<GuideStep>();
  const see = (next: { signals?: Partial<GuideSignals>; sight?: Partial<GuideSight> }) => {
    input = {
      view: view([...completed], [...skipped]),
      signals: { ...input.signals, ...next.signals },
      sight: { ...input.sight, ...next.sight },
    };
    const moved = advance(at, input);
    at = moved.course;
    for (const credit of moved.credits) (credit.kind === "complete" ? completed : skipped).add(credit.step);
    input = { ...input, view: view([...completed], [...skipped]) };
    const scene = sceneOf(at, input);
    at = settleNote(at, scene);
    return { ...scene, note: at.note };
  };
  return {
    see,
    set: (edit: Partial<Course>) => {
      at = { ...at, ...edit };
      return see({});
    },
    completed,
    skipped,
  };
}

describe("教程：五步主线", () => {
  it("从空图库走到重新打开，每一步各说一句", () => {
    const run = course();
    expect(run.see({ sight: { empty: true } })).toMatchObject({ id: "add", ring: "importEmpty" });
    expect(run.see({ sight: { confirming: true, page: "dialog" } })).toMatchObject({ id: "addStart" });
    expect(run.see({ signals: { importing: true }, sight: { confirming: false, page: "wall" } }).id).toBe("addBusy");
    const added = run.see({ signals: { importing: false, imports: 1, imported: 3 }, sight: { empty: false } });
    expect(added).toMatchObject({ id: "find", ring: "palette", note: { id: "added", count: 3 } });
    expect(run.see({ sight: { palette: true, swatch: { name: "草绿", hex: "#0a0" } } })).toMatchObject({
      id: "findColor",
      ring: "swatch",
      note: null,
    });
    expect(run.see({ sight: { found: { stamp: 1, count: 2 } } })).toMatchObject({
      id: "pinPick",
      note: { id: "found", count: 2 },
    });
    expect(run.see({ sight: { selected: true } })).toMatchObject({ id: "pinKey", key: "pin" });
    expect(run.see({ signals: { pins: 1, pinOpen: true } }).id).toBe("pinMove");
    expect(run.see({ signals: { moves: 1 } })).toMatchObject({ id: "shot", note: { id: "pinned" } });
    expect(run.see({ signals: { capturing: true } }).id).toBe("shotSelecting");
    expect(run.see({ signals: { capturing: false, shots: 1 } })).toMatchObject({ id: "stayAsk" });
    expect(run.set({ asked: true })).toMatchObject({ id: "stayClose", ring: "close", tag: "closeKeepsPins" });
    expect(run.see({ signals: { window: "closed", closes: 1 } })).not.toHaveProperty("ring");
    expect(run.see({ signals: { window: "open", reopens: 1 } })).toMatchObject({ id: "ended", end: true });
    expect([...run.completed]).toEqual([...GUIDE_STEPS]);
  });

  it("图正在导入时不叫人再导入一次，窗口关着、对话框没收完也一样", () => {
    const run = course();
    for (const sight of [{ empty: true }, { confirming: true, page: "dialog" as const }, { menu: "import" as const }]) {
      const scene = run.see({ signals: { importing: true }, sight });
      expect(scene.id).toBe("addBusy");
      expect(scene.ring).toBeUndefined();
      expect(scene.actions).toBeUndefined();
    }
    expect(run.see({ signals: { window: "closed" } }).id).toBe("addBusy");
  });
});

describe("教程：抢先做、换个做法", () => {
  it("没找图就选了一张，直接教钉；钉下去找图就先放一放", () => {
    const run = course(["add"]);
    expect(run.see({ sight: { selected: true } })).toMatchObject({ id: "pinKey", step: "pin" });
    expect(run.see({ signals: { pins: 1, pinOpen: true } })).toMatchObject({
      id: "pinMove",
      note: { id: "pinnedEarly" },
    });
    expect([...run.skipped]).toEqual(["find"]);
    expect(run.see({ signals: { moves: 1 } }).id).toBe("shot");
  });

  it("打字找到、右键钉住、点开大图再钉都算数", () => {
    const run = course(["add"]);
    expect(run.see({ sight: { typing: true } }).id).toBe("findEnter");
    expect(run.see({ sight: { typing: false, found: { stamp: 1, count: 1 } } }).id).toBe("pinPick");
    expect(run.see({ sight: { menu: "picture" } })).toMatchObject({ id: "pinMenu", ring: "pinWhole" });
    expect(run.see({ sight: { menu: null, page: "viewer" } }).id).toBe("pinKey");
  });

  it("钉好没挪就去截图，两步一起算", () => {
    const run = course(["add", "find"]);
    run.see({ signals: { pins: 1, pinOpen: true } });
    expect(run.see({ signals: { shots: 1 } }).id).toBe("stayAsk");
    expect(run.completed.has("pin")).toBe(true);
  });

  it("自己先关过窗又打开：最后仍然问那两项设置", () => {
    const run = course(["add", "find", "pin"]);
    run.see({ signals: { closes: 1, reopens: 1 } });
    expect(run.completed.has("stay")).toBe(true);
    expect(run.see({ signals: { shots: 1 } }).id).toBe("endAsk");
    expect(run.set({ asked: true })).toMatchObject({ id: "ended" });
  });
});

describe("教程：走错、离开、不留在右下角", () => {
  it("取消截图、点成复制、关错钉图，说出刚才发生的事，步骤不动", () => {
    const run = course(["add", "find"]);
    run.see({ signals: { pins: 1, pinOpen: true } });
    expect(run.see({ signals: { pinOpen: false } })).toMatchObject({ id: "pinPick", note: { id: "pinClosed" } });
    const shot = course(["add", "find", "pin"]);
    expect(shot.see({ signals: { cancels: 1 } })).toMatchObject({ id: "shot", note: { id: "cancelled" } });
    expect(shot.see({ signals: { copies: 1 } })).toMatchObject({ id: "shot", note: { id: "copied" } });
  });

  it("关窗就退出的人，不叫他点 ×", () => {
    const run = course(["add", "find", "pin", "shot"]);
    expect(run.see({}).id).toBe("stayAsk");
    run.see({ sight: { closeToTray: false } });
    const scene = run.set({ asked: true });
    expect(scene).toMatchObject({ id: "stayQuit", actions: ["understood"] });
    expect(scene.ring).toBeUndefined();
    expect(run.set({ understood: true }).id).toBe("ended");
  });

  it("窗口关着或收着时，先说怎么打开", () => {
    const run = course(["add"]);
    expect(run.see({ signals: { window: "closed" } }).id).toBe("windowClosed");
    expect(run.see({ signals: { window: "minimized" } }).id).toBe("windowMinimized");
  });

  it("图库空着时，找图和钉图只说要先有图", () => {
    const run = course();
    run.skipped.add("add");
    expect(run.see({ sight: { empty: true } })).toMatchObject({ id: "noPictures", actions: ["samples"] });
  });

  it("查找没有结果不算做成", () => {
    const run = course(["add"]);
    expect(run.see({ sight: { found: { stamp: 1, count: 0 } } })).toMatchObject({ id: "findNone", ring: "clear" });
    expect(run.completed.has("find")).toBe(false);
  });
});

describe("教程：回来接着做、单独练一步", () => {
  it("做过一部分再回来，先说接着上次的", () => {
    expect(course(["add", "find"]).see({})).toMatchObject({ id: "pinPick", note: { id: "resumed", kind: "back" } });
    expect(course().see({}).note).toBeNull();
  });

  it("单独练只认从现在起做的，做成就停", () => {
    const run = course([...GUIDE_STEPS], "shot", { shots: 4, closes: 2, reopens: 2 });
    expect(run.see({}).id).toBe("shot");
    expect(run.see({ signals: { shots: 5 } })).toMatchObject({ id: "practiced", end: true });
  });

  it("用示例图放进来的，放图这一步记成跳过", () => {
    const run = course();
    run.set({ samples: true });
    expect(run.see({ signals: { imports: 1, imported: 12 } })).toMatchObject({ note: { id: "samplesAdded" } });
    expect([...run.skipped]).toEqual(["add"]);
  });
});
