import { ChevronRight, ExternalLink, Heart } from "kubai-icons-react/line";
import { type ContextType, useContext, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { PixivWork } from "../bindings/PixivWork";
import { errorText } from "../ipc";
import { CommandFailure, isErrorCode } from "../ipc/commandError";
import { subscriptionResolveImageArtist, subscriptionWork } from "../ipc/pixivBrowse";
import { BookmarkConfirm } from "../pixiv/BookmarkConfirm";
import { useFeedback } from "../pixiv/useFeedback";
import { Tip } from "../ui/Tip";
import {
  ArtistOrigin,
  Entry,
  type From,
  type ImageKey,
  type JumpKind,
  sameSource,
  sourceKey,
  Targets,
} from "./artistJump";
import { BookmarkMemory } from "./bookmarkMemory";

type Asked = JumpKind | "heart";
/** 点下去之后的说明；`retry` 是能重试的那几种。 */
type Problem =
  | { kind: "disabled" | "required" | "expired" }
  | { kind: "unavailable"; asked: Asked }
  | { kind: "retry"; asked: Asked; text: string };

/** 在系统浏览器里打开。别的网站写域名，pixiv 的只有图标：前面已经写了“pixiv 作品”。 */
export function OutsideLink({ url, name }: { url: string; name?: string }) {
  const { t } = useTranslation("inspector");
  return (
    <Tip label={name ? url : t("links.outside")} align={name ? "start" : "end"}>
      <a
        className={name ? "insp-link" : "k-icon-btn is-sm"}
        href={url}
        target="_blank"
        rel="noreferrer"
        aria-label={name ? undefined : t("links.outside")}
        data-kubai-trigger
      >
        {name ? (
          <>
            <span>{name}</span>
            <ExternalLink size={12} aria-hidden="true" trigger="parent" strokeWidth={2} />
          </>
        ) : (
          <ExternalLink size={14} aria-hidden="true" trigger="parent" strokeWidth={1.75} />
        )}
      </a>
    </Tip>
  );
}

/**
 * pixiv 图的来源行：在订阅页看这件作品、看这位画师，行尾是 pixiv 收藏与浏览器。选中、悬停、聚焦都不联网，
 * 只有画师点了才查。去不了 pixiv（不在图库页、来源已经不对）时只留浏览器。
 */
export function PixivSource({ url, ready, ...image }: ImageKey & { url: string; ready: boolean }) {
  const { t } = useTranslation("inspector");
  const entry = useContext(Entry);
  const origin = useContext(ArtistOrigin);
  if (!entry || !origin || (origin.sources && !origin.sources.some((source) => sameSource(image, source))))
    return <OutsideLink url={url} name={t("links.pixiv")} />;
  const { cardId, viewerId, viewKey } = origin;
  const from = { ...image, cardId, viewerId };
  const key = JSON.stringify([
    viewKey,
    from,
    entry.enabled,
    entry.ownerUserId,
    entry.expired,
    entry.safeMode,
    entry.generation,
  ]);
  return (
    <Actions key={key} url={url} from={from} current={() => ready && !entry.away && origin.current()} entry={entry} />
  );
}

function Actions({
  url,
  from,
  current,
  entry,
}: {
  url: string;
  from: Omit<From, "via">;
  current: () => boolean;
  entry: NonNullable<ContextType<typeof Entry>>;
}) {
  const { t } = useTranslation(["inspector", "subscriptions"]);
  const { enabled, ownerUserId, expired, safeMode } = entry;
  const workId = from.expectedWorkId;
  const memory = useContext(BookmarkMemory);
  const feedback = useFeedback(null, expired);
  const [busy, setBusy] = useState<Asked | null>(null);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [confirming, setConfirming] = useState<PixivWork | null>(null);
  const targets = useContext(Targets);
  const currentRef = useRef(current);
  currentRef.current = current;
  const sequence = useRef(0);
  useLayoutEffect(
    () => () => {
      sequence.current++;
    },
    [],
  );
  /** 安全模式开着时，R-18 作品的标题、缩略图与收藏状态都不显示，和找不到这件作品一样说。 */
  const hidden = (work: PixivWork) => safeMode && work.explicit;
  const known = memory?.recall(workId) ?? null;
  const liked = known !== null && !hidden(known) && feedback.bookmarked(known);
  const writing = feedback.bookmarkPending(workId);

  /** 发一次请求；画师在这期间换了图、换了账号或离开了这一页，结果就不用了。 */
  const ask = async <T,>(asked: Asked, request: () => Promise<T | null>, use: (found: T) => void) => {
    if (busy || !currentRef.current()) return;
    if (!enabled || expired || !ownerUserId) {
      setProblem({ kind: !enabled ? "disabled" : expired ? "expired" : "required" });
      return;
    }
    const mine = ++sequence.current;
    setProblem(null);
    setBusy(asked);
    try {
      const found = await request();
      if (mine !== sequence.current) return;
      setBusy(null);
      if (!currentRef.current()) return;
      if (found === null) setProblem({ kind: "unavailable", asked });
      else use(found);
    } catch (error) {
      if (mine !== sequence.current) return;
      setBusy(null);
      if (currentRef.current()) setProblem(problemOf(error, asked));
    }
  };
  /** 查这件作品；结果还用得上才记住。 */
  const lookUp = (asked: Asked, use: (work: PixivWork) => void) => {
    const accept = memory?.beginRead();
    return ask(
      asked,
      () => subscriptionWork(workId),
      (found) => {
        const work = accept?.(found) ?? found;
        if (hidden(work)) setProblem({ kind: "unavailable", asked });
        else use(work);
      },
    );
  };

  const openArtist = () =>
    ask(
      "artist",
      () => {
        const { libraryId, imageId } = from;
        return subscriptionResolveImageArtist({
          libraryId,
          imageId,
          expectedWorkId: workId,
          ownerUserId,
          safeMode,
        });
      },
      (artist) => entry.open(artist, { ...from, via: "artist" }),
    );
  const openWork = () => lookUp("work", (work) => entry.open(work.artist, { ...from, via: "work" }, work));
  // 不知道收没收：先查，已经收藏的只把心形填实，不当成要取消。知道没收就直接确认，知道收了就取消。
  const heart = () => {
    if (writing || !currentRef.current()) return;
    if (liked && ownerUserId) return void feedback.unbookmark(known, { unknownAsPrivate: true });
    const confirm = (work: PixivWork) => {
      if (!feedback.bookmarked(work)) setConfirming(work);
    };
    if (known && !hidden(known)) void ask("heart", () => Promise.resolve(known), confirm);
    else void lookUp("heart", confirm);
  };
  const again = { artist: openArtist, work: openWork, heart };

  const jump = (via: JumpKind, label: string, run: () => void, tip?: string) => (
    <Tip label={tip}>
      <button
        type="button"
        className="insp-link"
        ref={(node) => {
          if (targets) targets.buttons[via] = node;
        }}
        data-jump-from={sourceKey(from)}
        aria-label={tip}
        aria-busy={busy === via}
        disabled={busy === via}
        onClick={run}
        data-kubai-trigger
      >
        {label}
        <ChevronRight size={11} aria-hidden="true" trigger="parent" strokeWidth={2} />
      </button>
    </Tip>
  );
  const like = t(liked ? "subscriptions:browse.unbookmark" : "subscriptions:browse.bookmark");
  return (
    <>
      {jump("work", t("links.work"), () => void openWork(), t("links.workTip"))}
      {enabled && jump("artist", t("artistJump.label"), () => void openArtist(), t("artistJump.tip"))}
      <span className="insp-source-acts">
        {enabled && (
          <Tip label={like}>
            <button
              type="button"
              className={liked ? "k-icon-btn is-sm insp-like pw-heart-filled" : "k-icon-btn is-sm insp-like"}
              aria-label={like}
              aria-pressed={liked}
              aria-busy={busy === "heart" || writing}
              onClick={heart}
              data-kubai-trigger
            >
              <Heart size={14} aria-hidden="true" trigger="parent" strokeWidth={1.75} />
            </button>
          </Tip>
        )}
        <OutsideLink url={url} />
      </span>
      {problem && (
        <div className="insp-source-problem">
          <span role="status">
            {problem.kind === "retry"
              ? problem.text
              : problem.kind === "unavailable"
                ? t(problem.asked === "artist" ? "artistJump.unavailable" : "links.unavailable")
                : t(`links.${problem.kind}`)}
          </span>
          {problem.kind === "retry" && (
            <button type="button" className="k-btn is-quiet is-xs" onClick={() => void again[problem.asked]()}>
              <span className="k-label">{t("artistJump.retry")}</span>
            </button>
          )}
          {problem.kind === "disabled" && (
            <button type="button" className="k-btn is-quiet is-xs" onClick={entry.settings}>
              <span className="k-label">{t("links.settings")}</span>
            </button>
          )}
          {(problem.kind === "required" || problem.kind === "expired") && (
            <button type="button" className="k-btn is-quiet is-xs" onClick={entry.login}>
              <span className="k-label">{t("artistJump.login")}</span>
            </button>
          )}
          <a className="k-btn is-quiet is-xs" href={url} target="_blank" rel="noreferrer">
            <span className="k-label">{t("links.outside")}</span>
          </a>
        </div>
      )}
      {confirming && (
        <BookmarkConfirm
          steps={[{ work: confirming, bookmark: confirming.explicit ? "private" : "public", collect: false }]}
          safe={safeMode}
          onCancel={() => setConfirming(null)}
          onConfirm={() => {
            setConfirming(null);
            void feedback.setBookmark(confirming, true, { private: confirming.explicit });
          }}
        />
      )}
    </>
  );
}

function problemOf(error: unknown, asked: Asked): Problem | null {
  const failure = error instanceof CommandFailure ? error.error : null;
  const reason = failure && isErrorCode(failure, "subscriptionSource") ? failure.reason.code : null;
  switch (reason) {
    case "cancelled":
      return null;
    case "loginExpired":
      return { kind: "expired" };
    case "loginRequired":
      return { kind: "required" };
    case "network":
    case "busy":
    case "rateLimited":
      return { kind: "retry", asked, text: errorText(error) };
    default:
      return { kind: "unavailable", asked };
  }
}
