import { motion } from "motion/react";
import { History, X } from "kubai-icons-react/line";
import { useTranslation } from "react-i18next";
import { arcSpring } from "../../ui/motion";
import { useReducedMotion } from "../../ui/reducedMotion";
import { Tip } from "../../ui/Tip";
import type { RecentSearch } from "./searchHistory";
import type { useHoldSweep } from "./useHoldSweep";

const rest = { opacity: 0, y: 8, scale: 0.97 };

/** 行 id：输入框用 `aria-activedescendant` 指向当前那一行。 */
export const recentRowId = (listId: string, i: number) => `${listId}-${i}`;

/**
 * 搜索条上方的最近搜索：最近的在上面，每行写搜索词与“作品 / 画师”。焦点一直留在搜索框里（↑↓ 选行、回车搜索、
 * Delete 点按删一条、按住清空全部），所以整块在按下时就挡掉默认行为，不让焦点离开搜索框、搜索条先收起来。
 * 行首的图标在指针移到这一行（或键盘选中）时换成 ×：点按删这一条，按住不放清空全部。
 */
export function RecentSearches({
  id,
  entries,
  active,
  sweep,
  onPick,
}: {
  id: string;
  entries: readonly RecentSearch[];
  active: number;
  sweep: ReturnType<typeof useHoldSweep>;
  onPick: (entry: RecentSearch) => void;
}) {
  const { t } = useTranslation("subscriptions");
  const reduced = useReducedMotion();
  return (
    <motion.div
      className="pw-recent"
      data-sweep={sweep.phase === "idle" ? undefined : sweep.phase}
      initial={reduced ? false : rest}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={reduced ? { opacity: 0, transition: { duration: 0 } } : { ...rest, transition: arcSpring.snappy }}
      transition={reduced ? { duration: 0 } : arcSpring.snappy}
      onMouseDown={(e) => e.preventDefault()}
    >
      <ul id={id} className="pw-recent-list" role="listbox" aria-label={t("compass.recentList")}>
        {entries.map((entry, i) => {
          const kind = t(entry.kind === "artists" ? "browse.searchKindArtists" : "browse.searchKindWorks");
          const held = sweep.from === i;
          return (
            <li
              key={`${entry.kind}:${entry.word}`}
              id={recentRowId(id, i)}
              role="option"
              aria-selected={active === i}
              aria-label={t("compass.recentRow", { word: entry.word, kind })}
              aria-keyshortcuts="Delete"
              className="pw-recent-row"
              data-held={held || undefined}
              data-lit={sweep.lit(i) || undefined}
              onClick={() => onPick(entry)}
            >
              <Tip label={t("compass.recentRemoveTip")} side="left" focus={false}>
                <button
                  type="button"
                  tabIndex={-1}
                  className="pw-recent-remove"
                  aria-label={t("compass.recentRemove", { word: entry.word })}
                  onPointerDown={(e) => {
                    if (e.button !== 0) return;
                    e.stopPropagation();
                    sweep.start(i);
                  }}
                  onPointerUp={(e) => {
                    e.stopPropagation();
                    if (sweep.from === i) sweep.release();
                  }}
                  onPointerLeave={() => {
                    if (sweep.from === i) sweep.cancel();
                  }}
                  onPointerCancel={sweep.cancel}
                  onClick={(e) => e.stopPropagation()}
                  onContextMenu={(e) => e.preventDefault()}
                >
                  <History className="pw-recent-clock" size={15} strokeWidth={1.75} trigger="none" />
                  <X className="pw-recent-x" size={14} strokeWidth={2} trigger="none" />
                </button>
              </Tip>
              <span className="k-name">{entry.word}</span>
              <span className="pw-recent-kind k-description">{kind}</span>
            </li>
          );
        })}
      </ul>
    </motion.div>
  );
}
