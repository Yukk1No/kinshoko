import type { CSSProperties } from "react";
import { useTranslation } from "react-i18next";
import { XSmall } from "kubai-icons-react/line";
import type { GroupMember } from "../bindings/GroupMember";
import type { MemberStatus } from "../bindings/MemberStatus";
import type { ReferenceGroupView } from "../bindings/ReferenceGroupView";
import { formatMoment } from "../i18n/format";
import { captureUrl, thumbnailUrl } from "../ipc";
import { SealLock } from "../ui/SealLock";
import { Tip } from "../ui/Tip";
import { WarnIcon } from "../ui/WarnIcon";
import { localDay } from "./groupLabel";

/** 桌面上那组的一个成员：`index` 是它在参考组里的位置（从 1 起），读屏靠它分清同一图库的几张。 */
export type Entry = { member: GroupMember; status: MemberStatus; added: number; index: number };

export const isClosed = (e: Entry) => e.member.pinned === false;

/** 成员按添加日期分段，早的在前；每段里照参考组里的先后。 */
export function memberDays(entries: Entry[]): Array<{ day: string; at: number; entries: Entry[] }> {
  const days = new Map<string, { day: string; at: number; entries: Entry[] }>();
  for (const entry of entries) {
    const day = localDay(entry.added);
    const bucket = days.get(day) ?? { day, at: entry.added, entries: [] };
    bucket.entries.push(entry);
    days.set(day, bucket);
  }
  return [...days.values()].sort((a, b) => a.at - b.at);
}

export function entriesOf(view: ReferenceGroupView): Entry[] {
  return view.group.members.flatMap((member, i) => {
    const status = view.members[i];
    return status ? [{ member, status, added: member.addedAt ?? view.group.createdAt, index: i + 1 }] : [];
  });
}

/** 一组成员里参考组自带的截图有几张（移出它们时截图随之删除，提示里要说）。 */
export const captureCount = (entries: Entry[]) => entries.filter((e) => "captureFile" in e.member).length;

export type TileActions = {
  groupId: string;
  libraryNames: Map<string, string>;
  /** 单击：已关闭的钉住，钉着的提到最前。 */
  onShow: (entry: Entry) => void;
  onRemove: (entry: Entry) => void;
};

/** 同一张原图能钉出几个局部。按钉图里的方式看，先裁切、翻转，再旋转。 */
function memberImageStyle({ crop, sourceWidth, sourceHeight, placement }: GroupMember): CSSProperties {
  const { flipH, flipV, rotation } = placement;
  const transform = `rotate(${rotation * 90}deg) scale(${flipH ? -1 : 1}, ${flipV ? -1 : 1})`;
  if (!crop) return { transform };
  const { x, y, width, height } = crop;
  const side = Math.max(width, height);
  const percent = (part: number, total: number) => `${(100 * part) / total}%`;
  const origin = `${percent(x, sourceWidth)} ${percent(y, sourceHeight)}`;
  const size = `${percent(width, sourceWidth)} ${percent(height, sourceHeight)}`;
  // 让图片元素本身贴合选区。正方形里直接用 contain 会露出选区外的像素。
  return {
    transform,
    width: percent(width, side),
    height: percent(height, side),
    objectViewBox: `xywh(${origin} ${size})`,
  };
}

/**
 * 一张成员缩略图：单击已关闭的钉住在原位、单击钉着的提到最前；右上角 24 × 24 的“移出”留在卡内，
 * 视觉上是 18 px 的小圆盘，悬停或键盘走到时出现。
 */
function MemberTile({ entry, groupId, libraryNames, onShow, onRemove }: { entry: Entry } & TileActions) {
  const { t } = useTranslation("desktop");
  const { member, status, index } = entry;
  const name =
    "libraryId" in status
      ? (libraryNames.get(status.libraryId) ?? t("groups.unregisteredLibrary"))
      : t("groups.captureMember");
  const closed = isClosed(entry);
  const state = status.state;
  return (
    <li className={`desk-group-tile${closed ? " is-unpinned" : ""}`} data-member={member.id}>
      <Tip label={t(closed ? "deskPanel.repin" : "deskPanel.bringToFront")}>
        <button
          type="button"
          className="desk-group-tile-body"
          aria-label={t(closed ? "deskPanel.repinLabel" : "deskPanel.bringToFrontLabel", { index, name })}
          onClick={() => onShow(entry)}
        >
          <span
            className={`desk-group-thumb${state.kind === "available" ? (state.sealed ? " is-sealed" : "") : " is-missing"}`}
          >
            {/* 封印的是小圆锁（与封印遮罩同一个），找不到原图的是警示图标：不和纯色的截图混在一起。 */}
            {state.kind !== "available" ? (
              <WarnIcon />
            ) : state.sealed ? (
              <SealLock />
            ) : (
              <img
                src={
                  // 局部复用默认图片墙档位，避免放大 128 档里的一小块。
                  "libraryId" in status
                    ? thumbnailUrl(`${status.libraryId}/${status.imageId}/${member.crop ? 384 : 128}`)
                    : captureUrl(`group/${groupId}/${status.memberId}`)
                }
                style={memberImageStyle(member)}
                alt=""
                draggable={false}
              />
            )}
          </span>
        </button>
      </Tip>
      <Tip label={t("groups.remove")}>
        <button
          type="button"
          className="desk-group-tile-remove"
          aria-label={t("deskPanel.removeLabel", { index, name })}
          onClick={() => onRemove(entry)}
        >
          <span className="desk-group-tile-remove-dot" aria-hidden="true">
            <XSmall size={11} strokeWidth={2} trigger="none" />
          </span>
        </button>
      </Tip>
    </li>
  );
}

/** 缩略图网格：卡片宽时四列，窄时三列（容器查询，见 desk-groups.css）。 */
export function MemberTiles({ entries, id, ...actions }: { entries: Entry[]; id?: string } & TileActions) {
  return (
    <ul className="desk-group-tiles" id={id}>
      {entries.map((entry) => (
        <MemberTile key={entry.member.id} entry={entry} {...actions} />
      ))}
    </ul>
  );
}

/**
 * 按添加日期分段的缩略图（#588“按天分段”）：只有一天时不写日期。较新的一段（不是参考组最早那天）
 * 有“移到新参考组”（#595）；最早那天按全部成员算，已关闭的成员也算。
 */
export function MemberDays({
  entries,
  earliest,
  onSplit,
  ...actions
}: {
  entries: Entry[];
  earliest: string | undefined;
  onSplit: (day: string) => void;
} & TileActions) {
  const { t } = useTranslation("desktop");
  const days = memberDays(entries);
  const split = days.some(({ day }) => day !== earliest);
  if (!split) return <MemberTiles entries={entries} {...actions} />;
  return (
    <>
      {days.map(({ day, at, entries }) => (
        <section key={day} className="desk-group-day" aria-label={formatMoment(at, { time: false })}>
          <div className="desk-group-day-head">
            <h4>{formatMoment(at, { time: false })}</h4>
            {day !== earliest && (
              <button type="button" className="k-btn is-xs is-quiet desk-group-split" onClick={() => onSplit(day)}>
                <span className="k-label">{t("deskPanel.split")}</span>
              </button>
            )}
          </div>
          <MemberTiles entries={entries} {...actions} />
        </section>
      ))}
    </>
  );
}
