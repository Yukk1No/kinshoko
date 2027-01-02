import { beforeEach, expect, it, vi } from "vitest";
import type { GuideStep } from "../bindings/GuideStep";
import type { GuideView } from "../bindings/GuideView";
import { createGuideEngine } from "./engine";
import { GUIDE_STEPS, NO_ACTIVITY, NO_SIGHT } from "./flow";

const view = (done: GuideStep[] = []): GuideView => ({
  shouldOpen: true,
  dismissed: false,
  steps: GUIDE_STEPS.map((step) => ({ step, status: done.includes(step) ? "Completed" : "Pending" })),
});
const credit = vi.fn();
const leave = vi.fn();
const wall = { ...NO_SIGHT, page: "wall" as const };
beforeEach(() => vi.clearAllMocks());

function begin(done: GuideStep[] = [], practice: GuideStep | null = null) {
  const engine = createGuideEngine({ credit, leave });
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

it("图库窗口关掉后，它最后报的样子作废，两项设置留着", () => {
  const engine = begin(["add", "find", "pin", "shot"]);
  engine.setSight({ ...wall, selected: true, closeToTray: false, autostart: true, captureKey: "F2" });
  engine.setActivity({ ...NO_ACTIVITY, closed: true });
  expect(engine.state()!.sight).toMatchObject({
    page: NO_SIGHT.page,
    selected: false,
    closeToTray: false,
    autostart: true,
    captureKey: "F2",
  });
});

it("点了示例图马上换成正在导入；没放成就能再点", () => {
  const engine = begin();
  engine.samples(true);
  expect(engine.state()!.scene.id).toBe("addBusy");
  engine.samples(false);
  expect(engine.state()!.scene.actions).toEqual(["samples"]);
});
