import { useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import type { PaletteFillStatus } from "../bindings/PaletteFillStatus";
import { isLensChanged } from "../ipc";
import { startPaletteFill } from "../ipc/colors";
import { useBackendMirror, useMirrorErrorReport } from "../ipc/useBackendMirror";
import { paletteCoverageKey, paletteCoverageMirror, paletteFillKey, paletteFillMirror } from "../state/colors";
import { type ColorSource, EVERYWHERE } from "./useColorCounts";

/** 少于这么多张时，不管占几成都算零星几张：一两分钟内就补完，不拦。 */
const FEW = 60;
/** 到了这么多张，不管占几成都算大批量。 */
const MANY = 400;
/** 介于两者之间时看占几成。 */
const SHARE = 0.2;
/** 进度这么久没有往前走就不再拦：读不动的原图（断开的网络盘）不能把入口一直关着。 */
export const STALL_MS = 60_000;

/** 还没算完颜色的图多到按颜色找出来的结果会残缺。 */
export const isBulk = (left: number, total: number) => left >= FEW && (left >= MANY || left >= total * SHARE);

/** 正在补、却停在同一个进度上太久。 */
function useStalled(progress: string | null) {
  const [stuck, setStuck] = useState<string | null>(null);
  useEffect(() => {
    if (progress === null) return setStuck(null);
    const timer = window.setTimeout(() => setStuck(progress), STALL_MS);
    return () => window.clearTimeout(timer);
  }, [progress]);
  return progress !== null && stuck === progress;
}

/**
 * 图片页开着时在后台把颜色补齐：先补正在看的位置，再补整个图库。进度由右下角的通知写（TaggingFeedbackProvider）。
 *
 * `held` 不是 null 时，这个位置有一大批图还没算完，按颜色找先不能打开。它只在后台确实在补时成立：补完、停下、
 * 出错、没启动成或一直没有进展都放行（这时 `bulk` 仍为真）；读不出颜色的图后端算作处理过，不计在剩余里。
 * `caughtUp`：这个位置眼下没有在补的了，结果可以换成新的一批。
 */
export function usePaletteFill({
  here,
  safe,
  enabled,
  active,
  onError,
}: {
  here: ColorSource["here"];
  safe: boolean;
  /** 图片页在前面。 */
  enabled: boolean;
  /** 正在按颜色找，或开着选色区：出错停下以后，只有这时才再试。 */
  active: boolean;
  onError: (error: unknown) => void;
}) {
  const fillKey = paletteFillKey(safe);
  const fill: PaletteFillStatus | null = useBackendMirror(paletteFillMirror, fillKey, enabled).value;
  const state = fill?.state ?? "idle";
  const running = state === "running";
  const place = paletteCoverageKey(here, safe);
  // 补完、停下时重数一次；补的途中不跟着每一批重数，用后端报的剩余。
  const refetch = useMemo(() => [state], [state]);
  const counted = useBackendMirror(paletteCoverageMirror, place, enabled, refetch);
  const coverage = counted.value;
  // 数不出来就不会开始补：说明原因。补到哪了读不出来时由右下角的进度报（useColorProgress）。
  useMirrorErrorReport(counted.error, onError, isLensChanged);

  const [asking, setAsking] = useState(false);
  /** 后端正在补的是哪里、开始时墙上有几张没算完：回话到了才换，`fill` 里的剩余说的就是这里。 */
  const [filling, setFilling] = useState({ place: "", pending: 0 });
  /** 各个位置补完以后仍算不出颜色的几张：走开再回来也不再为它们重启，不计入未就绪。 */
  const [spared, setSpared] = useState<Record<string, { batch: string; count: number }>>({});
  const begun = useRef({ place: "", stamp: "", total: 0 });
  /** 上一次没启动成。 */
  const refused = useRef(false);
  const known = spared[place]?.count ?? 0;
  const missing = coverage ? Math.max(0, coverage.pending - known) : 0;
  const total = coverage ? coverage.ready + coverage.pending : 0;

  // 眼前的都算好了才看整个图库：往别处导入的图也要补，不用等画师走过去。
  const everyplace = paletteCoverageKey(EVERYWHERE, safe);
  const swept = useBackendMirror(
    paletteCoverageMirror,
    everyplace,
    enabled && coverage !== null && missing === 0,
    refetch,
  );
  const everywhere = swept.value;
  // 正看着整个图库时是同一份，上面已经报过。
  useMirrorErrorReport(place === everyplace ? null : swept.error, onError, isLensChanged);

  // 出错停下以后，画师又来按颜色找时再试一次：忘掉上一次从哪里开始的。
  const retry = useEffectEvent(() => {
    if (state !== "failed" && !refused.current) return;
    refused.current = false;
    begun.current = { ...begun.current, stamp: "" };
  });
  useEffect(() => {
    if (active) retry();
  }, [active]);

  useEffect(() => {
    if (!coverage || !fill || asking) return;
    const spare = (at: string, batch: string, count: number) => setSpared({ ...spared, [at]: { batch, count } });
    const last = begun.current;
    const done = last.place === place ? coverage : last.place === everyplace ? everywhere : null;
    if (
      done &&
      state === "completed" &&
      fill.failed > 0 &&
      done.version >= fill.version &&
      spared[last.place]?.batch !== last.stamp
    ) {
      // 途中导入的不在这一批里：多出来的几张不算，接着补。
      const added = Math.max(0, done.ready + done.pending - last.total);
      return spare(last.place, last.stamp, Math.max(0, done.pending - added));
    }
    // 放过的图删掉或移走了几张：名额跟着减，之后导入的才不会占着它们的名额不补。
    for (const [at, now] of [
      [place, coverage],
      [everyplace, everywhere],
    ] as const)
      if (now && spared[at] && spared[at].count > now.pending) return spare(at, spared[at].batch, now.pending);
    if (state === "failed" && !active) return;
    // 后台正在补别处时，零星几张等它补完；一大批才让它先补眼前的。
    if (running && (last.place === place || !isBulk(missing, total))) return;

    const sweeping = missing === 0;
    const at = sweeping ? everyplace : place;
    const cover = sweeping ? everywhere : coverage;
    if (!cover) return;
    const known = spared[at]?.count ?? 0;
    // 张数还是补完之前数的，等重数。
    if (sweeping && (state === "cancelled" || cover.pending <= known || cover.version < fill.version)) return;

    const stamp = JSON.stringify([at, cover.ready, cover.pending, known, state === "cancelled"]);
    if (last.stamp === stamp) return;
    begun.current = { place: at, stamp, total: cover.ready + cover.pending };
    setAsking(true);
    startPaletteFill(sweeping ? EVERYWHERE : here, safe)
      .then(
        (status) => {
          refused.current = false;
          setFilling({ place: at, pending: cover.pending });
          paletteFillMirror.accept(fillKey, status);
          // 回话可能比完成的通知晚到：再读一次，不停在旧的“正在补”上。
          paletteFillMirror.invalidate(fillKey);
        },
        (error) => {
          refused.current = true;
          if (!isLensChanged(error)) onError(error);
        },
      )
      .finally(() => setAsking(false));
  }, [
    coverage,
    everywhere,
    everyplace,
    fill,
    asking,
    place,
    state,
    spared,
    active,
    running,
    missing,
    total,
    safe,
    here,
    fillKey,
    onError,
  ]);

  // 别处剩的几张不能当成这里剩的：刚走到一个新位置、后端还在补上一处时，按这里数出来的算。
  const mine = running && filling.place === place ? fill : null;
  // 后端同一份内容只补一次，剩余按内容数；同样的图在两个图库里各有一份时，墙上还没算完的张数更多。
  // 拦不拦看墙上的张数，写出来的用后端的剩余，和右下角同一个数。
  const left = mine
    ? Math.min(
        missing,
        Math.ceil((filling.pending * mine.remaining) / Math.max(1, mine.filled + mine.failed + mine.remaining)),
      )
    : missing;
  const working = running || asking;
  const stalled = useStalled(working ? `${place}/${fill?.filled}/${fill?.failed}/${fill?.remaining}/${asking}` : null);
  const bulk = isBulk(left, total);
  const held = working && !stalled && bulk ? Math.min(left, mine?.remaining ?? left) : null;
  // 眼前的补完以后后台还会接着补别处，不用等它。
  const caughtUp = coverage !== null && (missing === 0 || !running);
  return { fill, coverage, running, caughtUp, bulk, held };
}
