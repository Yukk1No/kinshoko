import { useEffect, useRef, useState, type RefObject } from "react";
import { listenGroup, stateTopics } from "../ipc/stateEvents";
import { i18n } from "../i18n";
import { onLibraryEvent, onOrganizeWaiting } from "../ipc";
import { safeTiming } from "../shell/safeTiming";
import type { ToastApi } from "../ui/Toast";
import type { Invalidate } from "./useBrowseResults";

/**
 * 资料库事件：列表与词表失效、安全模式确认；另一个图库整理等导入收尾时的轻提示。
 * 导入进度与结束归导入任务回执（`useImportReceipts`）。
 */
export function useLibraryEvents({
  toast,
  invalidate,
  safeChanged,
  keepSelectionOnSafeRef,
}: {
  toast: ToastApi;
  invalidate: Invalidate;
  safeChanged: RefObject<(on: boolean) => void>;
  keepSelectionOnSafeRef: RefObject<boolean>;
}) {
  const [vocabulary, setVocabulary] = useState(0);
  useEffect(() => {
    const changed = () => setVocabulary((value) => value + 1);
    return stateTopics.subscribe((topics) => {
      if (topics.includes("vocabulary")) changed();
    }, changed);
  }, []);
  // 两条通知各自挂接，避免一条失败时释放另一条。没有可重放的载荷，挂接失败只由 listenGroup 记日志。
  // 整理另一个图库时它的导入正在收尾（ADR-0008，#112）：后端等收尾结束再执行，这里只给轻提示。
  useEffect(
    () =>
      listenGroup(
        (add) => {
          add(onOrganizeWaiting, (waiting) => {
            const names = waiting.finishing
              .map((name) => i18n.t("workspace:organizeWaiting.name", { name }))
              .join(i18n.t("workspace:organizeWaiting.separator"));
            toast.show({
              title: i18n.t("workspace:organizeWaiting.title"),
              description: i18n.t("workspace:organizeWaiting.description", { names }),
            });
          });
        },
        () => {},
      ),
    [toast],
  );
  // 安全模式属于本设备，开着几个可写句柄就有几份确认（ADR-0008）：第一份生效，其余不再清一次选择。
  const confirmedSafe = useRef<boolean | null>(null);
  useEffect(
    () =>
      listenGroup(
        (add) => {
          add(onLibraryEvent, (event) => {
            switch (event.kind) {
              case "listStale":
                invalidate({ kind: "listInvalidated" });
                break;
              case "vocabularyChanged":
              case "imagesChanged":
                invalidate({ kind: "vocabularyInvalidated" });
                break;
              case "safeModeChanged":
                if (confirmedSafe.current === event.on) break;
                confirmedSafe.current = event.on;
                safeChanged.current(event.on);
                // 选中或正在查看的图可能已被封印：开启时关闭查看器回到图片墙；
                // 默认同时清掉选择，设为保留时由重读后的修剪只去掉被封印的图。
                invalidate({ kind: "safeConfirmed", on: event.on, keepSelection: keepSelectionOnSafeRef.current });
                // 关闭：查询视角在后端确认时才放开，放开那一刻整批重读一次（#183）。
                if (!event.on) safeTiming.mark("library-event");
                break;
            }
          });
        },
        () => {},
      ),
    [invalidate, safeChanged, keepSelectionOnSafeRef],
  );
  return vocabulary;
}
