import { useEffect, useEffectEvent, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { errorText } from "../ipc/commandError";
import { useBackendMirror } from "../ipc/useBackendMirror";
import { logFailure } from "../runLog";
import { onboardingMirror, updateGuide } from "../state/onboarding";
import { useToast } from "../ui/Toast";
import type { Plan } from "./flow";
import { type Box, GuidePencil } from "./GuidePencil";
import { onToMain, openStrip, type Point, tellStrip } from "./link";
import { importSamples } from "./samples";
import { createEyes } from "./sight";

/** 设置里点了“接着做”“从头做一遍”或“练这步”；`stamp` 每点一次加一。 */
export type GuideRequest = { plan: Plan; stamp: number };

const LOOK_MS = 160;
const LABELLED = ["import", "palette", "close", "back", "browse", "clear"] as const;
const labelled = (mark: string): mark is (typeof LABELLED)[number] => (LABELLED as readonly string[]).includes(mark);

/**
 * 教程在主窗口里的这一半：请原生端建教程条，把眼前的样子报过去，画它要的红铅笔，导入示例图。
 * 教程开着时才定时看界面；没开时什么也不做。
 */
export function GuideHost({
  ready,
  libraryId,
  request,
}: {
  /** 启动画面退了、图库也打开了。 */
  ready: boolean;
  libraryId: string | null;
  request: GuideRequest | null;
}) {
  const { t } = useTranslation("guide");
  const toast = useToast();
  const guide = useBackendMirror(onboardingMirror, "guide").value;
  const [active, setActive] = useState(false);
  const [point, setPoint] = useState<Point>(null);
  const [ring, setRing] = useState<Box | null>(null);
  const [seed, setSeed] = useState(1);
  const plan = useRef<Plan>({ mode: "resume" });
  const borrowing = useRef(false);
  const offered = useRef(false);
  const sent = useRef("");

  const start = useEffectEvent((next: Plan) => {
    plan.current = next;
    sent.current = "";
    setActive(true);
    openStrip();
    tellStrip({ kind: "begin", plan: next });
  });

  // 第一次用、还有没做的步骤，而且没关掉过：图库一打开就接着教。每次打开主窗口只问一次。
  const offer = ready && libraryId !== null && guide?.shouldOpen === true;
  useEffect(() => {
    if (!offer || offered.current) return;
    offered.current = true;
    start({ mode: "resume" });
  }, [offer]);

  const handled = useRef(request?.stamp);
  useEffect(() => {
    if (!request || handled.current === request.stamp) return;
    handled.current = request.stamp;
    offered.current = true;
    void updateGuide({ kind: "reopen" }).catch((error) => logFailure("reopen guide", error));
    start(request.plan);
  }, [request]);

  const borrow = useEffectEvent(async () => {
    if (!libraryId || borrowing.current) return;
    borrowing.current = true;
    try {
      await importSamples(libraryId, t("samples.folder"));
    } catch (error) {
      toast.error(t("samples.failed", { error: errorText(error) }));
    } finally {
      borrowing.current = false;
    }
  });

  const left = useEffectEvent((unfinished: boolean) => {
    setActive(false);
    setPoint(null);
    if (!unfinished) return;
    toast.show({
      title: t("left.title"),
      description: t("left.hint"),
      action: {
        label: t("left.resume"),
        onClick: () => {
          void updateGuide({ kind: "reopen" }).catch((error) => logFailure("reopen guide", error));
          start(plan.current.mode === "one" ? plan.current : { mode: "resume" });
        },
      },
    });
  });

  useEffect(() => {
    const stop = onToMain((message) => {
      switch (message.kind) {
        case "hello":
          setActive(true);
          sent.current = "";
          tellStrip({ kind: "begin", plan: plan.current });
          break;
        case "point":
          setActive(true);
          setPoint(message.point);
          setSeed((n) => n + 1);
          break;
        case "samples":
          void borrow();
          break;
        case "left":
          left(message.unfinished);
          break;
      }
    });
    // 主窗口刚重新打开，教程条可能还在：请它把现在该圈的再说一遍。
    tellStrip({ kind: "hello" });
    return stop;
  }, []);

  const eyes = useRef<ReturnType<typeof createEyes> | null>(null);
  const mark = point?.mark ?? null;
  const look = useEffectEvent(() => {
    eyes.current ??= createEyes();
    const sight = eyes.current.look(borrowing.current);
    const text = JSON.stringify(sight);
    if (text !== sent.current) {
      sent.current = text;
      tellStrip({ kind: "sight", sight });
    }
    const box = mark && eyes.current.find(mark)?.getBoundingClientRect();
    const next = box && {
      x: Math.round(box.x),
      y: Math.round(box.y),
      w: Math.round(box.width),
      h: Math.round(box.height),
    };
    setRing((was) => (next && was && JSON.stringify(was) === JSON.stringify(next) ? was : next || null));
  });
  useEffect(() => {
    if (!active) return;
    look();
    // 界面没有“我变了”的总通知；隔一小会儿看一眼，目标滚动、挪动时红圈也跟得上。
    const timer = setInterval(() => look(), LOOK_MS);
    const now = () => look();
    window.addEventListener("resize", now);
    window.addEventListener("scroll", now, { capture: true, passive: true });
    return () => {
      clearInterval(timer);
      window.removeEventListener("resize", now);
      window.removeEventListener("scroll", now, { capture: true });
    };
  }, [active]);
  // biome-ignore lint/correctness/useExhaustiveDependencies(seed): 换了一句话就马上按新的目标画
  useEffect(() => {
    if (active) look();
  }, [active, seed]);

  if (!active || !mark || !ring) return null;
  return createPortal(
    <GuidePencil ring={ring} seed={seed} label={labelled(mark) ? t(`mark.${mark}`) : null} />,
    document.body,
  );
}
