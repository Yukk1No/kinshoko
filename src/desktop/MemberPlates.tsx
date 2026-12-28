import { useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Pin, XSmall } from "kubai-icons-react/line";
import { unavailableReasonText } from "../ipc/commandError";
import { Tip } from "../ui/Tip";
import { isClosed, type Entry } from "./groupMembers";
import { MemberPicture } from "./MemberPicture";
import { plateBoxes, plateRatio, plateTarget } from "./plateRows";

/** 还没量到宽度时（第一次绘制前）先按 256 宽的侧栏排：纸宽 248 减去左右各 16。 */
const DEFAULT_INNER = 216;

/**
 * 整张图按原比例排成齐边的几行（plateRows.ts），不裁切。位置由这里算好，每张各占一格；
 * `total` 是整组的张数，同一页上几块的行高因此一致。
 */
export function PlateRows({
  entries,
  total,
  scale = 1,
  className = "",
  hidden,
  children,
}: {
  entries: Entry[];
  total: number;
  scale?: number;
  className?: string;
  hidden?: boolean;
  children: (entry: Entry, ratio: number, style: CSSProperties) => ReactNode;
}) {
  const ref = useRef<HTMLUListElement>(null);
  const [inner, setInner] = useState(DEFAULT_INNER);
  useLayoutEffect(() => {
    const list = ref.current;
    if (!list) return;
    const read = () => {
      if (list.clientWidth > 0) setInner(list.clientWidth);
    };
    read();
    const observer = new ResizeObserver(read);
    observer.observe(list);
    return () => observer.disconnect();
  }, []);
  const ratios = useMemo(() => entries.map((e) => plateRatio(e.member)), [entries]);
  const { boxes, height } = useMemo(
    () => plateBoxes(ratios, inner, plateTarget(total, inner) * scale),
    [ratios, inner, total, scale],
  );
  return (
    <ul ref={ref} className={`desk-plates ${className}`.trim()} style={{ height }} aria-hidden={hidden || undefined}>
      {entries.map((entry, i) => children(entry, ratios[i]!, boxes[i]!))}
    </ul>
  );
}

/**
 * 能点的成员图：不在桌面上的点一下钉回原位，在桌面上的提到最前。图上平时什么标记都没有；指针停上去或键盘走到时，
 * 右上角出现“移出”，不在桌面上的左下角出现图钉，预告点了就钉住。
 */
export function MemberPlates({
  entries,
  total,
  groupId,
  libraryNames,
  onShow,
  onRemove,
}: {
  entries: Entry[];
  total: number;
  groupId: string;
  libraryNames: ReadonlyMap<string, string>;
  /** 单击：不在桌面上的钉住，在桌面上的提到最前。 */
  onShow: (entry: Entry) => void;
  onRemove: (entry: Entry) => void;
}) {
  const { t } = useTranslation("desktop");
  return (
    <PlateRows entries={entries} total={total}>
      {(entry, ratio, style) => {
        const { member, status, index } = entry;
        const closed = isClosed(entry);
        const reason = status.state.kind === "unavailable" ? unavailableReasonText(status.state.reason) : undefined;
        const name =
          "libraryId" in status
            ? (libraryNames.get(status.libraryId) ?? t("groups.unregisteredLibrary"))
            : t("groups.captureMember");
        return (
          <li key={member.id} className="desk-plate" data-member={member.id} style={style}>
            <Tip label={reason ?? t(closed ? "deskPanel.repin" : "deskPanel.bringToFront")}>
              <button
                type="button"
                className="desk-plate-body"
                aria-label={t(closed ? "deskPanel.repinLabel" : "deskPanel.bringToFrontLabel", { index, name })}
                aria-description={reason}
                data-kubai-trigger
                onClick={() => onShow(entry)}
              >
                <MemberPicture entry={entry} groupId={groupId} ratio={ratio} tier={384} />
                {closed && (
                  <span className="desk-plate-badge is-pin" aria-hidden="true">
                    <Pin size={14} strokeWidth={1.75} trigger="parent" />
                  </span>
                )}
              </button>
            </Tip>
            <Tip label={t("groups.remove")}>
              <button
                type="button"
                className="desk-plate-badge is-remove"
                aria-label={t("deskPanel.removeLabel", { index, name })}
                onClick={() => onRemove(entry)}
              >
                <XSmall size={12} strokeWidth={2} trigger="none" />
              </button>
            </Tip>
          </li>
        );
      }}
    </PlateRows>
  );
}
