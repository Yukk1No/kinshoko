import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { foldIntoPrevious, onDeskGroupStarted, referenceGroup } from "../ipc";
import { errorText } from "../ipc/commandError";
import { listenGroup } from "../ipc/stateEvents";
import { useToast } from "../ui/Toast";
import { groupLabel } from "./groupLabel";

/**
 * 空桌上钉下第一张开了新参考组（#595）：提示“已开新参考组”，带“加进「上一组」”，
 * 把这张连同之后钉的并回上一组。上一组读不出来时只提示，不带这一项。提示出来之后换过桌再点，什么都不做
 * （只并提示所说的那个新参考组）。
 */
export function useDeskGroupStarted() {
  const { t } = useTranslation("desktop");
  const toast = useToast();
  useEffect(() => {
    // 挂接完成前也可能收到事件，挂接失败和卸载都要作废在途的读取。
    const controller = new AbortController();
    const release = listenGroup(
      (add) => {
        add(onDeskGroupStarted, async ({ groupId, previousId }) => {
          const previous = await referenceGroup(previousId).then(
            (view) => view.group,
            () => null,
          );
          if (controller.signal.aborted) return;
          toast.show({
            title: t("deskPanel.started"),
            action: previous
              ? {
                  label: t("deskPanel.foldInto", { name: groupLabel(previous) }),
                  onClick: () => void foldIntoPrevious(groupId, previousId).catch((e) => toast.error(errorText(e))),
                }
              : undefined,
          });
        });
      },
      () => controller.abort(),
    );
    return () => {
      controller.abort();
      release();
    };
  }, [t, toast]);
}
