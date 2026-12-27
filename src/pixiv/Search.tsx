import { ScrollArea } from "../ui/ScrollArea";
import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { PixivArtist } from "../bindings/PixivArtist";
import { subscriptionSearchArtists } from "../ipc/pixivBrowse";
import { TARGET } from "../wall/wallShared";
import { FollowButton } from "./FollowButton";
import { ArtistCard } from "./ArtistCard";
import { artistActivity } from "./ArtistIdentity";
import type { ArtistDirectoryControl } from "./useArtistDirectoryControl";
import type { ArtistHead } from "./ArtistsView";
import { useViewReady } from "./HeldViews";
import { PixivStatus } from "./Status";
import { useFeedbackContext } from "./useFeedback";

/** 离底还剩多少像素时读下一页画师。 */
const NEAR_END = 600;

/** 按名字找到的画师（pixiv 的画师搜索），往下滚读下一页。点一位看作品；一位也没有时放 `empty`（`PixivEmpty`）。 */
export function ArtistResults({
  safe,
  directoryControl,
  word,
  onArtist,
  empty,
}: {
  safe: boolean;
  directoryControl: ArtistDirectoryControl;
  word: string;
  onArtist: (artist: ArtistHead) => void;
  empty: ReactNode;
}) {
  const { t } = useTranslation("subscriptions");
  const feedback = useFeedbackContext();
  const [artists, setArtists] = useState<PixivArtist[]>([]);
  const [next, setNext] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [done, setDone] = useState(false);
  const [failed, setFailed] = useState<unknown>(null);
  const generation = useRef(0);

  const load = useCallback(
    (cursor: string | null) => {
      const gen = generation.current;
      setLoading(true);
      setFailed(null);
      subscriptionSearchArtists(word, cursor).then(
        (page) => {
          if (gen !== generation.current) return;
          setArtists((list) => {
            const seen = new Set(list.map((a) => a.userId));
            return [...list, ...page.artists.filter((a) => !seen.has(a.userId))];
          });
          setNext(page.next);
          setDone(page.next === null);
          setLoading(false);
        },
        (error: unknown) => {
          if (gen !== generation.current) return;
          setFailed(error);
          setLoading(false);
        },
      );
    },
    [word],
  );

  useEffect(() => {
    generation.current += 1;
    setArtists([]);
    setNext(null);
    setDone(false);
    load(null);
  }, [load]);

  // 一页放不满（窗口大、格子多）时滚不动，滚动就不会要下一页：读完一页后看一眼，还有空就接着读。
  const scroller = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = scroller.current;
    if (!el || loading || done || failed || !artists.length) return;
    if (el.scrollHeight - el.scrollTop - el.clientHeight < NEAR_END) load(next);
  }, [artists, loading, done, failed, next, load]);

  useViewReady(!loading || artists.length > 0);

  const now = Date.now();
  const learn = feedback?.learn;
  useEffect(() => learn?.(artists.map((a) => [a.userId, a.followed])), [artists, learn]);

  return (
    <ScrollArea className="pw-results-area">
      <div
        ref={scroller}
        className="pw-results"
        onScroll={(e) => {
          const el = e.currentTarget;
          if (!loading && !done && !failed && el.scrollHeight - el.scrollTop - el.clientHeight < NEAR_END) load(next);
        }}
      >
        {artists.length > 0 && (
          <ul
            className="pw-artists"
            aria-label={t("browse.searchKindArtists")}
            style={{ "--pw-column": `${TARGET}px` } as React.CSSProperties}
          >
            {artists.map((a) => {
              const following = feedback?.followed(a.userId) ?? a.followed;
              const previews = a.works.flatMap((work) => {
                const page = work.pages[0];
                if (!page || (safe && work.explicit)) return [];
                return [{ workId: work.id, page: page.sourcePage, url: page.preview }];
              });
              return (
                <li key={a.userId}>
                  <ArtistCard
                    artist={a}
                    activity={artistActivity(directoryControl, a.userId)}
                    now={now}
                    mode="grid"
                    previews={previews}
                    onOpen={() => onArtist({ userId: a.userId, name: a.name, avatar: a.avatar })}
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
        {done && !loading && !failed && !artists.length && empty}
        <PixivStatus page={!artists.length} loading={loading} failed={failed || null} retry={() => load(next)} />
      </div>
    </ScrollArea>
  );
}
