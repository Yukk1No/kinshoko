import { useCallback, useEffect, useRef, useState } from "react";
import { Name } from "../ui/Name";
import { DialogShell } from "../ui/DialogShell";
import { CircleAlert, LoaderCircle } from "kubai-icons-react/line";
import { useTranslation } from "react-i18next";
import type { Artist } from "../bindings/Artist";
import type { ArtistOptions } from "../bindings/ArtistOptions";
import type { Subscription } from "../bindings/Subscription";
import type { SubscriptionStatus } from "../bindings/SubscriptionStatus";
import { errorText } from "../ipc";
import { subscriptionAdd, subscriptionFindArtist, subscriptionSetOptions } from "../ipc/subscriptions";
import {
  ArtistOptionFields,
  backlogOf,
  explicitChoice,
  initialChoices,
  useLibraryOptions,
  type ArtistChoices,
} from "./artistOptions";
import { normalizePixivArtistId } from "./pixivArtistId";
import { displayName } from "./rankingNames";
import { UnofficialMark } from "./UnofficialMark";

type Lookup =
  | { kind: "idle" }
  | { kind: "finding" }
  | { kind: "found"; artist: Artist }
  | { kind: "failed"; message: string };

/** 输入停下这么久才查：纯数字的每个前缀都是合法 ID，逐键查会白白消耗 pixiv 的请求节拍。 */
const FIND_DELAY_MS = 400;

/** 已订阅的画师 ID。 */
export function subscribedArtists(list: Subscription[]): Set<string> {
  return new Set(
    list.flatMap((s) =>
      s.target.kind === "pixivArtist" ? [normalizePixivArtistId(s.target.userId) ?? s.target.userId] : [],
    ),
  );
}

/**
 * 订阅画师（#369，草图 A）：输入画师主页链接或 ID 后自动查找，再选资料库、旧作收多少、漫画与 R-18。
 * 登录失效时也能添加（恢复登录后才查），但不出现 R-18。
 */
export function ArtistDialog({
  status,
  list,
  onClose,
  onAdded,
  onSubscribeArtist,
}: {
  status: SubscriptionStatus;
  list: Subscription[];
  /** 默认收进的资料库（当前打开的）。 */
  onClose: () => void;
  onAdded: (added: Subscription[]) => void;
  /** M3 的画师目录写入口；不给时保留旧的本地订阅添加路径（测试与旧入口）。 */
  onSubscribeArtist?: (artist: Artist, subscription: ArtistOptions) => Promise<void>;
}) {
  const { t } = useTranslation("subscriptions", { keyPrefix: "artist" });
  const { t: ts } = useTranslation("subscriptions");
  const libraries = useLibraryOptions();
  const fallback = libraries.options[0]?.value ?? "";
  const [input, setInput] = useState("");
  const [lookup, setLookup] = useState<Lookup>({ kind: "idle" });
  /** 第几次查找；输入改了也加一，晚到的旧结果对不上就丢掉。 */
  const asked = useRef(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const [choices, setChoices] = useState<ArtistChoices>(() => initialChoices(""));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const chosen = { ...choices, libraryId: choices.libraryId || fallback };
  const showExplicit = explicitChoice(status);
  const found = lookup.kind === "found" ? lookup.artist : null;
  const already = found !== null && subscribedArtists(list).has(normalizePixivArtistId(found.userId) ?? found.userId);
  const backlog = backlogOf(chosen);

  const find = useCallback((text: string) => {
    const request = ++asked.current;
    setLookup({ kind: "finding" });
    subscriptionFindArtist(text).then(
      (artist) => {
        if (request === asked.current) setLookup({ kind: "found", artist });
      },
      (e) => {
        if (request === asked.current) setLookup({ kind: "failed", message: errorText(e) });
      },
    );
  }, []);
  useEffect(() => {
    if (!input.trim()) return;
    const timer = setTimeout(() => find(input), FIND_DELAY_MS);
    return () => clearTimeout(timer);
  }, [input, find]);
  const subscribe = () => {
    if (!found || already || !backlog || !chosen.libraryId) return;
    setBusy(true);
    setError(null);
    const options: ArtistOptions = {
      name: found.name,
      libraryId: chosen.libraryId,
      includeExplicit: showExplicit ? chosen.includeExplicit : true,
      includeManga: chosen.includeManga,
      backlog,
    };
    if (onSubscribeArtist) {
      onSubscribeArtist(found, options).then(
        () => onClose(),
        (e) => {
          setError(t("failed", { error: errorText(e) }));
          setBusy(false);
        },
      );
      return;
    }
    subscriptionAdd([{ target: { kind: "pixivArtist", userId: found.userId }, ...options }]).then(
      (added) => {
        onAdded(added);
        onClose();
      },
      (e) => {
        setError(t("failed", { error: errorText(e) }));
        setBusy(false);
      },
    );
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
          <button type="button" className="k-btn" disabled={busy} onClick={onClose}>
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
                  asked.current++;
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
        <div className="subs-artist-found">
          <span className="subs-avatar" aria-hidden="true">
            {found.name.slice(0, 1).toUpperCase()}
          </span>
          <span className="subs-account-text">
            <Name className="subs-account-name">{found.name}</Name>
            <span className="subs-account-sub">{t("id", { id: found.userId })}</span>
          </span>
          {already && (
            <span className="k-pill">
              <span className="k-label">{t("already")}</span>
            </span>
          )}
        </div>
      )}
      <ArtistOptionFields
        value={chosen}
        onChange={setChoices}
        backlogAs="cards"
        showExplicit={showExplicit}
        disabled={busy}
      />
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
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // 不能选 R-18（没登录或账号没开 R-18）时不出现这一行，原来的选择照旧。
  const showExplicit = explicitChoice(status);
  const save = () => {
    setBusy(true);
    setError(null);
    subscriptionSetOptions(
      subscription.id,
      showExplicit ? choices.includeExplicit : subscription.includeExplicit,
      choices.includeManga,
    ).then(
      (saved) => {
        onSaved(saved);
        onClose();
      },
      (e) => {
        setError(t("saveFailed", { error: errorText(e) }));
        setBusy(false);
      },
    );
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
          <button type="button" className="k-btn" disabled={busy} onClick={onClose}>
            <span className="k-label">{t("cancel")}</span>
          </button>
          <button type="button" className="k-btn is-primary" disabled={busy} onClick={save}>
            <span className="k-label">{t("save")}</span>
          </button>
        </>
      }
    >
      <ArtistOptionFields
        value={choices}
        onChange={setChoices}
        backlogAs={null}
        showExplicit={showExplicit}
        disabled={busy}
      />
      {error && (
        <p className="k-error-text is-field" role="alert">
          <CircleAlert size={14} strokeWidth={1.75} trigger="none" aria-hidden="true" />
          {error}
        </p>
      )}
    </DialogShell>
  );
}
