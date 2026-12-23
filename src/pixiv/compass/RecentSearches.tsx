import { useEffect, useRef, type CSSProperties } from "react";
import { motion } from "motion/react";
import { History, XSmall } from "kubai-icons-react/line";
import { useTranslation } from "react-i18next";
import { arcSpring } from "../../ui/motion";
import { useReducedMotion } from "../../ui/reducedMotion";
import { ScrollArea } from "../../ui/ScrollArea";
import { Tip } from "../../ui/Tip";
import type { RecentSearch } from "./searchHistory";
import type { useHoldSweep } from "./useHoldSweep";

const rest = { opacity: 0, y: 8, scale: 0.97 };
/** 按住 × 时指针挪开多远算不按了（取消）。 */
const DRAG_CANCEL = 16;

/** 列表里第 i 行；不在时为空。 */
const rowAt = (list: HTMLUListElement | null, i: number) => list?.children[i] as HTMLElement | undefined;

/** 行 id：输入框用 `aria-activedescendant` 指向当前那一行。 */
export const recentRowId = (listId: string, i: number) => `${listId}-${i}`;

/**
 * 搜索条上方的最近搜索：最近的在上面，每行写搜索词与“作品 / 画师”。焦点一直留在搜索框里（↑↓ 选行、回车搜索、
 * Delete 点按删一条、按住清空全部），所以整块在按下时就挡掉默认行为，不让焦点离开搜索框、搜索条先收起来。
 * 行首的图标在指针移到这一行（或键盘选中）时换成 ×：点按删这一条，按住不放清空全部。
 * 一次露出 `rows` 条，其余在列表里滚动；键盘选中的行与按住时正在扩展到的行滚进视野。
 */
export function RecentSearches({
  id,
  entries,
  rows,
  active,
  sweep,
  onPick,
}: {
  id: string;
  entries: readonly RecentSearch[];
  rows: number;
  active: number;
  sweep: ReturnType<typeof useHoldSweep>;
  onPick: (entry: RecentSearch) => void;
}) {
  const { t } = useTranslation("subscriptions");
  const reduced = useReducedMotion();
  const list = useRef<HTMLUListElement>(null);
  const pressAt = useRef<{ x: number; y: number } | null>(null);

  useEffect(() => {
    if (active >= 0) rowAt(list.current, active)?.scrollIntoView?.({ block: "nearest" });
  }, [active]);
  // 按住扩展时，让还在往外扩的那一头留在视野里：先往下，下面扩完了再往上。
  // 扩满时最后一步落在最远的那一头。
  const { from, phase } = sweep;
  const radius = phase === "full" && from !== null ? Math.max(from, entries.length - 1 - from) : sweep.radius;
  useEffect(() => {
    if (from === null || radius === null) return;
    const front = from + radius < entries.length ? from + radius : from - radius;
    rowAt(list.current, front)?.scrollIntoView?.({ block: "nearest", behavior: reduced ? "auto" : "smooth" });
  }, [from, radius, entries.length, reduced]);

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
      <ScrollArea lane="menu" className="pw-recent-area">
        <ul
          ref={list}
          id={id}
          className="pw-recent-list"
          role="listbox"
          aria-label={t("compass.recentList")}
          style={{ "--pw-recent-rows": rows } as CSSProperties}
        >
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
                      // 按住时列表会滚动，这个钮可能移出指针下面：抓住指针，松手照样落在它身上。
                      e.currentTarget.setPointerCapture?.(e.pointerId);
                      pressAt.current = { x: e.clientX, y: e.clientY };
                      sweep.start(i);
                    }}
                    onPointerMove={(e) => {
                      const at = pressAt.current;
                      if (!at || sweep.from !== i) return;
                      if (Math.hypot(e.clientX - at.x, e.clientY - at.y) > DRAG_CANCEL) {
                        pressAt.current = null;
                        sweep.cancel();
                      }
                    }}
                    onPointerUp={(e) => {
                      e.stopPropagation();
                      pressAt.current = null;
                      if (sweep.from === i) sweep.release();
                    }}
                    onPointerCancel={() => {
                      pressAt.current = null;
                      sweep.cancel();
                    }}
                    onClick={(e) => e.stopPropagation()}
                    onContextMenu={(e) => e.preventDefault()}
                  >
                    <History className="pw-recent-clock" size={15} strokeWidth={1.75} trigger="none" />
                    <XSmall className="pw-recent-x" size={14} strokeWidth={2} trigger="none" />
                  </button>
                </Tip>
                <span className="k-name">{entry.word}</span>
                <span className="pw-recent-kind k-description">{kind}</span>
              </li>
            );
          })}
        </ul>
      </ScrollArea>
    </motion.div>
  );
}
