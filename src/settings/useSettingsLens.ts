import { useEffect, useState } from "react";
import { isLensChanged } from "../ipc";
import { useBackendMirror, useMirrorErrorReport } from "../ipc/useBackendMirror";
import { useSafeModeSetting } from "../shell/useShellSettings";
import { workspaceStatusKey, workspaceStatusMirror } from "../state/library";

type LensFields = {
  /** 安全模式切换的代次：来回切换即使净结果不变也前进。 */
  safeGeneration: number;
  /** 工作区内容修订；还没读到时为 null。 */
  revision: string | null;
  /** 视角或修订每变一次加一，变化的这次渲染里就已前进（#183）。 */
  generation: number;
};

/** `ready`：安全模式已读到，工作区状态也第一次读到或读取失败，可以按这个视角读设置了。 */
export type SettingsLens =
  | (LensFields & { ready: true; safe: boolean })
  | (LensFields & { ready: false; safe: boolean | null });

type Monitor = { safe: boolean | null; safeGeneration: number; revision: string | null; generation: number };

/**
 * 设置页没有当前资料库，按本设备的安全模式视角读应用级的配置（标签分组、个人近似对应表）。工作区镜像已经收拢读取、
 * 事件退订与防乱序；这里只把“安全模式视角 + 修订”译成设置页要的数字代次。代次在这次渲染里推进：视角来回切换即使
 * 净结果不变也作废旧读取，修订变化不会先画出一帧旧内容（#183）。安全模式与工作区状态的读取失败各报一次，
 * 视角刚切换的失败（LensChanged）不报。
 */
export function useSettingsLens(onError: (error: unknown) => void): SettingsLens {
  const safeMode = useSafeModeSetting();
  const safe = safeMode.value?.on ?? null;
  const safeGeneration = safeMode.value?.generation ?? 0;
  const workspace = useBackendMirror(workspaceStatusMirror, workspaceStatusKey(safe ?? true), safe !== null);
  const revision = workspace.value?.revision ?? null;
  const workspaceSettled = workspace.value !== null || workspace.error !== null;
  const [baselineReady, setBaselineReady] = useState(false);
  const [monitor, setMonitor] = useState<Monitor>({ safe: null, safeGeneration: 0, revision: null, generation: 0 });

  if (safe !== monitor.safe || safeGeneration !== monitor.safeGeneration || revision !== monitor.revision) {
    const lensChangedHere =
      monitor.safe !== null && (safe !== monitor.safe || safeGeneration !== monitor.safeGeneration);
    const contentChanged = revision !== null && revision !== monitor.revision;
    setMonitor({
      safe,
      safeGeneration,
      revision,
      generation: monitor.generation + (lensChangedHere || contentChanged ? 1 : 0),
    });
  }

  useEffect(() => {
    if (workspaceSettled) setBaselineReady(true);
  }, [workspaceSettled]);

  useMirrorErrorReport(safeMode.error, onError);
  useMirrorErrorReport(workspace.error, onError, isLensChanged);

  const fields = { safeGeneration, revision, generation: monitor.generation };
  return safe !== null && baselineReady ? { ...fields, ready: true, safe } : { ...fields, ready: false, safe };
}
