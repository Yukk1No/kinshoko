import { useRef, useState } from "react";
import type { UnregisteredRestore } from "../bindings/UnregisteredRestore";
import { i18n } from "../i18n/instance";
import { retryRestoreRegistration } from "../ipc";
import { describeCommandError, errorText } from "../ipc/commandError";
import { NoticeLine } from "../ui/NoticeCard";
import { useToast, type ToastApi } from "../ui/Toast";

type Libraries = UnregisteredRestore["libraries"];

/** 恢复好、还没加入图库列表的（ADR 0021）为什么没加入；几个图库原因相同时只写一次。 */
export const waitingReason = (libraries: Libraries) =>
  [...new Set(libraries.map((l) => describeCommandError(l.reason)))].join(i18n.t("backup:settings.problemSeparator"));

const names = (libraries: Libraries) => libraries.map((l) => l.name).join(i18n.t("backup:separator"));

/** 提示里标题只说结果；下面一行是哪几个图库，再一行是原因，各占一行，不挤在标题里折行。 */
export const waitingLines = (libraries: Libraries, reason: string) => (
  <>
    <NoticeLine>{names(libraries)}</NoticeLine>
    <NoticeLine tone="warn">{reason}</NoticeLine>
  </>
);

/** 后端核对过这一批里的每个身份，才可以按差集报告成功。 */
async function add(restore: UnregisteredRestore, toast: ToastApi) {
  const left = await retryRestoreRegistration(
    restore.restoreId,
    restore.libraries.map((l) => l.id),
  );
  const added = restore.libraries.filter((l) => !left?.libraries.some((other) => other.id === l.id));
  if (added.length > 0)
    toast.show({ title: i18n.t("backup:waiting.added"), description: names(added), tone: "success" });
  return { left, added };
}

/** 每次恢复上一条“仍未加入”的提示：再试时先收起，成功后不留着旧的失败。 */
const lastFailure = new Map<string, string>();

/** 同 `add`，仍没加入时用出错提示写明原因：给没有地方就地写结果的入口（侧栏的一行、轻提示上的按钮）。 */
export async function addToList(restore: UnregisteredRestore, toast: ToastApi) {
  const shown = lastFailure.get(restore.restoreId);
  if (shown !== undefined) toast.close(shown);
  lastFailure.delete(restore.restoreId);
  const failed = (libraries: Libraries, reason: string) =>
    lastFailure.set(
      restore.restoreId,
      toast.error(i18n.t("backup:waiting.stillNot"), { description: waitingLines(libraries, reason) }),
    );
  try {
    const { left, added } = await add(restore, toast);
    if (left) failed(left.libraries, waitingReason(left.libraries));
    return added[0];
  } catch (error) {
    failed(restore.libraries, errorText(error));
    return undefined;
  }
}

/** 恢复结果页里就地加入：原因写在结果里，再次失败时换成“仍未加入”，看得出刚才点上了。 */
export function useAddToList(
  restore: UnregisteredRestore | null,
  onChange: (left: UnregisteredRestore | null) => void,
) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const submitting = useRef(false);
  const [failure, setFailure] = useState<{ id: string; reason: string } | null>(null);
  const again = failure && failure.id === restore?.restoreId ? failure.reason : null;
  const run = async () => {
    if (!restore || submitting.current) return;
    submitting.current = true;
    setBusy(true);
    try {
      const { left } = await add(restore, toast);
      setFailure(left && { id: left.restoreId, reason: waitingReason(left.libraries) });
      onChange(left);
    } catch (error) {
      setFailure({ id: restore.restoreId, reason: errorText(error) });
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  };
  const reason =
    restore === null
      ? null
      : again === null
        ? waitingReason(restore.libraries)
        : i18n.t("backup:waiting.again", { reason: again });
  return { busy, again: again !== null, reason, run };
}
