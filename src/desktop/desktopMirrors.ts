import { useBackendMirror } from "../ipc/useBackendMirror";
import {
  CAPTURE_HISTORY_KEY,
  captureHistoryMirror,
  DESKTOP_MENU_KEY,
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

export function useDeskGroupView(groupId: string, enabled = true) {
  return useBackendMirror(deskGroupViewMirror, groupId, enabled);
}

/** 成员视图读不出来时“重试”：再读一次。 */
export function retryDeskGroupView(groupId: string) {
  deskGroupViewMirror.invalidate(groupId);
}

export function useDesktopMenu(enabled = true) {
  return useBackendMirror(desktopMenuMirror, DESKTOP_MENU_KEY, enabled);
}
