import { useState } from "react";
import type { UnregisteredRestore } from "../bindings/UnregisteredRestore";
import { i18n } from "../i18n/instance";
import { retryRestoreRegistration } from "../ipc";
import { describeCommandError, errorText } from "../ipc/commandError";
import { useToast, type ToastApi } from "../ui/Toast";

type Libraries = UnregisteredRestore["libraries"];

/** 恢复好、还没加入图库列表的（ADR 0021）为什么没加入；几个图库原因相同时只写一次。 */
export const waitingReason = (libraries: Libraries) =>
  [...new Set(libraries.map((l) => describeCommandError(l.reason)))].join(i18n.t("backup:settings.problemSeparator"));

const names = (libraries: Libraries) => libraries.map((l) => l.name).join(i18n.t("backup:separator"));

/** 提示里标题只说结果；下面一行是哪几个图库，再一行是原因，各占一行，不挤在标题里折行。 */
export const waitingLines = (libraries: Libraries, reason: string) => (
  <>
    <span className="k-toast-line">{names(libraries)}</span>
    <span className="k-toast-line is-warn">{reason}</span>
  </>
);

/** 把恢复好的图库加入列表，不重新恢复；加入的用轻提示说一声。返回仍没加入的，全部加入时为 `null`。 */
async function add(restore: UnregisteredRestore, toast: ToastApi): Promise<UnregisteredRestore | null> {
  const left = await retryRestoreRegistration(restore.restoreId);
  const added = restore.libraries.filter((l) => !left?.libraries.some((other) => other.id === l.id));
  if (added.length > 0)
    toast.show({ title: i18n.t("backup:waiting.added"), description: names(added), tone: "success" });
  return left;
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
    const left = await add(restore, toast);
    if (left) failed(left.libraries, waitingReason(left.libraries));
  } catch (error) {
    failed(restore.libraries, errorText(error));
  }
}

/** 恢复结果页里就地加入：原因写在结果里，再次失败时换成“仍未加入”，看得出刚才点上了。 */
export function useAddToList(
  restore: UnregisteredRestore | null,
  onChange: (left: UnregisteredRestore | null) => void,
) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [again, setAgain] = useState<string | null>(null);
  const run = async () => {
    if (restore === null) return;
    setBusy(true);
    try {
      const left = await add(restore, toast);
      setAgain(left && waitingReason(left.libraries));
      onChange(left);
    } catch (error) {
      setAgain(errorText(error));
    } finally {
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
