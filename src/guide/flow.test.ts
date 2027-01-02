import { expect, it } from "vitest";
import type { GuideItem } from "../bindings/GuideItem";
import type { GuideStep } from "../bindings/GuideStep";
import {
  advance,
  answer,
  beginSession,
  goOn,
  type GuideSignals,
  NO_SIGHT,
  NO_SIGNALS,
  type Plan,
  sceneOf,
  type Session,
  type Sight,
  skip,
  STEPS,
} from "./flow";

const steps = (done: GuideStep[] = []): GuideItem[] =>
  STEPS.map((step) => ({ step, status: done.includes(step) ? "Completed" : "Pending" }));

/** 一次教程：改信号或主窗口的样子，再看说的是哪一句。 */
function guide(plan: Plan = { mode: "resume" }, done: GuideStep[] = [], from: Partial<GuideSignals> = {}) {
  let signals: GuideSignals = { ...NO_SIGNALS, mainOpen: true, ...from };
  let sight: Sight = { ...NO_SIGHT, pictures: false, empty: true };
  let session: Session = beginSession(plan, steps(done), signals);
  const look = () => {
    session = advance(session, signals, sight);
    return sceneOf(session, signals, sight);
  };
  return {
    look,
    session: () => session,
    happen(next: Partial<GuideSignals>) {
      signals = { ...signals, ...next };
      return look();
    },
    see(next: Partial<Sight>) {
      sight = { ...sight, ...next };
      return look();
    },
    act(change: (s: Session, sight: Sight) => Session) {
      session = change(session, sight);
      return look();
    },
  };
}
const LIBRARY = { pictures: true, empty: false };
const answers = (closeToTray: boolean) => (s: Session) => answer(s, { autostart: false, closeToTray });

it("从头做到尾：每一步说的话和圈的地方", () => {
  const g = guide();
  expect(g.look()).toMatchObject({ id: "add", mark: "import", buttons: ["samples"] });
  expect(g.see({ menu: true })).toMatchObject({ id: "addMenu", mark: "importFiles" });
  expect(g.see({ menu: false, confirm: true })).toMatchObject({ id: "addConfirm", mark: "importStart" });
  expect(g.happen({ importing: true })).toMatchObject({ id: "addBusy", mark: null });
  g.see({ confirm: false, ...LIBRARY });
  expect(g.happen({ importing: false, imports: 1, imported: 20 })).toMatchObject({ id: "find", mark: "palette" });
  expect(g.session().note).toEqual({ id: "imported", count: 20 });
  const color = { name: "天蓝", hex: "#88bbee" };
  expect(g.see({ palette: "open", color })).toMatchObject({ id: "findColor", mark: "color", color });
  expect(g.see({ finding: true, found: null })).toMatchObject({ id: "findWait", mark: null });
  expect(g.see({ found: 4 })).toMatchObject({ id: "pick", mark: "card" });
  expect(g.session().note).toEqual({ id: "found", count: 4 });
  expect(g.see({ picked: true })).toMatchObject({ id: "pin", mark: null });
  expect(g.happen({ pins: 1, pinOpen: true })).toMatchObject({ id: "move", buttons: ["next"] });
  expect(g.happen({ moves: 1 })).toMatchObject({ id: "shot", buttons: ["capture"] });
  expect(g.happen({ shots: 1, lastShot: "pinned" })).toMatchObject({ id: "ask", step: "stay" });
  expect(g.act(answers(true))).toMatchObject({ id: "close", mark: "close" });
  expect(g.happen({ mainOpen: false, closes: 1 })).toMatchObject({ id: "reopen", mark: null });
  expect(g.happen({ mainOpen: true, reopens: 1 })).toMatchObject({ id: "end", step: null, buttons: ["finish"] });
  expect(g.session().done).toEqual(STEPS);
});

it("正在导入时不再叫人导入，也不圈导入按钮", () => {
  const g = guide();
  for (const sight of [
    {},
    { menu: true },
    { menu: false, confirm: true },
    { confirm: false, away: "section" as const },
  ]) {
    g.see(sight);
    const scene = g.happen({ importing: true });
    expect(scene.id).toBe("addBusy");
    expect(scene.mark).toBeNull();
    expect(scene.buttons).not.toContain("samples");
  }
});

it("图多时不用等导完：看得见图了就能先往下走", () => {
  const g = guide();
  g.happen({ importing: true });
  expect(g.see(LIBRARY)).toMatchObject({ id: "addLater", buttons: ["next"] });
  expect(g.act(goOn)).toMatchObject({ id: "find" });
  expect(g.session().done).toEqual(["add"]);
  expect(g.session().note).toEqual({ id: "stillImporting" });
  // 后来导完了，不再回头说一次。
  expect(g.happen({ importing: false, imports: 1, imported: 300 }).id).toBe("find");
});

it("示例图还在准备时就算在导入，不会再让人点一次", () => {
  const g = guide();
  expect(g.see({ starting: true })).toMatchObject({ id: "addBusy", mark: null, buttons: [] });
});

it("隐去了张数时不编一个数", () => {
  const g = guide();
  g.happen({ imports: 1, imported: null });
  expect(g.session().note).toEqual({ id: "importedSome" });
});

it("图库里本来就有图：导入这步算做过", () => {
  const g = guide();
  expect(g.see(LIBRARY).id).toBe("find");
  expect(g.session().note).toEqual({ id: "already" });
});

it("单练导入时，图库里有图不算做过", () => {
  const g = guide({ mode: "one", step: "add" });
  expect(g.see(LIBRARY)).toMatchObject({ id: "addMore", buttons: [] });
  expect(g.happen({ imports: 1, imported: 2 }).id).toBe("endOne");
});

it("抢先钉了图也算数，之后不再教一遍", () => {
  const g = guide();
  g.see(LIBRARY);
  expect(g.happen({ pins: 1, pinOpen: true }).id).toBe("find");
  expect(g.session().note).toEqual({ id: "pinnedEarly" });
  expect(g.see({ finding: true, found: 3 }).id).toBe("shot");
});

it("用搜索框找到的和用颜色找到的一样算", () => {
  const g = guide();
  g.see(LIBRARY);
  expect(g.see({ typing: true }).id).toBe("findEnter");
  expect(g.see({ typing: false, finding: true, found: 1 }).id).toBe("pick");
});

it("开始时就带着查找条件，要重新找一次才算", () => {
  const g = guide({ mode: "one", step: "find" });
  expect(g.see({ ...LIBRARY, finding: true, found: 5 }).id).toBe("find");
  g.see({ finding: false, found: null });
  expect(g.see({ finding: true, found: 2 }).id).toBe("endOne");
});

it("一张也没找到：圈清除条件，不算做过", () => {
  const g = guide();
  g.see(LIBRARY);
  expect(g.see({ finding: true, found: 0 })).toMatchObject({ id: "findNone", mark: "clear" });
  expect(g.see({ finding: false, found: null })).toMatchObject({ id: "find" });
});

it("颜色还没整理完时不叫人点调色盘", () => {
  const g = guide();
  expect(g.see({ ...LIBRARY, palette: "held" })).toMatchObject({ id: "findHeld", mark: null });
});

it("钉图不想拖，可以直接下一步；关掉钉图也往下走", () => {
  for (const next of ["button", "closed"]) {
    const g = guide({ mode: "resume" }, ["add", "find"]);
    g.see(LIBRARY);
    g.happen({ pins: 1, pinOpen: true });
    expect((next === "button" ? g.act(goOn) : g.happen({ pinOpen: false })).id).toBe("shot");
  }
});

it("在大图里也能钉；别的步骤停在大图里才提醒回来", () => {
  const pinning = guide({ mode: "resume" }, ["add", "find"]);
  expect(pinning.see({ ...LIBRARY, away: "viewer" })).toMatchObject({ id: "pin" });
  const finding = guide();
  expect(finding.see({ ...LIBRARY, away: "viewer" })).toMatchObject({ id: "awayViewer", mark: "back" });
});

it("取消截图不算做过；复制算", () => {
  const g = guide({ mode: "resume" }, ["add", "find", "pin"]);
  g.see(LIBRARY);
  expect(g.happen({ cancels: 1, lastShot: "cancelled" }).id).toBe("shotAgain");
  expect(g.happen({ copies: 1, lastShot: "copied" }).id).toBe("ask");
  expect(g.session().note).toEqual({ id: "copied" });
});

it("做到一半就关过窗：两项设置照样先问，问完直接收尾", () => {
  const g = guide({ mode: "resume" }, ["add", "find", "pin"]);
  g.happen({ mainOpen: false, closes: 1 });
  expect(g.look().id).toBe("shot");
  g.happen({ mainOpen: true, reopens: 1 });
  expect(g.happen({ shots: 1, lastShot: "pinned" }).id).toBe("ask");
  expect(g.act(answers(true)).id).toBe("end");
});

it("不留在右下角时，不叫人关窗", () => {
  const g = guide({ mode: "resume" }, ["add", "find", "pin", "shot"]);
  expect(g.look().id).toBe("ask");
  const scene = g.act(answers(false));
  expect(scene).toMatchObject({ id: "endQuits", mark: null });
  expect(g.session().done).toEqual(STEPS);
});

it("主窗口关着时先叫回来", () => {
  const g = guide({ mode: "resume" }, [], { mainOpen: false });
  expect(g.look()).toMatchObject({ id: "call", mark: null });
});

it("中途回来接着没做完的那一步", () => {
  const g = guide({ mode: "resume" }, ["add", "find"]);
  expect(g.see(LIBRARY).id).toBe("pick");
  expect(g.session()).toMatchObject({ note: { id: "back" }, done: ["add", "find"] });
});

it("空图库里跳过导入，找图和钉图一起跳过", () => {
  const g = guide();
  expect(g.act(skip).id).toBe("shot");
  expect(g.session().passed).toEqual(["add", "find", "pin"]);
  g.act(skip);
  expect(g.act(skip)).toMatchObject({ id: "endPassed", step: null });
  expect(g.session().done).toEqual([]);
});

it("做完以后还能从头再来", () => {
  const g = guide({ mode: "all" }, [...STEPS]);
  expect(g.session()).toMatchObject({ todo: STEPS, done: [], note: null });
});
