import { useTranslation } from "react-i18next";
import { formatNumber } from "../i18n/format";
import { ScrollArea } from "../ui/ScrollArea";
import { dayLabel } from "./captureGallery";
import type { MemberDay } from "./groupMembers";
import { MemberPicture } from "./MemberPicture";
import { PlateRows } from "./MemberPlates";

/**
 * 按天分开（#588“按天分段”、#595“移到新参考组”）：每天一段，早的在前。较晚的几天有“移到新参考组”，
 * 指针或键盘停在上面时，留下的图变淡，看得出要移走哪几张。这一页只看哪几张是哪天加的，图不能点。
 */
export function DeskGroupDays({
  groupId,
  days,
  onSplit,
}: {
  groupId: string;
  days: MemberDay[];
  onSplit: (day: string) => void;
}) {
  const { t } = useTranslation("desktop");
  const total = days.reduce((sum, day) => sum + day.entries.length, 0);
  return (
    <ScrollArea className="desk-scroll-area">
      <div className="desk-scroll">
        {days.map(({ day, at, entries }, i) => {
          const date = dayLabel(at);
          return (
            <section key={day} className="desk-day" aria-label={date}>
              <div className="desk-stick">
                <div className="desk-shelf-head">
                  <h2 className="desk-shelf-title">
                    <span className="k-label">{date}</span>
                    <span className="desk-shelf-count k-label">{formatNumber(entries.length)}</span>
                  </h2>
                  {i > 0 && (
                    <button type="button" className="k-btn is-xs is-quiet desk-shelf-act" onClick={() => onSplit(day)}>
                      <span className="k-label">{t("deskPanel.split")}</span>
                    </button>
                  )}
                </div>
              </div>
              <PlateRows entries={entries} total={total} scale={0.8} className="desk-day-plates" hidden>
                {(entry, ratio, style) => (
                  <li key={entry.member.id} className="desk-plate" style={style}>
                    <MemberPicture entry={entry} groupId={groupId} ratio={ratio} tier={384} />
                  </li>
                )}
              </PlateRows>
            </section>
          );
        })}
      </div>
    </ScrollArea>
  );
}
