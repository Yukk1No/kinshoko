import { useLatestRequest } from "./useLatestRequest";
import { useCallback, useEffect, useRef, useState } from "react";
import { Name } from "../ui/Name";
import { DialogShell } from "../ui/DialogShell";
import { ObjectSummary } from "../ui/ObjectSummary";
import { CircleAlert, LoaderCircle } from "kubai-icons-react/line";
import { useTranslation } from "react-i18next";
import type { Artist } from "../bindings/Artist";
import type { ArtistOptions } from "../bindings/ArtistOptions";
import type { Subscription } from "../bindings/Subscription";
import type { SubscriptionStatus } from "../bindings/SubscriptionStatus";
import { errorText } from "../ipc";
import { subscriptionFindArtist, subscriptionSetOptions } from "../ipc/subscriptions";
import {
  ArtistOptionFields,
  backlogOf,
  explicitChoice,
  initialChoices,
  useLibraryOptions,
  type ArtistChoices,
} from "./artistOptions";
import { artistIdOrRaw } from "./pixivArtistId";
import { displayName } from "./rankingNames";
import { UnofficialMark } from "./UnofficialMark";

type Lookup =
  | { kind: "idle" }
  | { kind: "finding" }
  | { kind: "found"; artist: Artist }
  | { kind: "failed"; message: string };

/** 输入停下这么久才查：纯数字的每个前缀都是合法 ID，逐键查会白白消耗 pixiv 的请求节拍。 */
const FIND_DELAY_MS = 400;

function useArtistSave(message: (error: string) => string) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const start = () => {
    setBusy(true);
    setError(null);
  };
  const fail = (reason: unknown) => {
    setError(message(errorText(reason)));
    setBusy(false);
  };
  return { busy, error, start, fail };
}

/** 已订阅的画师 ID。 */
export function subscribedArtists(list: Subscription[]): Set<string> {
  return new Set(list.flatMap((s) => (s.target.kind === "pixivArtist" ? [artistIdOrRaw(s.target.userId)] : [])));
}

/**
 * 订阅画师（#369，草图 A）：输入画师主页链接或 ID 后自动查找，再选资料库、旧作收多少、漫画与 R-18。
 * 登录失效时也能添加（恢复登录后才查），但不出现 R-18。
 */
export function ArtistDialog({
  status,
  list,
  defaultLibraryId,
  onClose,
  onSubscribeArtist,
}: {
  status: SubscriptionStatus;
  list: Subscription[];
  defaultLibraryId?: string | null;
  onClose: () => void;
  /** M3 的画师目录写入口。 */
  onSubscribeArtist: (artist: Artist, subscription: ArtistOptions) => Promise<void>;
}) {
  const { t } = useTranslation("subscriptions", { keyPrefix: "artist" });
  const { t: ts } = useTranslation("subscriptions");
  const libraries = useLibraryOptions();
  const fallback = defaultLibraryId ?? libraries.options[0]?.value ?? "";
  const [input, setInput] = useState("");
  const [lookup, setLookup] = useState<Lookup>({ kind: "idle" });
  const requests = useLatestRequest();
  const inputRef = useRef<HTMLInputElement>(null);
  const [choices, setChoices] = useState<ArtistChoices>(() => initialChoices(""));
  const { busy, error, start, fail } = useArtistSave((error) => t("failed", { error }));
  const chosen = { ...choices, libraryId: choices.libraryId || fallback };
  const showExplicit = explicitChoice(status);
  const found = lookup.kind === "found" ? lookup.artist : null;
  const already = found !== null && subscribedArtists(list).has(artistIdOrRaw(found.userId));
  const backlog = backlogOf(chosen);

  const find = useCallback(
    (text: string) => {
      const isLatest = requests.begin();
      setLookup({ kind: "finding" });
      subscriptionFindArtist(text).then(
        (artist) => {
          if (isLatest()) setLookup({ kind: "found", artist });
        },
        (e) => {
          if (isLatest()) setLookup({ kind: "failed", message: errorText(e) });
        },
      );
    },
    [requests],
  );
  useEffect(() => {
    if (!input.trim()) return;
    const timer = setTimeout(() => find(input), FIND_DELAY_MS);
    return () => clearTimeout(timer);
  }, [input, find]);
  const subscribe = () => {
    if (!found || already || !backlog || !chosen.libraryId) return;
    start();
    const options: ArtistOptions = {
      name: found.name,
      libraryId: chosen.libraryId,
      includeExplicit: showExplicit ? chosen.includeExplicit : true,
      includeManga: chosen.includeManga,
      backlog,
    };
    onSubscribeArtist(found, options).then(() => onClose(), fail);
  };

  return (
    <DialogShell
      open
      purpose="form"
      busy={busy}
      title={
        <>
          {t("title")}
          <span aria-hidden="true">
            <UnofficialMark />
          </span>
        </>
      }
      titleClassName="k-title subs-first-run-head"
      initialFocus={inputRef}
      onOpenChange={(open) => {
        if (!open && !busy) onClose();
      }}
      className="subs-artist-dialog"
      footer={
        <>
          <span className="k-grow" />
          <button type="button" className="k-btn is-quiet" disabled={busy} onClick={onClose}>
            <span className="k-label">{t("cancel")}</span>
          </button>
          <button
            type="button"
            className="k-btn is-primary"
            disabled={busy || !found || already || !backlog || !chosen.libraryId}
            onClick={subscribe}
          >
            <span className="k-label">{t(busy ? "subscribing" : "subscribe")}</span>
          </button>
        </>
      }
    >
      <span className="sr-only">{ts("unofficial")}</span>
      <form
        className="subs-artist-find"
        onSubmit={(e) => {
          e.preventDefault();
          if (lookup.kind === "failed") find(input);
        }}
      >
        <label className="k-field">
          <span className="k-section-label">{t("input")}</span>
          <span className="k-field-row">
            <span className="k-input" aria-invalid={lookup.kind === "failed" ? true : undefined}>
              <input
                ref={inputRef}
                value={input}
                aria-label={t("input")}
                placeholder={t("placeholder")}
                disabled={busy}
                spellCheck={false}
                onChange={(e) => {
                  requests.invalidate();
                  setInput(e.target.value);
                  setLookup({ kind: e.target.value.trim() ? "finding" : "idle" });
                }}
              />
              {lookup.kind === "finding" && (
                <LoaderCircle
                  className="k-spinner"
                  size={14}
                  strokeWidth={1.75}
                  trigger="none"
                  role="status"
                  aria-label={t("finding")}
                  aria-hidden={false}
                />
              )}
            </span>
          </span>
        </label>
        {lookup.kind === "failed" && (
          <p className="k-error-text is-field" role="alert">
            <CircleAlert size={14} strokeWidth={1.75} trigger="none" aria-hidden="true" />
            {lookup.message}
          </p>
        )}
      </form>
      {found && (
        <ObjectSummary
          icon={<span className="subs-artist-initial">{found.name.slice(0, 1).toUpperCase()}</span>}
          title={<Name>{found.name}</Name>}
          facts={t("id", { id: found.userId })}
        >
          {already && (
            <div>
              <span className="k-pill">
                <span className="k-label">{t("already")}</span>
              </span>
            </div>
          )}
        </ObjectSummary>
      )}
      <ArtistOptionFields value={chosen} onChange={setChoices} all showExplicit={showExplicit} disabled={busy} />
      {error && (
        <p className="k-error-text is-field" role="alert">
          <CircleAlert size={14} strokeWidth={1.75} trigger="none" aria-hidden="true" />
          {error}
        </p>
      )}
    </DialogShell>
  );
}

/** 订阅设置（草图 C）：只改漫画与 R-18；资料库与旧作是订阅时定的。收藏夹（#371）也用它。 */
export function ArtistSettingsDialog({
  subscription,
  status,
  onClose,
  onSaved,
}: {
  subscription: Subscription;
  status: SubscriptionStatus;
  onClose: () => void;
  onSaved: (saved: Subscription) => void;
}) {
  const { t } = useTranslation("subscriptions", { keyPrefix: "artist" });
  const { t: ts } = useTranslation("subscriptions");
  const [choices, setChoices] = useState<ArtistChoices>(() => ({
    ...initialChoices(subscription.libraryId),
    includeManga: subscription.includeManga,
    includeExplicit: subscription.includeExplicit,
  }));
  const { busy, error, start, fail } = useArtistSave((error) => t("saveFailed", { error }));
  // 不能选 R-18（没登录或账号没开 R-18）时不出现这一行，原来的选择照旧。
  const showExplicit = explicitChoice(status);
  const save = () => {
    start();
    subscriptionSetOptions(
      subscription.id,
      showExplicit ? choices.includeExplicit : subscription.includeExplicit,
      choices.includeManga,
    ).then((saved) => {
      onSaved(saved);
      onClose();
    }, fail);
  };
  return (
    <DialogShell
      open
      purpose="form"
      busy={busy}
      title={t("settingsTitle")}
      description={displayName(ts, subscription)}
      onOpenChange={(open) => {
        if (!open && !busy) onClose();
      }}
      className="subs-artist-dialog"
      footer={
        <>
          <span className="k-grow" />
          <button type="button" className="k-btn is-quiet" disabled={busy} onClick={onClose}>
            <span className="k-label">{t("cancel")}</span>
          </button>
          <button type="button" className="k-btn is-primary" disabled={busy} onClick={save}>
            <span className="k-label">{t("save")}</span>
          </button>
        </>
      }
    >
      <ArtistOptionFields value={choices} onChange={setChoices} showExplicit={showExplicit} disabled={busy} />
      {error && (
        <p className="k-error-text is-field" role="alert">
          <CircleAlert size={14} strokeWidth={1.75} trigger="none" aria-hidden="true" />
          {error}
        </p>
      )}
    </DialogShell>
  );
}
