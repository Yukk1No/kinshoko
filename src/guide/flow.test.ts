import { describe, expect, it } from "vitest";
import type { GuideActivity } from "../bindings/GuideActivity";
import type { GuideStep } from "../bindings/GuideStep";
import type { GuideView } from "../bindings/GuideView";
import {
  advance,
  type Course,
  GUIDE_STEPS,
  type GuideInput,
  type GuideSight,
  NO_SIGHT,
  NO_ACTIVITY,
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
function course(done: GuideStep[] = [], practice: GuideStep | null = null, activity: Partial<GuideActivity> = {}) {
  let input: GuideInput = { view: view(done), activity: { ...NO_ACTIVITY, ...activity }, sight: wall };
  let at: Course = startCourse(input, practice);
  const completed = new Set(done);
  const skipped = new Set<GuideStep>();
  const see = (next: { activity?: Partial<GuideActivity>; sight?: Partial<GuideSight> }) => {
    input = {
      view: view([...completed], [...skipped]),
      activity: { ...input.activity, ...next.activity },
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
    expect(run.see({ activity: { importing: true }, sight: { confirming: false, page: "wall" } }).id).toBe("addBusy");
    const added = run.see({ activity: { importing: false, added: true, importsFinished: 1 }, sight: { empty: false } });
    expect(added).toMatchObject({ id: "find", ring: "search", note: { id: "added" } });
    expect(run.see({ sight: { typing: true } })).toMatchObject({ id: "findEnter", ring: "search", note: null });
    expect(run.see({ sight: { typing: false, found: { stamp: 1, count: 2 } } })).toMatchObject({
      id: "pinPick",
      note: { id: "found", count: 2 },
    });
    expect(run.see({ sight: { selected: true } })).toMatchObject({ id: "pinKey", key: "pin" });
    expect(run.see({ activity: { pins: 1, pinned: true } }).id).toBe("pinMove");
    expect(run.see({ activity: { moved: true, moves: 1 } })).toMatchObject({ id: "shot", note: { id: "pinned" } });
    expect(run.see({ activity: { shot: true, capture: "pinned", capturesFinished: 1 } })).toMatchObject({
      id: "stayAsk",
    });
    expect(run.set({ asked: true })).toMatchObject({ id: "stayClose", ring: "close" });
    expect(run.see({ activity: { closed: true } }).id).toBe("waiting");
    expect(run.see({ activity: { closed: false, reopened: true } })).toMatchObject({ id: "ended", end: true });
    expect([...run.completed]).toEqual([...GUIDE_STEPS]);
  });

  it("图正在导入时不叫人再导入一次，对话框没收完也一样", () => {
    const run = course();
    for (const sight of [{ empty: true }, { confirming: true, page: "dialog" as const }, { menu: "import" as const }]) {
      const scene = run.see({ activity: { importing: true }, sight });
      expect(scene.id).toBe("addBusy");
      expect(scene.ring).toBeUndefined();
      expect(scene.actions).toBeUndefined();
    }
  });
});

describe("教程：抢先做、换个做法", () => {
  it("没找图就选了一张，直接教钉；钉下去找图就先放一放", () => {
    const run = course(["add"]);
    expect(run.see({ sight: { selected: true } })).toMatchObject({ id: "pinKey", step: "pin" });
    expect(run.see({ activity: { pins: 1, pinned: true } })).toMatchObject({
      id: "pinMove",
      note: { id: "pinnedEarly" },
    });
    expect([...run.skipped]).toEqual(["find"]);
    expect(run.see({ activity: { moved: true, moves: 1 } }).id).toBe("shot");
  });

  it("打开的图库里已经有图，就不叫人导入，从找图教起", () => {
    const run = course();
    expect(run.see({ sight: { page: "loading" } }).id).toBe("waiting");
    expect(run.see({ sight: { page: "wall", pictures: true } })).toMatchObject({ id: "find" });
    expect([...run.skipped]).toEqual(["add"]);
    expect(course([...GUIDE_STEPS], "add").see({})).toMatchObject({ id: "addMore", ring: "import" });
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
    run.see({ activity: { pins: 1, pinned: true } });
    expect(run.see({ activity: { shot: true, capture: "pinned", capturesFinished: 1 } }).id).toBe("stayAsk");
    expect(run.completed.has("pin")).toBe(true);
  });

  it("自己先关过图库又打开：当场问那两项设置，选好就算做过，再接着原来的一步", () => {
    const run = course(["add", "find"]);
    run.see({ activity: { closed: true } });
    expect(run.see({ activity: { closed: false, reopened: true } })).toMatchObject({ id: "stayAsk", step: "stay" });
    expect(run.completed.has("stay")).toBe(false);
    expect(run.set({ asked: true }).id).toBe("pinPick");
    expect(run.completed.has("stay")).toBe(true);
  });

  it("按颜色、按标签找到的一样算；调色盘不单独教", () => {
    const run = course(["add"]);
    expect(run.see({ sight: { found: { stamp: 1, count: 3 } } }).id).toBe("pinPick");
    expect(run.completed.has("find")).toBe(true);
  });
});

describe("教程：走错、离开、不留在右下角", () => {
  it("取消截图、点成复制、关错钉图，说出刚才发生的事，步骤不动", () => {
    const run = course(["add", "find"]);
    run.see({ activity: { pins: 1, pinned: true } });
    expect(run.see({ activity: { pinned: false } })).toMatchObject({ id: "pinPick", note: { id: "pinClosed" } });
    const shot = course(["add", "find", "pin"]);
    expect(shot.see({ activity: { capture: "cancelled", capturesFinished: 1 } })).toMatchObject({
      id: "shot",
      note: { id: "cancelled" },
    });
    expect(shot.see({ activity: { capture: "copied", capturesFinished: 2 } })).toMatchObject({
      id: "shot",
      note: { id: "copied" },
    });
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

  it("别的对话框开着就让开，关了接着说；刚才那句话不因此收走", () => {
    const run = course(["add"]);
    expect(run.see({}).note).toMatchObject({ id: "resumed" });
    expect(run.see({ sight: { page: "dialog" } })).toMatchObject({ id: "aside", note: { id: "resumed" } });
    expect(run.see({ sight: { page: "wall" } })).toMatchObject({ id: "find", note: { id: "resumed" } });
  });

  it("找图、钉图要在图片页；截图和关图库在哪一页都行", () => {
    expect(course(["add"]).see({ sight: { page: "away" } })).toMatchObject({ id: "awayPage", ring: "browse" });
    expect(course(["add", "find", "pin"]).see({ sight: { page: "away" } }).id).toBe("shot");
    expect(course(["add", "find", "pin", "shot"]).see({ sight: { page: "away" } }).id).toBe("stayAsk");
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
    const run = course([...GUIDE_STEPS], "shot", {
      shot: true,
      capture: "pinned",
      capturesFinished: 4,
      reopened: true,
    });
    expect(run.see({}).id).toBe("shot");
    expect(run.see({ activity: { capturesFinished: 5 } })).toMatchObject({ id: "practiced", end: true });
  });

  it("单独练钉图和关窗：以前做过的不算，再做一次才算", () => {
    const before = { pinned: true, pins: 2, moved: true, moves: 2, reopened: true };
    const pin = course([...GUIDE_STEPS], "pin", before);
    expect(pin.see({}).id).toBe("pinPick");
    expect(pin.see({ activity: { pins: 3 } }).id).toBe("pinMove");
    expect(pin.see({ activity: { moves: 3 } }).id).toBe("practiced");
    const stay = course([...GUIDE_STEPS], "stay", before);
    expect(stay.see({}).id).toBe("stayAsk");
    stay.set({ asked: true });
    expect(stay.see({ activity: { closed: true } }).id).toBe("waiting");
    expect(stay.see({ activity: { closed: false } }).id).toBe("practiced");
  });

  it("先截过图再钉图，仍然教他把图摆好", () => {
    const run = course(["add", "find"]);
    run.see({ activity: { shot: true, capture: "pinned", capturesFinished: 1 } });
    expect(run.see({ activity: { pinned: true, pins: 1 } }).id).toBe("pinMove");
  });

  it("用示例图放进来的，放图这一步记成跳过", () => {
    const run = course();
    run.set({ samples: true });
    expect(run.see({ activity: { added: true, importsFinished: 1 } })).toMatchObject({ note: { id: "samplesAdded" } });
    expect([...run.skipped]).toEqual(["add"]);
  });

  it("点了示例图，到图进来之前都不再叫人放图", () => {
    const run = course();
    expect(run.set({ samples: true, placing: true })).toMatchObject({ id: "addBusy" });
    expect(run.see({ activity: { importing: true } }).id).toBe("addBusy");
    expect(run.see({ activity: { importing: false, added: true, importsFinished: 1 } }).id).toBe("find");
    // 后面几步缺图时点的也一样。
    const later = course(["add"]);
    later.see({ sight: { empty: true } });
    expect(later.set({ samples: true, placing: true }).id).toBe("addBusy");
    expect(later.see({ activity: { importing: true } }).id).toBe("addBusy");
    expect(later.see({ activity: { importing: false, importsFinished: 1 }, sight: { empty: false } }).id).toBe("find");
  });

  it("示例图那次导入没成，又能再点；之后自己放的算自己放的", () => {
    const run = course();
    run.set({ samples: true, placing: true });
    run.see({ activity: { importing: true } });
    expect(run.see({ activity: { importing: false } })).toMatchObject({ id: "addMore", actions: ["samples"] });
    run.see({ activity: { added: true, importsFinished: 1 } });
    expect([...run.completed]).toEqual(["add"]);
  });

  it("用示例图、其余四步都做了的人，结尾不说他跳过了", () => {
    const run = course(["find", "pin", "shot", "stay"]);
    run.set({ samples: true, asked: true });
    expect(run.see({ activity: { added: true, importsFinished: 1 } })).toMatchObject({ id: "endedSamples", end: true });
    const skipped = course(["find", "pin", "stay"]);
    skipped.set({ samples: true, asked: true });
    skipped.skipped.add("shot");
    expect(skipped.see({ activity: { added: true, importsFinished: 1 } }).id).toBe("endedPart");
  });

  it("找到的消息比张数先到，张数到了再补上那句", () => {
    const run = course(["add"]);
    run.see({});
    expect(run.see({ activity: { found: true } })).toMatchObject({ id: "pinPick", note: null });
    expect(run.see({ sight: { found: { stamp: 1, count: 3 } } })).toMatchObject({
      id: "pinPick",
      note: { id: "found", count: 3 },
    });
    // 已经去做别的了，就不再补。
    const gone = course(["add"]);
    gone.see({});
    gone.see({ activity: { found: true } });
    gone.see({ sight: { selected: true } });
    expect(gone.see({ sight: { found: { stamp: 1, count: 3 } } }).note).toBeNull();
  });
});
