import { useCallback, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { errorText } from "../ipc";
import { useOptionalToast } from "../ui/Toast";

export type SubscriptionWriteFailure =
  | "browse.subscribeFailed"
  | "browse.unsubscribeFailed"
  | "browse.libraryFailed"
  | "browse.moveFailed";

/**
 * 订阅写入共用的并发锁与失败提示：同一批键只写一次，写入中挂在 `pendingKeys` 上；
 * `write` 把失败写成轻提示并回 false，`run` 留给要自己分辨失败的目录事务。
 */
export function usePendingKeyAction() {
  const { t } = useTranslation("subscriptions");
  const toast = useOptionalToast();
  const [pendingKeys, setPendingKeys] = useState<ReadonlySet<string>>(new Set());
  const writing = useRef(new Set<string>());

  const run = useCallback(async <T>(keys: string | readonly string[], action: () => Promise<T>): Promise<T | null> => {
    const list = typeof keys === "string" ? [keys] : keys;
    if (list.some((key) => writing.current.has(key))) return null;
    for (const key of list) writing.current.add(key);
    setPendingKeys(new Set(writing.current));
    try {
      return await action();
    } finally {
      for (const key of list) writing.current.delete(key);
      setPendingKeys(new Set(writing.current));
    }
  }, []);

  const fail = useCallback(
    (error: unknown, key: SubscriptionWriteFailure) => toast?.error(t(key, { error: errorText(error) })),
    [t, toast],
  );

  const write = useCallback(
    async (key: string, action: () => Promise<unknown>, failure: SubscriptionWriteFailure): Promise<boolean> =>
      (await run(key, async () => {
        try {
          await action();
          return true;
        } catch (error) {
          fail(error, failure);
          return false;
        }
      })) === true,
    [fail, run],
  );

  const undoToast = useCallback(
    (title: string, undo?: () => void) =>
      toast?.show({ title, action: undo ? { label: t("browse.undo"), onClick: undo } : undefined }),
    [t, toast],
  );

  const noLibrary = useCallback(
    (openLibraryCreate?: () => void) => {
      toast?.show({
        title: t("browse.noLibrary"),
        tone: "info",
        timeout: 0,
        action: openLibraryCreate ? { label: t("browse.newLibrary"), onClick: openLibraryCreate } : undefined,
      });
    },
    [t, toast],
  );

  return { t, toast, pendingKeys, run, write, fail, noLibrary, undoToast };
}
