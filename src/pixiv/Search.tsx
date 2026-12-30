import { ScrollArea } from "../ui/ScrollArea";
import { type ReactNode, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { PixivArtist } from "../bindings/PixivArtist";
import { subscriptionSearchArtists } from "../ipc/pixivBrowse";
import { TARGET } from "../wall/wallShared";
import { FollowButton } from "./FollowButton";
import { useVirtualDirectory } from "./ArtistIndex";
import { ArtistCard } from "./ArtistCard";
import { artistActivity } from "./ArtistIdentity";
import type { ArtistDirectoryControl } from "./useArtistDirectoryControl";
import type { ArtistHead } from "./ArtistsView";
import { useViewReady } from "./HeldViews";
import { WallActiveContext } from "./PixivInspector";
import { PixivStatus } from "./Status";
import { useFeedbackContext } from "./useFeedback";

/** 离底还剩多少像素时读下一页画师。 */
const NEAR_END = 600;

// 连续没有新画师时，一轮最多读四页，之后由用户决定是否继续。
const PAGE_LIMIT = 4;

type Query = {
  busy: boolean;
  seen: Set<string>;
  read: Set<string | null>;
};

type Results = {
  artists: PixivArtist[];
  next: string | null;
  status: "loading" | "ready" | "paused" | "failed";
  failed: unknown;
};

const INITIAL: Results = { artists: [], next: null, status: "loading", failed: null };

function useArtistPages(word: string, retained: boolean) {
  const query = useRef<Query | null>(null);
  const [results, setResults] = useState(INITIAL);

  const load = useCallback(
    async (cursor: string | null) => {
      const current = query.current;
      if (!current || current.busy || current.read.has(cursor)) return;
      if (cursor !== null && !current.read.has(null)) return;
      current.busy = true;
      setResults((prev) => ({ ...prev, status: "loading", failed: null }));
      try {
        for (let count = 1; count <= PAGE_LIMIT; count++) {
          const page = await subscriptionSearchArtists(word, cursor);
          if (query.current !== current) return;
          current.read.add(cursor);
          const next = current.read.has(page.next) ? null : page.next;
          const fresh = page.artists.filter((a) => !current.seen.has(a.userId) && current.seen.add(a.userId));
          if (fresh.length || next === null || count === PAGE_LIMIT) {
            setResults((prev) => ({
              artists: fresh.length ? [...prev.artists, ...fresh] : prev.artists,
              next,
              status: !fresh.length && next !== null ? "paused" : "ready",
              failed: null,
            }));
            return;
          }
          cursor = next;
        }
      } catch (failed) {
        if (query.current !== current) return;
        setResults((prev) => ({ ...prev, next: cursor, status: "failed", failed }));
      } finally {
        current.busy = false;
      }
    },
    [word],
  );

  // 新搜索出现后，旧结果可能还在过渡中。它一退到背后就让在途请求失效。
  useLayoutEffect(() => {
    if (!retained) return;
    const current: Query = { busy: false, seen: new Set(), read: new Set() };
    query.current = current;
    setResults(INITIAL);
    // 等本轮挂载完成，避免 StrictMode 重放时重复请求首屏。
    queueMicrotask(() => {
      if (query.current === current) void load(null);
    });
    return () => {
      query.current = null;
    };
  }, [retained, load]);

  return { ...results, load };
}

/** 按名字找到的画师（pixiv 的画师搜索），往下滚读下一页。点一位看作品；一位也没有时放 `empty`（`PixivEmpty`）。 */
export function ArtistResults({
  safe,
  directoryControl,
  keep = false,
  word,
  onArtist,
  empty,
}: {
  safe: boolean;
  directoryControl: ArtistDirectoryControl;
  keep?: boolean;
  word: string;
  onArtist: (artist: ArtistHead) => void;
  empty: ReactNode;
}) {
  const { t } = useTranslation("subscriptions");
  const feedback = useFeedbackContext();
  const active = useContext(WallActiveContext);
  const { artists, next, status, failed, load } = useArtistPages(word, active || keep);
  const ids = useMemo(() => artists.map((a) => a.userId), [artists]);
  const grid = useVirtualDirectory<HTMLDivElement>(ids, "grid", TARGET);
  const start = grid.first * grid.columns;
  const visible = artists.slice(start, (grid.last + 1) * grid.columns);
  const loading = status === "loading";
  const canLoad = active && status === "ready" && next !== null;

  // 一页放不满（窗口大、格子多）时滚不动，滚动就不会要下一页：读完一页后看一眼，还有空就接着读。
  const el = grid.element;
  useEffect(() => {
    if (!el || !canLoad) return;
    if (el.scrollHeight - el.scrollTop - el.clientHeight < NEAR_END) void load(next);
  }, [canLoad, next, load, el]);

  useViewReady(!loading || artists.length > 0);

  const now = Date.now();
  const learn = feedback?.learn;
  useEffect(() => learn?.(artists.map((a) => [a.userId, a.followed])), [artists, learn]);

  return (
    <ScrollArea className="pw-results-area">
      <div
        ref={grid.ref}
        className="pw-results"
        onScroll={(e) => {
          grid.onScroll();
          const el = e.currentTarget;
          if (canLoad && el.scrollHeight - el.scrollTop - el.clientHeight < NEAR_END) void load(next);
        }}
      >
        {artists.length > 0 && (
          <ul
            className="pw-artists"
            aria-label={t("browse.searchKindArtists")}
            style={
              {
                "--pw-dir-columns": grid.columns,
                "--pw-dir-card-h": `${grid.cardHeight}px`,
                height: grid.totalHeight + 24,
                paddingTop: 8 + grid.first * grid.rowHeight,
              } as React.CSSProperties
            }
          >
            {visible.map((a, i) => {
              const following = feedback?.followed(a.userId) ?? a.followed;
              const { subscription } = artistActivity(directoryControl, a.userId);
              const seen = new Set<string>();
              const previews = a.works.flatMap((work) => {
                const page = work.pages[0];
                if (!page || work.artist.userId !== a.userId || (safe && work.explicit) || seen.has(work.id)) return [];
                seen.add(work.id);
                return [{ workId: work.id, page: page.sourcePage, url: page.preview }];
              });
              return (
                <li key={a.userId} aria-posinset={start + i + 1} aria-setsize={artists.length}>
                  <ArtistCard
                    artist={a}
                    // 右边是“关注”，剩下的宽写不全近况：已订阅的只写“已订阅”。
                    activity={{ subscription: subscription && { ...subscription, lastError: null } }}
                    now={now}
                    mode="grid"
                    previews={previews}
                    onOpen={() => {
                      grid.remember(a.userId, start + i);
                      onArtist({ userId: a.userId, name: a.name, avatar: a.avatar });
                    }}
                  >
                    {feedback && (
                      <FollowButton
                        quiet
                        followed={following}
                        busy={feedback.followPending(a.userId)}
                        onToggle={() => void feedback.setFollow({ userId: a.userId, name: a.name }, !following)}
                      />
                    )}
                  </ArtistCard>
                </li>
              );
            })}
          </ul>
        )}
        {status === "ready" && next === null && !artists.length && empty}
        {status === "paused" && (
          <div className="pw-status">
            <button type="button" className="k-btn is-sm" onClick={() => void load(next)}>
              {t("browse.loadMore")}
            </button>
          </div>
        )}
        <PixivStatus page={!artists.length} loading={loading} failed={failed || null} retry={() => load(next)} />
      </div>
    </ScrollArea>
  );
}
