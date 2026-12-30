import { useCallback, useEffect, useRef, useState } from "react";
import { i18n } from "../i18n";
import { isLensChanged } from "../ipc";
import { errorText } from "../ipc/commandError";
import { useBackendMirror, useMirrorErrorReport } from "../ipc/useBackendMirror";
import { paletteFillKey, paletteFillMirror } from "../state/colors";
import { useToast } from "../ui/Toast";

/** 刚补完时“颜色已整理好”停留这么久，然后自己收起。 */
export const DONE_MS = 2_400;

/** 后台整理颜色到哪了：还剩几张、走了几成；或者刚刚补完。 */
export type ColorProgress = { state: "running"; left: number; share: number } | { state: "done" };

/**
 * 后台整理颜色的进度，和自动标签写在右下角同一处。不知道安全模式时（单独排版的夹具）不读。
 * 补不下去时没有别处可看，弹一次通知；同一个原因到补完之前不重复。
 */
export function useColorProgress(safe: boolean | undefined): ColorProgress | null {
  const toast = useToast();
  const mirror = useBackendMirror(paletteFillMirror, paletteFillKey(safe ?? true), safe !== undefined);
  const fill = mirror.value;
  const report = useCallback(
    (error: unknown) => toast.error(i18n.t("colors:palettes.readFailed", { error: errorText(error) })),
    [toast],
  );
  useMirrorErrorReport(mirror.error, report, isLensChanged);
  // 补完的那一次渲染里就写“已整理好”：晚一步的话，胶囊会先当成没有进度收起，再冒出来。
  const [seen, setSeen] = useState(fill);
  const [done, setDone] = useState(false);
  if (seen !== fill) {
    setSeen(fill);
    if (fill?.state !== "idle")
      setDone(fill?.state === "completed" && fill.filled > 0 && (seen?.state === "running" || done));
  }
  const reported = useRef<string | null>(null);
  useEffect(() => {
    if (!fill) return;
    if (fill.state === "completed") reported.current = null;
    if (fill.state !== "failed") return;
    const reason = errorText(fill.error);
    if (reported.current === reason) return;
    reported.current = reason;
    toast.error(i18n.t("colors:palettes.stopped", { error: reason }));
  }, [fill, toast]);
  useEffect(() => {
    if (!done) return;
    const timer = window.setTimeout(() => setDone(false), DONE_MS);
    return () => window.clearTimeout(timer);
  }, [done]);
  if (fill?.state === "running") {
    const past = fill.filled + fill.failed;
    return { state: "running", left: fill.remaining, share: past / Math.max(1, past + fill.remaining) };
  }
  return done ? { state: "done" } : null;
}
