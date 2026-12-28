import { createContext, useContext, useState } from "react";
import { SAFE_MODE_KEY, safeModeMirror } from "../state/settings";
import { useBackendMirror } from "../ipc/useBackendMirror";
import {
  CAPTURE_HISTORY_KEY,
  captureHistoryMirror,
  DESKTOP_MENU_KEY,
  deskGroupViewKey,
  deskGroupViewMirror,
  desktopMenuMirror,
  REFERENCE_GROUPS_KEY,
  referenceGroupsMirror,
} from "../state/desk";

export function useCaptureHistory(enabled = true) {
  return useBackendMirror(captureHistoryMirror, CAPTURE_HISTORY_KEY, enabled);
}

/** 截图读不出来时“重试”：再读一次。 */
export function retryCaptureHistory() {
  captureHistoryMirror.invalidate(CAPTURE_HISTORY_KEY);
}

export function useReferenceGroups(enabled = true) {
  return useBackendMirror(referenceGroupsMirror, REFERENCE_GROUPS_KEY, enabled);
}

/** 独立面板从第 0 代开始。主窗口在安全视角尚未确认时传 null，禁止读图。 */
export const DeskViewGeneration = createContext<number | null>(0);

export function useDeskViewGeneration(lens: boolean | null, toggles: number) {
  const { value, error } = useBackendMirror(safeModeMirror, SAFE_MODE_KEY);
  // 参考组读取不带视角。快速关开后旧确认也会与视角同值，必须等最后一次点击后的新交付。
  const [confirmed, setConfirmed] = useState({ value, toggles });
  if (confirmed.value !== value) setConfirmed({ value, toggles });
  return error === null && confirmed.toggles === toggles && value?.on === lens ? value.generation : null;
}

export function useDeskGroupView(groupId: string | null) {
  const generation = useContext(DeskViewGeneration);
  const key = generation !== null && groupId !== null ? deskGroupViewKey(generation, groupId) : null;
  const snapshot = useBackendMirror(deskGroupViewMirror, key ?? "", key !== null);
  return {
    ...snapshot,
    retry: () => {
      if (key !== null) deskGroupViewMirror.invalidate(key);
    },
  };
}

export function useDesktopMenu(enabled = true) {
  return useBackendMirror(desktopMenuMirror, DESKTOP_MENU_KEY, enabled);
}
