import { beforeEach, expect, it, vi } from "vitest";
import type { GuideStep } from "../bindings/GuideStep";
import type { GuideView } from "../bindings/GuideView";
import { createGuideEngine } from "./engine";
import { type Course, GUIDE_STEPS, NO_ACTIVITY, NO_SIGHT } from "./flow";

const view = (done: GuideStep[] = []): GuideView => ({
  shouldOpen: true,
  dismissed: false,
  steps: GUIDE_STEPS.map((step) => ({ step, status: done.includes(step) ? "Completed" : "Pending" })),
});
const credit = vi.fn();
const leave = vi.fn();
const remember = vi.fn();
const wall = { ...NO_SIGHT, page: "wall" as const };
beforeEach(() => vi.clearAllMocks());

function begin(done: GuideStep[] = [], practice: GuideStep | null = null) {
  const engine = createGuideEngine({ credit, leave, remember });
  engine.start(practice);
  expect(engine.state()).toBeNull();
  engine.setView(view(done));
  engine.setSight(wall);
  engine.setActivity(NO_ACTIVITY);
  return engine;
}

it("进度和信号都读到了才开口，从没做完的那一步接着", () => {
  expect(begin().state()!.scene.step).toBe("add");
  expect(begin(["add", "find"]).state()!.scene.step).toBe("pin");
});

it("做成一步只写一次进度；后端还没读回来时也已经往下走", () => {
  const engine = begin();
  const added = { ...NO_ACTIVITY, added: true, importsFinished: 1 };
  engine.setActivity(added);
  engine.setActivity({ ...added });
  expect(credit.mock.calls).toEqual([[{ kind: "complete", step: "add" }]]);
  expect(engine.state()!.scene.step).toBe("find");
  expect(engine.state()!.note?.id).toBe("added");
});

it("跳过只记跳过；跳过最后一步不再追问两项设置", () => {
  const engine = begin(["add", "find", "pin", "shot"]);
  engine.skip();
  expect(credit.mock.calls).toEqual([[{ kind: "skip", step: "stay" }]]);
  expect(engine.state()!.scene.id).toBe("endedPart");
});

it("中途收起算没做完，做完以后收起不算", () => {
  begin().close();
  expect(leave).toHaveBeenLastCalledWith(true, false);
  const engine = begin(["add", "find", "pin", "shot"]);
  engine.skip();
  engine.close();
  expect(leave).toHaveBeenLastCalledWith(false, false);
});

it("单独练一步时收起或跳过，都不碰整套的进度", () => {
  const engine = begin(["add", "find", "pin", "shot", "stay"], "shot");
  expect(engine.state()!.practice).toBe("shot");
  engine.skip();
  expect(leave).toHaveBeenLastCalledWith(false, true);
  expect(credit).not.toHaveBeenCalled();
});

it("图库关掉又打开：新的页面拿着记忆接着走，不从头问", () => {
  const before = begin(["add", "find", "pin", "shot"]);
  before.act("asked");
  before.setActivity({ ...NO_ACTIVITY, closed: true });
  const kept = JSON.parse(JSON.stringify(remember.mock.lastCall![0])) as Course;

  const after = createGuideEngine({ credit, leave, remember });
  after.resume(kept);
  after.start(null);
  after.setView(view(["add", "find", "pin", "shot"]));
  after.setSight(wall);
  after.setActivity({ ...NO_ACTIVITY, reopened: true });
  expect(credit.mock.calls).toEqual([[{ kind: "complete", step: "stay" }]]);
  expect(after.state()!.scene.id).toBe("ended");
});

it("收起以后不再露面，记忆也清掉", () => {
  const engine = begin();
  engine.close();
  expect(engine.state()).toBeNull();
  expect(remember).toHaveBeenLastCalledWith(null);
});

it("点了示例图马上换成正在导入；没放成就能再点", () => {
  const engine = begin();
  engine.samples(true);
  expect(engine.state()!.scene.id).toBe("addBusy");
  engine.samples(false);
  expect(engine.state()!.scene.actions).toEqual(["samples"]);
});
