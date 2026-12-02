import { useCallback, useEffect, useLayoutEffect, useMemo, useState, type KeyboardEvent } from "react";
import { ArrowLeft, History, Plus, Search, UserPlus } from "kubai-icons-react/line";
import { useTranslation } from "react-i18next";
import type { Artist } from "../bindings/Artist";
import type { Subscription } from "../bindings/Subscription";
import type { SubscriptionStatus } from "../bindings/SubscriptionStatus";
import { keymapRegistry } from "../keymap/registry";
import { ArtistDialog } from "../subscriptions/ArtistDialog";
import { useLibraryOptions } from "../subscriptions/artistOptions";
import { FollowingDialog } from "../subscriptions/FollowingDialog";
import { Select } from "../ui/Select";
import { clickSelection, emptySelectionModel, selectAllSelection, type SelectionModifiers } from "../ui/selectionModel";
import { TARGET } from "../wall/wallShared";
import { ArtistCard, ResubscribeButton } from "./ArtistCard";
import { artistId, DAY, lastNew, type ArtistIndexCard } from "./artistIndexShared";
import { sharedLibrary, useLibraryChange } from "./LibraryMenu";
import { PixivStatus } from "./Status";
import { useFeedbackContext } from "./useFeedback";
import { usePixivSelectionContext } from "./selectionReporting";
import { useSubscriptionsContext } from "./useSubscriptions";

/** 筛选里的“多久没有新图”，按天。 */
const QUIET = ["0", "60", "90", "180"] as const;
type Quiet = (typeof QUIET)[number];
type Sort = "name" | "recent" | "most";
/** 图库筛选里“已取消订阅的”那一项的值（不会和图库 ID 撞）。 */
const GONE = "\u0000gone";

type Card = ArtistIndexCard;

/**
 * “画师”页的名单（#461，维护者 2026-11-22 认可的订阅入口）：订阅了的画师一张卡片一位，带最近几个作品的缩略图，
 * 认不出名字也能认出画风。这里就是管理画师订阅的地方：⋯ 里改收进的库、收哪些作品、取消订阅；“选择”以后可以对筛出来
 * 的一批一起改库或取消订阅。这次取消的画师留在“已取消订阅的”里，可以重新订阅。
 *
 * 缩略图先用本机已收的图；还没收过的画师，卡片滚进来时再读 pixiv 上最新的几张。
 */
export function ArtistIndex({
  safe,
  status,
  filter,
  onFilter,
  onArtist,
  onSettings,
}: {
  safe: boolean;
  status: SubscriptionStatus | null;
  filter: string;
  onFilter?: (filter: string) => void;
  onArtist: (artist: Artist) => void;
  onSettings?: (subscription: Subscription) => void;
}) {
  const { t, i18n } = useTranslation("subscriptions");
  const subs = useSubscriptionsContext();
  const feedback = useFeedbackContext();
  const libraries = useLibraryOptions();
  const [library, setLibrary] = useState("");
  const [quiet, setQuiet] = useState<Quiet>("0");
  const [sort, setSort] = useState<Sort>("name");
  const [selecting, setSelecting] = useState(false);
  const [selection, setSelection] = useState(() => ({ model: emptySelectionModel, picked: new Set<string>() }));
  const picked = selection.picked;
  const [dialog, setDialog] = useState<"add" | "import" | null>(null);

  const list = subs?.list;
  const gone = subs?.gone;
  const previews = subs?.previews;
  const cards = useMemo<Card[] | null>(() => {
    if (!list) return null;
    const card = (s: Subscription, isGone: boolean): Card | null =>
      s.target.kind === "pixivArtist"
        ? {
            artist: { userId: s.target.userId, name: s.name },
            subscription: s,
            preview: previews?.get(s.id),
            gone: isGone,
          }
        : null;
    return [...list.map((s) => card(s, false)), ...(gone ?? []).map((s) => card(s, true))].filter(
      (c): c is Card => c !== null,
    );
  }, [list, gone, previews]);

  const shown = useMemo(() => {
    if (!cards) return null;
    const word = filter.trim().toLocaleLowerCase();
    const now = Date.now();
    const days = Number(quiet);
    const collator = new Intl.Collator(i18n.language);
    return (
      cards
        .filter((c) => (library === GONE ? c.gone : !c.gone && (!library || c.subscription.libraryId === library)))
        .filter((c) => !word || c.artist.name.toLocaleLowerCase().includes(word) || c.artist.userId === word)
        // 还没收过图的，从订阅那天算起。
        .filter((c) => !days || now - (lastNew(c) ?? c.subscription.createdAt) >= days * DAY)
        .sort((a, b) =>
          sort === "recent"
            ? (lastNew(b) ?? 0) - (lastNew(a) ?? 0)
            : sort === "most"
              ? (b.preview?.received ?? 0) - (a.preview?.received ?? 0)
              : collator.compare(a.artist.name, b.artist.name),
        )
    );
  }, [cards, filter, library, quiet, sort, i18n.language]);

  // 在“已取消订阅的”里把最后一位订回来了：回到全部图库，不留在一个已经没有的筛选上。
  const noneGone = !!cards && !cards.some((c) => c.gone);
  useEffect(() => {
    if (noneGone && library === GONE) setLibrary("");
  }, [noneGone, library]);

  // 搜索时，名字对得上的已取消订阅的画师另外列在下面，免得以为他不见了。
  const goneMatches = useMemo(() => {
    const word = filter.trim().toLocaleLowerCase();
    if (!word || library === GONE || !cards) return [];
    return cards.filter((c) => c.gone && c.artist.name.toLocaleLowerCase().includes(word));
  }, [cards, filter, library]);

  const stopSelecting = useCallback(() => {
    setSelecting(false);
    setSelection({ model: emptySelectionModel, picked: new Set() });
  }, []);
  const pick = (id: string, modifiers: SelectionModifiers) => {
    const ids = (shown ?? []).filter((c) => !c.gone).map((c) => c.subscription.id);
    setSelecting(true);
    setSelection((before) => {
      const next = clickSelection(before.model, ids, before.picked, id, modifiers);
      return { model: next.model, picked: next.selected };
    });
  };

  const selected = useMemo(
    () => (shown ?? []).filter((c) => picked.has(c.subscription.id)).map((c) => c.subscription),
    [shown, picked],
  );
  const selectedTargets = useCallback(() => selected, [selected]);
  const bulk = useLibraryChange(selectedTargets);
  // 有一位正在关注或取消关注时不能批量动它，否则关注写完会把刚退订的又订回来。
  const busy =
    !!subs &&
    (subs.pending("library") || selected.some((s) => subs.pending(s.id) || feedback?.followPending(artistId(s))));

  // 名录的多选交给页面底部的罗盘 Dock（#959）：这里不再另浮一条多选栏。
  const selectionOwner = useMemo(() => ({}), []);
  const reportSelection = usePixivSelectionContext()?.report;
  useLayoutEffect(() => {
    if (!reportSelection) return;
    if (!selecting || selected.length === 0) {
      reportSelection(selectionOwner, null);
      return;
    }
    reportSelection(selectionOwner, {
      kind: "artists",
      count: selected.length,
      busy,
      libraryId: sharedLibrary(selected),
      onPickLibrary: bulk.pick,
      onCreateLibrary: bulk.create,
      onUnsubscribe: () => {
        const targets = selected;
        stopSelecting();
        void subs?.unsubscribeMany(targets);
      },
      onClear: stopSelecting,
    });
  }, [reportSelection, selectionOwner, selecting, selected, busy, bulk.pick, bulk.create, subs, stopSelecting]);
  useLayoutEffect(() => () => reportSelection?.(selectionOwner, null), [reportSelection, selectionOwner]);

  if (!subs) return null;
  if (subs.failed) return <PixivStatus failed={subs.failed} retry={subs.retry} />;
  if (!cards || !shown) return <PixivStatus loading />;

  const count = (id: string) => cards.filter((c) => !c.gone && c.subscription.libraryId === id).length;
  const goneCount = cards.filter((c) => c.gone).length;
  const live = shown.filter((c) => !c.gone);
  const selectAll = () => {
    const ids = live.map((c) => c.subscription.id);
    setSelection((before) => {
      const next = selectAllSelection(before.model, ids);
      return { model: next.model, picked: next.selected };
    });
  };
  const keySelectAll = (event: KeyboardEvent<HTMLUListElement>) => {
    if (!selecting || !keymapRegistry.matches("wall.selectAll", event.nativeEvent)) return;
    event.preventDefault();
    selectAll();
  };

  return (
    <>
      <div className="pw-artist-directory">
        <div className="pw-artist-toolcard" role="group" aria-label={t("browse.artists")}>
          <label className="k-input pw-artist-filter">
            <Search size={14} strokeWidth={1.75} trigger="none" />
            <input
              type="search"
              value={filter}
              aria-label={t("browse.filterArtists")}
              placeholder={t("browse.filterArtists")}
              spellCheck={false}
              autoComplete="off"
              onChange={(e) => onFilter?.(e.target.value)}
            />
          </label>
          {library === GONE && (
            <button type="button" className="k-btn is-sm" onClick={() => setLibrary("")}>
              <ArrowLeft size={14} strokeWidth={1.75} trigger="parent" />
              {t("browse.allArtists")}
            </button>
          )}
          {library !== GONE && (
            <>
              <Select
                fit
                label={t("browse.filterLibrary")}
                value={library}
                onChange={(value) => {
                  setLibrary(value);
                  stopSelecting();
                }}
                options={[
                  { value: "", label: t("browse.allLibraries") },
                  ...libraries.options.map((o) => ({
                    value: o.value,
                    label: t("browse.inLibrary", { library: o.label, count: count(o.value) }),
                  })),
                ]}
              />
              <Select<Quiet>
                fit
                label={t("browse.filterQuiet")}
                value={quiet}
                onChange={setQuiet}
                options={QUIET.map((d) => ({
                  value: d,
                  label: d === "0" ? t("browse.anyUpdate") : t("browse.quietFor", { count: Number(d) / 30 }),
                }))}
              />
              <Select<Sort>
                fit
                label={t("browse.sortArtists")}
                value={sort}
                onChange={setSort}
                options={[
                  { value: "name", label: t("browse.sortName") },
                  { value: "recent", label: t("browse.sortRecent") },
                  { value: "most", label: t("browse.sortMost") },
                ]}
              />
            </>
          )}
          <span className="k-description pw-artist-count">{t("browse.artistCount", { count: shown.length })}</span>
          <span className="pw-artist-tools-gap" />
          {goneCount > 0 && (
            <button
              type="button"
              className="k-btn is-sm"
              aria-pressed={library === GONE}
              onClick={() => {
                setLibrary(library === GONE ? "" : GONE);
                stopSelecting();
              }}
            >
              <History size={14} strokeWidth={1.75} trigger="parent" />
              {t("browse.goneArtists", { count: goneCount })}
            </button>
          )}
          {library !== GONE &&
            (selecting ? (
              <>
                <button type="button" className="k-btn is-sm" disabled={!live.length} onClick={selectAll}>
                  {t("browse.selectAll", { count: live.length })}
                </button>
                <button type="button" className="k-btn is-sm" onClick={stopSelecting}>
                  {t("browse.stopSelecting")}
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  className="k-btn is-sm"
                  disabled={!live.length}
                  onClick={() => setSelecting(true)}
                >
                  {t("browse.select")}
                </button>
                <button type="button" className="k-btn is-sm" disabled={!status} onClick={() => setDialog("import")}>
                  <UserPlus size={14} strokeWidth={1.75} trigger="parent" />
                  {t("browse.importFollowing")}
                </button>
                <button type="button" className="k-btn is-sm" disabled={!status} onClick={() => setDialog("add")}>
                  <Plus size={14} strokeWidth={1.75} trigger="parent" />
                  {t("browse.addArtist")}
                </button>
              </>
            ))}
        </div>

        {shown.length ? (
          <ul
            className={`pw-artists${selecting ? " is-selecting" : ""}`}
            aria-label={t("browse.artists")}
            onKeyDown={keySelectAll}
            style={{ "--pw-column": `${TARGET}px` } as React.CSSProperties}
          >
            {shown.map((c) => (
              <ArtistCard
                key={c.subscription.id}
                card={c}
                safe={safe}
                selecting={selecting}
                picked={picked.has(c.subscription.id)}
                onPick={(modifiers) => pick(c.subscription.id, modifiers)}
                onOpen={() => onArtist(c.artist)}
                onSettings={onSettings}
              />
            ))}
          </ul>
        ) : !cards.some((c) => !c.gone) && library !== GONE ? (
          <PixivStatus empty={t("browse.noArtists")} />
        ) : filter.trim() ? (
          <PixivStatus empty={t("browse.noMatchingArtists")} />
        ) : (
          <div className="pw-filter-empty">
            <PixivStatus empty={t("browse.noFilteredArtists")} />
            <button
              type="button"
              className="k-btn is-sm"
              onClick={() => {
                setLibrary("");
                setQuiet("0");
              }}
            >
              {t("browse.showAllArtists")}
            </button>
          </div>
        )}
        {goneMatches.length > 0 && (
          <ul className="pw-gone-matches" aria-label={t("browse.goneMatches")}>
            {goneMatches.map((c) => (
              <li key={c.subscription.id}>
                <span>{t("browse.goneArtist", { name: c.artist.name })}</span>
                <ResubscribeButton subscription={c.subscription} />
              </li>
            ))}
          </ul>
        )}
      </div>
      {bulk.dialog}
      {status && dialog === "add" && list && (
        <ArtistDialog
          status={status}
          list={list}
          onClose={() => setDialog(null)}
          onAdded={subs.added}
          onImport={() => setDialog("import")}
        />
      )}
      {status && dialog === "import" && list && (
        <FollowingDialog
          status={status}
          list={list}
          onClose={() => setDialog(null)}
          onBack={() => setDialog("add")}
          onAdded={subs.added}
        />
      )}
    </>
  );
}
