// 教程的状态：把进度、信号和主窗口此刻的样子合起来，算出现在这一幕，并把做成的事写进后端。
import type { GuideActivity } from "../bindings/GuideActivity";
import type { GuideStep } from "../bindings/GuideStep";
import type { GuideView } from "../bindings/GuideView";
import {
  advance,
  type Course,
  type Credit,
  currentStep,
  type GuideAction,
  type GuideSight,
  NO_SIGHT,
  type Note,
  type Scene,
  sceneOf,
  settleNote,
  startCourse,
} from "./flow";

export type GuideState = {
  scene: Scene;
  note: Note | null;
  view: GuideView;
  practice: GuideStep | null;
  sight: GuideSight;
};

type Ports = {
  credit: (credit: Credit) => void;
  /** 收起教程。`early`：没做完就收的。 */
  leave: (early: boolean, practice: boolean) => void;
  /** 每走一格交出这一程的记忆；收起时为 null。 */
  remember: (course: Course | null) => void;
};

export function createGuideEngine({ credit, leave, remember }: Ports) {
  let view: GuideView | null = null;
  let activity: GuideActivity | null = null;
  let sight = NO_SIGHT;
  let course: Course | null = null;
  let state: GuideState | null = null;
  /** 已经写出去、后端还没读回来的进度：先算作做完，免得那句“做成了”被旧的一幕收走。 */
  let written: Credit[] = [];
  /** 该开始了，只等进度和信号读回来。 */
  let wanted: { practice: GuideStep | null } | null = null;
  const listeners = new Set<() => void>();

  const merged = (base: GuideView): GuideView => ({
    ...base,
    steps: base.steps.map((item) => {
      const mine = written.find((one) => one.step === item.step);
      return mine && item.status === "Pending"
        ? { ...item, status: mine.kind === "complete" ? "Completed" : "Skipped" }
        : item;
    }),
  });
  const write = (credits: readonly Credit[]) => {
    for (const one of credits) {
      written = [...written.filter((other) => other.step !== one.step), one];
      credit(one);
    }
  };

  const tell = () => {
    for (const listener of [...listeners]) listener();
  };
  const stop = (early: boolean) => {
    const practice = course?.practice != null;
    course = null;
    state = null;
    wanted = null;
    remember(null);
    tell();
    leave(early, practice);
  };

  function run() {
    if (!view || !activity) return;
    if (wanted) {
      written = [];
      course = startCourse({ view, activity, sight }, wanted.practice);
      wanted = null;
    }
    if (!course) return;
    const step = advance(course, { view: merged(view), activity, sight });
    write(step.credits);
    const input = { view: merged(view), activity, sight };
    const scene = sceneOf(step.course, input);
    course = settleNote(step.course, scene);
    // 页面正在换（刚重开、遮罩还在）时，接着显示上一句，不闪一条空的。
    const shown = scene.id === "waiting" && state ? state.scene : scene;
    state = { scene: shown, note: course.note, view: input.view, practice: course.practice, sight };
    remember(course);
    tell();
  }

  const change = (patch: Partial<Course>) => {
    if (!course) return;
    course = { ...course, ...patch };
    run();
  };

  return {
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    state: () => state,
    setView(next: GuideView) {
      view = next;
      run();
    },
    setActivity(next: GuideActivity) {
      activity = next;
      run();
    },
    setSight(next: GuideSight) {
      sight = next;
      run();
    },
    /** 图库关掉又打开了：接着走关掉之前的那一程。 */
    resume(before: Course) {
      if (course) return;
      // 钉图还在原处，就当放好了；接着教下一件。
      course = { ...before, closed: true, placed: true, placing: false };
      run();
    },
    /** 开始一程；单独练一步时带上它。走着整套时不重来。 */
    start(practice: GuideStep | null) {
      if (course && practice === null && course.practice === null) return;
      wanted = { practice };
      run();
    },
    say: (note: Note) => change({ note, noteScene: null }),
    /** 示例图正在放；没放成就撤回，别把后来自己导入的也算成示例。 */
    samples: (on: boolean) => change({ samples: on, placing: on }),
    act(action: Extract<GuideAction, "placed" | "asked" | "understood" | "finish">) {
      if (action === "finish") stop(false);
      else change({ [action]: true });
    },
    skip() {
      if (!course || !view || !activity) return;
      if (course.practice) return stop(false);
      const step = currentStep(course, { view: merged(view), activity, sight });
      if (step) write([{ kind: "skip", step }]);
      change({ note: null, noteScene: null });
    },
    close: () => stop(!state?.scene.end),
  };
}
export type GuideEngine = ReturnType<typeof createGuideEngine>;
