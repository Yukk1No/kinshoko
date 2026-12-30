import {
  ArrowDownToLine,
  Check,
  FolderInput,
  Images,
  LoaderCircle,
  MoreHorizontal,
  RotateCw,
  UserPlus,
  UserRoundCheck,
} from "kubai-icons-react/line";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import type { Artist } from "../bindings/Artist";
import type { PixivWork } from "../bindings/PixivWork";
import { formatMoment } from "../i18n/format";
import { pixivImageSrc } from "../ipc/pixivBrowse";
import { FileInfo, RatingRow } from "../library/FactRows";
import { PictureLook } from "../library/ImageLook";
import { PrimaryTags } from "../library/PrimaryTags";
import { ImageStrip, ManyTitle } from "../library/SharedDetails";
import { SharedTags } from "../library/SharedTags";
import { usePalette } from "../library/usePalette";
import { InspectorDetails, InspectorName, InspectorTags, InspectorTray } from "../shell/InspectorDetails";
import { InspectorLook } from "../shell/InspectorSize";
import { BookmarkHeart, OutsideLink, SourceLink } from "../subscriptions/SourceParts";
import { ReadOnlyTag } from "../tags/TagChip";
import { Menu, MenuItem, MenuPopup } from "../ui/Menu";
import { Tip } from "../ui/Tip";
import { pageTarget, useOpenCollectedContext, workTarget } from "./openCollected";
import { knownPageSizes } from "./pageSizes";
import { collectedPlaces } from "./PixivCardCorners";
import type { Collecting } from "./useCollect";
import { useFeedbackContext } from "./useFeedback";
import { pageCollected, uncollected, type WorkReceipt, type WorkState, workState } from "./workState";

// 订阅页详情面板的内容（#733）：一件作品、托盘里的页、几件作品。
// 排版就是主图库单图与多选的那一套，用的也是同一批部件；这里只换掉业务不同的内容：作者点了去看画师，来源行尾的
// 心形只写 pixiv 收藏，位置行尾的箭头只收进图库，分级是 pixiv 上标的、不能改。备注、文件夹与添加标签属于图库里的图，不出现。
// 不放“收藏 + 收图”组合按钮（组合能力留在卡片角标、查看器、罗盘与右键菜单）。

type Pressed = { currentTarget: Element };
const menuIcon = (Icon: typeof Images) => <Icon size={16} strokeWidth={1.75} trigger="parent" />;
const tagsOf = (work: PixivWork) => work.displayTags ?? work.tags.map((tag) => tag.name);
/** 收图从哪里飞出去：面板自己。 */
const panelOf = (event: Pressed) => event.currentTarget.closest(".pw-inspector");
const panel = () => document.querySelector(".pw-inspector");
/** 原图的文件名，收进图库后也是这个名字；动图没有原图。 */
const fileName = (original: string | null | undefined) => original?.split("/").at(-1);

/** 选中一件作品，或托盘里的一页、几页时共用的状态。 */
function useWork(work: PixivWork, collecting: Collecting) {
  const feedback = useFeedbackContext();
  const receipt = collecting.collected.get(work.id);
  const busy = collecting.busy.has(work.id);
  const collectDisabled = busy || collecting.collectDisabled;
  const bookmarking = feedback?.bookmarkPending(work.id) ?? false;
  return {
    receipt,
    state: workState(work, receipt, feedback?.bookmarked(work) ?? work.bookmarked),
    unreadable: collecting.lookup.unreadable.has(work.id),
    /** 收图记录读到了；没读到之前不说收没收。 */
    known: collecting.lookup.resolved.has(work.id),
    busy,
    collectDisabled,
    bookmarking,
    // 只写 pixiv 收藏时作品也算 `busy`，这时收图不转圈，免得看成顺带收了图。
    collectingNow: busy && !bookmarking,
  };
}

/** 一件作品。 */
export function WorkDetails({
  work,
  collecting,
  onArtist,
}: {
  work: PixivWork;
  collecting: Collecting;
  onArtist?: (artist: Artist) => void;
}) {
  const { t } = useTranslation("subscriptions");
  const openCollected = useOpenCollectedContext();
  const now = useWork(work, collecting);
  const { state, receipt, known, unreadable, collectDisabled } = now;
  const collectable = !state.animation;
  const collectLabel = state.partial
    ? t("browse.collectRest", { count: state.pages - state.collectedPages })
    : t("browse.collect");
  return (
    <Specimen
      work={work}
      collecting={collecting}
      onArtist={onArtist}
      page={0}
      paging={work.pageCount > 1 && t("browse.pages", { count: work.pageCount })}
      menu={
        (collectable || (openCollected && state.held)) && (
          <MoreActions>
            {openCollected && state.held && (
              <MenuItem icon={menuIcon(Images)} onClick={() => openCollected(workTarget(work))}>
                {t("browse.openCollected")}
              </MenuItem>
            )}
            {collectable && (state.allCollected || state.unverified) && (
              <MenuItem
                icon={menuIcon(RotateCw)}
                disabled={collectDisabled}
                onClick={() => collecting.collect(work, { again: true, from: panel() })}
              >
                {t("browse.collectAgain")}
              </MenuItem>
            )}
            {collectable && (
              <MenuItem
                icon={menuIcon(FolderInput)}
                disabled={collectDisabled}
                onClick={() => collecting.collect(work, { choose: true, from: panel() })}
              >
                {t("browse.collectElsewhere")}
              </MenuItem>
            )}
          </MoreActions>
        )
      }
      place={
        <PlaceRow
          acts={
            state.allCollected ? (
              <CollectedMark />
            ) : (
              collectable && (
                <CollectButton
                  label={collectLabel}
                  tip={state.partial ? collectLabel : t("browse.onlyLocal")}
                  disabled={collectDisabled}
                  pending={now.collectingNow}
                  onCollect={(event) => collecting.collect(work, { missing: state.partial, from: panelOf(event) })}
                />
              )
            )
          }
        >
          {state.animation ? (
            <span className="insp-count">{t("browse.animationSkipped")}</span>
          ) : unreadable ? (
            <span className="insp-count">{t("browse.receiptUnavailable")}</span>
          ) : state.held ? (
            <>
              <Places receipt={receipt} />
              <Progress state={state} />
            </>
          ) : (
            known && <span>{t("browse.notCollected")}</span>
          )}
        </PlaceRow>
      }
    />
  );
}

/** 托盘里选中的页（#734）：一页时写这一页；几页时和图库选中几张一样并排放图。收图只收选中的页，心形仍是整件作品的。 */
export function PageDetails({
  work,
  pages,
  collecting,
  onArtist,
}: {
  work: PixivWork;
  pages: number[];
  collecting: Collecting;
  onArtist?: (artist: Artist) => void;
}) {
  const { t } = useTranslation("subscriptions");
  const openCollected = useOpenCollectedContext();
  const now = useWork(work, collecting);
  const { state, receipt, known, unreadable, collectDisabled } = now;
  const single = pages.length === 1;
  const page = pages[0];
  // 旧版多页记录不知道收的是哪几页：页上不说收没收，也不按页跳到图库。
  const done = pages.filter((p) => pageCollected(receipt, work.pages[p].sourcePage)).length;
  const allCollected = done === pages.length;
  const label = single ? t("browse.collectPage") : t("browse.collect");
  const selected = single
    ? t(allCollected ? "browse.pageHeld" : "browse.pageNotHeld")
    : done > 0
      ? t("browse.selectionHeld", { count: done, total: pages.length })
      : t("browse.notCollected");
  return (
    <Specimen
      work={work}
      collecting={collecting}
      onArtist={onArtist}
      whole
      page={single ? page : undefined}
      paging={t("browse.page", { page: work.pages[page].sourcePage + 1, count: state.pages })}
      many={
        !single && (
          <ManyTitle title={t("browse.selectedPages", { count: pages.length })}>
            <ImageStrip items={pages} keyOf={String} srcOf={(p) => pixivImageSrc(work.pages[p]?.preview ?? "")} />
          </ManyTitle>
        )
      }
      menu={
        <MoreActions>
          {openCollected && single && done > 0 && (
            <MenuItem icon={menuIcon(Images)} onClick={() => openCollected(pageTarget(work, page))}>
              {t("browse.openCollected")}
            </MenuItem>
          )}
          {allCollected && (
            <MenuItem
              icon={menuIcon(RotateCw)}
              disabled={collectDisabled}
              onClick={() => collecting.collect(work, { pages, again: true, from: panel() })}
            >
              {t("browse.collectAgain")}
            </MenuItem>
          )}
          <MenuItem
            icon={menuIcon(FolderInput)}
            disabled={collectDisabled}
            onClick={() => collecting.collect(work, { pages, choose: true, from: panel() })}
          >
            {t("browse.collectElsewhere")}
          </MenuItem>
        </MoreActions>
      }
      place={
        <PlaceRow
          acts={
            allCollected ? (
              <CollectedMark />
            ) : (
              <CollectButton
                label={label}
                tip={single ? label : t("browse.onlyLocal")}
                disabled={collectDisabled}
                pending={now.collectingNow}
                onCollect={(event) => collecting.collect(work, { pages, from: panelOf(event) })}
              />
            )
          }
        >
          {unreadable ? (
            <span className="insp-count">{t("browse.receiptUnavailable")}</span>
          ) : state.unverified ? (
            <span>{t("browse.workHeld")}</span>
          ) : (
            (known || state.held) && (
              <>
                <span>{selected}</span>
                {state.held && (
                  <span className="insp-count">
                    {state.allCollected
                      ? t("browse.allHeld")
                      : t("browse.collectedSome", { count: state.collectedPages, total: state.pages })}
                  </span>
                )}
              </>
            )
          )}
        </PlaceRow>
      }
    />
  );
}

/** 主图库单图的那一套排版，填上这件作品的内容。`page` 是看着的那一页；选了几页时没有，名字一栏换成 `many`。 */
function Specimen({
  work,
  page,
  paging,
  many,
  whole = false,
  collecting,
  menu,
  place,
  onArtist,
}: {
  work: PixivWork;
  page?: number;
  paging: string | false;
  many?: ReactNode;
  /** 选中的是页：心形写明是整件作品的。 */
  whole?: boolean;
  collecting: Collecting;
  menu: ReactNode;
  place: ReactNode;
  onArtist?: (artist: Artist) => void;
}) {
  const { t } = useTranslation("subscriptions");
  const feedback = useFeedbackContext();
  const { state, receipt, unreadable, known, busy, bookmarking } = useWork(work, collecting);
  const { artist } = work;
  // pixiv 只给第一页的尺寸：别的页只在托盘量过预览图时写比例，没量过就只写第几页，不借第一页的。
  const size = page === 0 ? work : page === undefined ? undefined : knownPageSizes(work)?.[page];
  const names = tagsOf(work);
  const posted = formatMoment(work.postedAt);
  const fit = JSON.stringify([work, page, !many, state, receipt?.names, unreadable, known, feedback?.expired]);
  return (
    <InspectorDetails fit={fit}>
      <InspectorName
        actions={
          <div className="insp-acts">
            <FollowButton work={work} />
            {menu}
          </div>
        }
      >
        {many}
        <PrimaryTags
          rows={[{ namespace: "artist", tags: [artist] }]}
          chip={({ userId, name }) => (
            <ReadOnlyTag key={userId} primary title={!many} onPress={onArtist && (() => onArtist(artist))}>
              {name}
            </ReadOnlyTag>
          )}
        />
        {many ? <p className="pw-insp-name">{work.title}</p> : <h2 className="pw-insp-name">{work.title}</h2>}
      </InspectorName>
      {page !== undefined && (
        <InspectorLook>
          <WorkLook work={work} page={page} size={size ?? undefined} paging={paging} />
        </InspectorLook>
      )}
      {names.length > 0 && (
        <InspectorTags>
          <ul className="tag-list k-tag-chips">
            {names.map((name) => (
              <ReadOnlyTag key={name}>{name}</ReadOnlyTag>
            ))}
          </ul>
        </InspectorTags>
      )}
      <div className="selection-detail insp-single" aria-busy={busy || bookmarking}>
        <InspectorTray>
          <SourceRow
            work={work}
            whole={whole}
            bookmarked={state.bookmarked}
            busy={busy || bookmarking || (!state.bookmarked && collecting.collectDisabled)}
            onBookmark={() => collecting.collect(work, { bookmark: "only" })}
            onArtist={onArtist}
          />
          {place}
          <RatingRow at={work.postedAt} tip={t("browse.postedAt", { moment: posted })}>
            <WorkRating explicit={work.explicit} />
          </RatingRow>
        </InspectorTray>
        {page !== undefined && (
          <FileInfo
            name={fileName(work.pages[page]?.original)}
            width={page === 0 ? work.width : undefined}
            height={page === 0 ? work.height : undefined}
            date={[t("browse.posted"), posted]}
            links={[work.pageUrl]}
          />
        )}
      </div>
    </InspectorDetails>
  );
}

/** 尺寸与一笔色卡：颜色从墙上或托盘里已经显示着的那张预览图读，不另外取大图。 */
function WorkLook({
  work,
  page,
  size,
  paging,
}: {
  work: PixivWork;
  page: number;
  size?: { width: number; height: number };
  paging: string | false;
}) {
  const palette = usePalette(work.pages[page]?.preview ?? "", pixivImageSrc);
  return (
    <PictureLook
      key={`${work.id}:${page}`}
      imageId={`${work.id}:${page}`}
      width={size?.width}
      height={size?.height}
      estimated={page > 0}
      palette={palette}
      paging={paging}
    />
  );
}

/** 来源一行，写法同图库里来自 pixiv 的图。已经在订阅页里看着这件作品，“pixiv 作品”不再是去处。 */
function SourceRow({
  work,
  whole,
  bookmarked,
  busy,
  onBookmark,
  onArtist,
}: {
  work: PixivWork;
  whole: boolean;
  bookmarked: boolean;
  busy: boolean;
  onBookmark: () => void;
  onArtist?: (artist: Artist) => void;
}) {
  const { t } = useTranslation(["subscriptions", "inspector"]);
  const feedback = useFeedbackContext();
  const pending = feedback?.bookmarkPending(work.id) ?? false;
  const action = bookmarked ? t("browse.unbookmark") : t("browse.bookmark");
  const label = whole ? t("browse.wholeBookmark", { action }) : action;
  return (
    <>
      <dt>{t("inspector:links.title")}</dt>
      <dd className="insp-source">
        <span>{t("inspector:links.work")}</span>
        {onArtist && (
          <SourceLink tip={t("browse.viewArtist")} onClick={() => onArtist(work.artist)}>
            {t("inspector:artistJump.label")}
          </SourceLink>
        )}
        {!feedback && bookmarked && <span className="insp-count">{t("browse.favorited")}</span>}
        <span className="insp-source-acts">
          {feedback && !feedback.expired && (
            <BookmarkHeart
              on={bookmarked}
              label={label}
              tip={whole || bookmarked ? label : t("browse.onlyBookmark")}
              disabled={busy}
              aria-busy={pending}
              onClick={(event) => {
                if (event.detail > 1) return;
                if (bookmarked) void feedback.unbookmark(work);
                else onBookmark();
              }}
            >
              {pending && <Writing size={10} />}
            </BookmarkHeart>
          )}
          <OutsideLink url={work.pageUrl} label={t("browse.openOnPixiv")} />
        </span>
        {feedback?.expired && (
          <div className="insp-source-problem">
            <span role="status">{t("reason.loginExpired")}</span>
          </div>
        )}
      </dd>
    </>
  );
}

/** 位置一行：收在哪个图库、收了几页，行尾是只收进图库的动作；收齐后原处换成勾。 */
function PlaceRow({ acts, children }: { acts: ReactNode; children: ReactNode }) {
  const { t } = useTranslation("inspector");
  return (
    <>
      <dt>{t("folders.place")}</dt>
      <dd className="insp-source pw-insp-place">
        <div role="status">{children}</div>
        {acts && <span className="insp-source-acts">{acts}</span>}
      </dd>
    </>
  );
}

function Places({ receipt }: { receipt: WorkReceipt | undefined }) {
  const { t } = useTranslation("subscriptions");
  const places = collectedPlaces(t, receipt);
  return (
    places && (
      <span role="group" aria-label={t("browse.places")}>
        {places}
      </span>
    )
  );
}

/** 收了几页；收齐了由行尾的勾说，旧版多页记录只知道收过。 */
function Progress({ state }: { state: WorkState }) {
  const { t } = useTranslation("subscriptions");
  if (state.allCollected) return null;
  return (
    <span className="insp-count">
      {state.unverified
        ? t("browse.collected")
        : t("browse.collectedSome", { count: state.collectedPages, total: state.pages })}
    </span>
  );
}

function CollectedMark() {
  const { t } = useTranslation("subscriptions");
  return (
    <span className="pw-insp-done">
      <Check size={14} strokeWidth={2} aria-hidden="true" trigger="none" />
      <span className="sr-only">{t("browse.collected")}</span>
    </span>
  );
}

function CollectButton({
  label,
  tip,
  disabled,
  pending,
  onCollect,
}: {
  label: string;
  tip: string;
  disabled: boolean;
  /** 正在收图。 */
  pending: boolean;
  onCollect: (event: Pressed) => void;
}) {
  return (
    <Tip label={tip} align="end">
      <button
        type="button"
        className="k-icon-btn is-sm"
        data-kubai-trigger
        aria-label={label}
        aria-busy={pending}
        disabled={disabled}
        onClick={(event) => {
          if (event.detail < 2) onCollect(event);
        }}
      >
        {pending ? <Writing /> : <ArrowDownToLine size={14} strokeWidth={1.75} trigger="parent" />}
      </button>
    </Tip>
  );
}

/** pixiv 上投稿时标的分级，三档里 R-18 与 R-18G 在这里都写 R-18；只读，和图库里 AI 判的、画师改的不是一回事。 */
function WorkRating({ explicit }: { explicit: boolean }) {
  const { t } = useTranslation("subscriptions");
  return (
    <Tip label={t("browse.ratingTip")}>
      <span>{t(explicit ? "browse.ratingExplicit" : "browse.ratingGeneral")}</span>
    </Tip>
  );
}

function FollowButton({ work }: { work: PixivWork }) {
  const { t } = useTranslation("subscriptions");
  const feedback = useFeedbackContext();
  if (!feedback) return null;
  const following = feedback.followed(work.artist.userId) ?? work.followed;
  const pending = feedback.followPending(work.artist.userId);
  const writing = pending && !feedback.expired;
  const Icon = following ? UserRoundCheck : UserPlus;
  return (
    <Tip label={following ? t("browse.unfollowArtist") : t("browse.follow")}>
      <button
        type="button"
        className="k-icon-btn"
        data-kubai-trigger
        aria-label={following ? t("browse.followed") : t("browse.follow")}
        aria-pressed={following}
        disabled={pending}
        aria-busy={writing}
        onClick={(event) => {
          if (event.detail < 2) void feedback.setFollow(work.artist, !following);
        }}
      >
        <Icon size={16} strokeWidth={1.75} trigger="parent" />
        {writing && <Writing size={10} />}
      </button>
    </Tip>
  );
}

function MoreActions({ children }: { children: ReactNode }) {
  const { t } = useTranslation("subscriptions");
  return (
    <Menu.Root>
      <Tip label={t("browse.moreActions")}>
        <Menu.Trigger className="k-icon-btn" data-kubai-trigger aria-label={t("browse.moreActions")}>
          <MoreHorizontal size={16} strokeWidth={1.75} trigger="parent" />
        </Menu.Trigger>
      </Tip>
      <MenuPopup label={t("browse.moreActions")} align="end" width={220}>
        {children}
      </MenuPopup>
    </Menu.Root>
  );
}

function Writing({ size = 14 }: { size?: number }) {
  return (
    <span className="pw-insp-writing" aria-hidden="true">
      <LoaderCircle className="k-spinner" size={size} strokeWidth={2} trigger="none" />
    </span>
  );
}

/** 选了几件：排法同图库选中几张。共同的标签只读；收图只收还没收的，不写 pixiv 收藏。 */
export function ManyDetails({
  works,
  pagesByWork,
  collecting,
}: {
  pagesByWork?: ReadonlyMap<string, number[]>;
  works: PixivWork[];
  collecting: Collecting;
}) {
  const { t } = useTranslation(["subscriptions", "inspector"]);
  const states = works.map((work) => workState(work, collecting.collected.get(work.id)));
  const held = states.filter((state) => state.allCollected).length;
  const { resolved, unreadable } = collecting.lookup;
  const [first, ...others] = works.map(tagsOf);
  const shared = first.filter((name) => others.every((names) => names.includes(name)));
  const explicit = works.filter((work) => work.explicit).length;
  return (
    <InspectorDetails fit={JSON.stringify([works.map((work) => work.id), held])}>
      <InspectorName>
        <ManyTitle title={t("browse.selectedWorks", { count: works.length })}>
          <ImageStrip
            items={works}
            keyOf={(work) => work.id}
            srcOf={(work) => pixivImageSrc(work.pages[0]?.preview ?? "")}
          />
        </ManyTitle>
      </InspectorName>
      <InspectorTags>
        <SharedTags
          tags={shared}
          named={false}
          title={t("browse.sharedTags")}
          empty={t("browse.noSharedTags")}
          chip={(name) => <ReadOnlyTag key={name}>{name}</ReadOnlyTag>}
        />
      </InspectorTags>
      <InspectorTray>
        <PlaceRow
          acts={
            <>
              <Tip label={t("browse.collectElsewhere")}>
                <button
                  type="button"
                  className="k-icon-btn is-sm"
                  data-kubai-trigger
                  aria-label={t("browse.collectElsewhere")}
                  disabled={collecting.batchDisabled}
                  onClick={() => collecting.collectMany(works, "collect", { pagesByWork, choose: true })}
                >
                  <FolderInput size={14} strokeWidth={1.75} trigger="parent" />
                </button>
              </Tip>
              {states.some(uncollected) && (
                <CollectButton
                  label={t("browse.collect")}
                  tip={t("browse.onlyLocal")}
                  disabled={collecting.batchDisabled}
                  pending={false}
                  onCollect={() => collecting.collectMany(works, "collect", { pagesByWork })}
                />
              )}
            </>
          }
        >
          {works.some((work) => unreadable.has(work.id)) ? (
            <span className="insp-count">{t("browse.receiptUnavailable")}</span>
          ) : (
            works.every((work) => resolved.has(work.id)) && (
              <span>
                {states.every((state) => !state.held)
                  ? t("browse.notCollected")
                  : held === works.length
                    ? t("browse.allHeld")
                    : t("browse.worksHeld", { count: held, total: works.length })}
              </span>
            )
          )}
        </PlaceRow>
        <dt>{t("inspector:rating.title")}</dt>
        <dd>
          {explicit === 0 || explicit === works.length ? (
            <WorkRating explicit={explicit > 0} />
          ) : (
            t("inspector:rating.mixed")
          )}
        </dd>
      </InspectorTray>
    </InspectorDetails>
  );
}
