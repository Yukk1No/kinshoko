import { ArrowDownToLine, Check, FolderInput, Heart, HeartOff, PanelRightClose, RotateCw } from "lucide-react";
import { ExternalLink, MoreHorizontal } from "kubai-icons-react/line";
import { type CSSProperties, createContext, type ReactNode, useCallback, useContext, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import type { Artist } from "../bindings/Artist";
import type { PixivWork } from "../bindings/PixivWork";
import { pixivImageSrc } from "../ipc/pixivBrowse";
import { InspectorResizer, useInspectorWidth } from "../shell/InspectorResizer";
import { fitPanes, useWidth } from "../shell/paneFit";
import { type PanelSlide, usePanelSlide } from "../shell/usePanelSlide";
import { Menu, MenuItem, MenuPopup } from "../ui/Menu";
import { Tip } from "../ui/Tip";
import { WinCtrls } from "../ui/WinCtrls";
import { InspectorEmpty } from "../workspace/InspectorEmpty";
import { useInspectorShortcut } from "../workspace/useInspectorShortcut";
import { FollowButton } from "./FollowButton";
import type { Collecting } from "./useCollect";
import { useFeedbackContext } from "./useFeedback";
import { heartAction, workState } from "./workState";

/** 详情面板的开合与宽度：与图片页共用同一份设置（只由画师亲手开合，选中作品不会打开它）。 */
export type InspectorControl = {
  shown: boolean;
  onShown: (open: boolean) => void;
  width?: number;
  onWidth: (width: number) => void;
  /** 订阅页正在淡出：I 键交给图片页。 */
  disabled?: boolean;
};

/**
 * 眼下这面墙选中的作品，从详情面板打开大图的入口，以及点画师名去哪（画师页自己的墙上没有，画师名不可点）。
 */
export type InspectorReport = {
  works: PixivWork[];
  /** 选中的是托盘里同一件作品的这几页（#734，从 0 起）；选中作品时为空。 */
  pages?: number[] | null;
  open: (work: PixivWork, page?: number) => void;
  onArtist?: (artist: Artist) => void;
};

type InspectorContextValue = {
  open: boolean;
  toggle: () => void;
  /** 面板开合时墙按终点宽度排；拖动边缘时墙不逐帧重排。 */
  settle: PanelSlide | null;
  holdReflow: boolean;
  /** 墙报告自己的选择；`null` 表示这面墙不再提供（卸载了）。 */
  report: (owner: object, report: InspectorReport | null) => void;
};

const InspectorContext = createContext<InspectorContextValue | null>(null);

export function usePixivInspectorContext(): InspectorContextValue | null {
  return useContext(InspectorContext);
}

/**
 * 这面墙是不是画师眼下看着的那一面：新作与推荐那面墙换到别的去处时还挂着，只是藏起来，这时它的选择不进详情面板。
 */
export const WallActiveContext = createContext(true);

const menuIcon = (Icon: typeof Heart) => <Icon size={16} strokeWidth={1.75} />;

const NO_REPORT: InspectorReport = { works: [], open: () => {} };

/**
 * 订阅页的详情面板（#733）：开合、宽度、I 键与图片页同一套规则；内容是眼下这面墙选中的 pixiv 作品。
 * `frame` 把页面主区与面板并排放（面板是主区旁边的另一张纸）；不给时两者直接相邻。
 */
export function PixivInspectorProvider({
  control,
  collecting,
  frame,
  children,
}: {
  control?: InspectorControl;
  collecting: Collecting;
  frame?: (page: ReactNode, panel: ReactNode) => ReactNode;
  children: ReactNode;
}) {
  const { t } = useTranslation(["subscriptions", "workspace"]);
  // 单独渲染订阅页（单测）时没有共用设置，开合与宽度只记在这里。
  const [localShown, setLocalShown] = useState(false);
  const [localWidth, setLocalWidth] = useState<number | undefined>(undefined);
  const shown = control ? control.shown : localShown;
  const onShown = control ? control.onShown : setLocalShown;
  const savedWidth = control ? control.width : localWidth;
  const onWidth = control ? control.onWidth : setLocalWidth;

  const [element, setElement] = useState<HTMLElement | null>(null);
  const [draggedWidth, setDraggedWidth] = useState<number | null>(null);
  const bodyWidth = useWidth(element?.parentElement ?? null);
  const panelWidth = useInspectorWidth(draggedWidth ?? savedWidth);
  // 窄窗口里面板让位，主区不低于 300；保存的宽度不变。订阅页没有侧栏。
  const shownWidth = fitPanes(bodyWidth, panelWidth, false).inspector;
  const settle = usePanelSlide([{ element, finalWidth: shown ? shownWidth : 0 }]);

  const [current, setCurrent] = useState<{ owner: object; report: InspectorReport } | null>(null);
  const report = useCallback((owner: object, next: InspectorReport | null) => {
    setCurrent((prev) => (next ? { owner, report: next } : prev?.owner === owner ? null : prev));
  }, []);
  const toggle = useCallback(() => onShown(!shown), [onShown, shown]);
  useInspectorShortcut(toggle, control?.disabled ?? false);

  const value = useMemo<InspectorContextValue>(
    () => ({ open: shown, toggle, settle, holdReflow: draggedWidth !== null, report }),
    [shown, toggle, settle, draggedWidth, report],
  );
  const { works, pages, open, onArtist } = current?.report ?? NO_REPORT;

  const panel = (
    <aside
      ref={setElement}
      className="inspector pw-inspector"
      aria-label={t("workspace:inspector.label")}
      data-collapsed={!shown}
      data-resizing={draggedWidth !== null}
      aria-hidden={!shown}
      inert={!shown}
      // 宽度写在面板自己身上：图片页的详情面板还挂着，把宽度写在 :root 上。
      style={{ "--inspector-width": `${shownWidth}px` } as CSSProperties}
    >
      <InspectorResizer
        width={panelWidth}
        onResize={(width, done) => {
          if (!done) {
            setDraggedWidth(width);
            return;
          }
          setDraggedWidth(null);
          onWidth(width);
        }}
      />
      <header className="insp-head" data-tauri-drag-region>
        <Tip label={t("workspace:inspector.collapse")}>
          <button
            type="button"
            className="k-icon-btn"
            aria-label={t("workspace:inspector.collapse")}
            onClick={() => onShown(false)}
          >
            <PanelRightClose size={16} aria-hidden="true" />
          </button>
        </Tip>
        <span className="insp-title">{t("workspace:inspector.title")}</span>
        {shown && <WinCtrls />}
      </header>
      <div className="insp-body">
        {shown &&
          (works.length === 0 ? (
            <InspectorEmpty />
          ) : works.length === 1 && pages?.length ? (
            <PageDetails
              key={`${works[0].id}:${pages.join(",")}`}
              work={works[0]}
              pages={pages}
              collecting={collecting}
              onOpen={open}
            />
          ) : works.length === 1 ? (
            <WorkDetails key={works[0].id} work={works[0]} collecting={collecting} onArtist={onArtist} onOpen={open} />
          ) : (
            <ManyDetails works={works} collecting={collecting} />
          ))}
      </div>
    </aside>
  );

  return (
    <InspectorContext value={value}>
      {frame ? (
        frame(children, panel)
      ) : (
        <>
          {children}
          {panel}
        </>
      )}
    </InspectorContext>
  );
}

/** 一件作品：缩略图、标题、画师、页数、标签，图库与 pixiv 收藏两种状态，以及收藏、收图与打开的操作。 */
function WorkDetails({
  work,
  collecting,
  onArtist,
  onOpen,
}: {
  work: PixivWork;
  collecting: Collecting;
  onArtist?: (artist: Artist) => void;
  onOpen: (work: PixivWork) => void;
}) {
  const { t } = useTranslation("subscriptions");
  const feedback = useFeedbackContext();
  const state = workState(work, collecting.collected.get(work.id), feedback?.bookmarked(work) ?? work.bookmarked);
  const following = feedback ? (feedback.followed(work.artist.userId) ?? work.followed) : null;
  const busy = collecting.busy.has(work.id);
  const bookmarking = feedback?.bookmarkPending(work.id) ?? false;
  const src = pixivImageSrc(work.pages[0]?.preview ?? "");
  const from = (e: { currentTarget: Element }) => e.currentTarget.closest(".pw-inspector");
  const panel = () => document.querySelector(".pw-inspector");
  const collectable = !state.animation;
  // 唯一的实底按钮（#736）：没收藏时是心形动作（收藏，或图已收齐时只在 pixiv 收藏），已收藏但还有页没收时是收进图库。
  const heart = heartAction(state, !!feedback);
  const primary = heart ?? (collectable && !state.allCollected ? "collect" : null);
  return (
    <div className="pw-insp">
      <button type="button" className="pw-insp-preview" aria-label={t("browse.viewFull")} onClick={() => onOpen(work)}>
        {src && <img src={src} alt="" draggable={false} />}
      </button>
      <div className="pw-insp-head">
        <h2 className="k-title pw-insp-title">{work.title}</h2>
        <div className="pw-insp-artist">
          {onArtist ? (
            <button type="button" className="pw-insp-link" onClick={() => onArtist(work.artist)}>
              {work.artist.name}
            </button>
          ) : (
            <span>{work.artist.name}</span>
          )}
          {feedback && following !== null && (
            <FollowButton
              quiet
              userId={work.artist.userId}
              followed={following}
              busy={feedback.followPending(work.artist.userId)}
              onToggle={() => void feedback.setFollow(work.artist, !following)}
            />
          )}
        </div>
        <p className="insp-file-meta pw-insp-meta">
          {work.width > 0 && work.height > 0 && (
            <span>
              {work.width} × {work.height}
            </span>
          )}
          {state.pages > 1 && <span>{t("browse.pages", { count: state.pages })}</span>}
        </p>
      </div>
      <dl className="pw-insp-state">
        <div>
          <dt className="k-section-label">{t("browse.libraryState")}</dt>
          <dd data-on={state.collectedPages > 0 || undefined}>
            {state.animation ? (
              t("browse.animationSkipped")
            ) : busy ? (
              t("browse.collecting")
            ) : state.collectedPages > 0 ? (
              <>
                <Check size={14} aria-hidden="true" />
                {state.allCollected
                  ? t("browse.collected")
                  : t("browse.collectedSome", { count: state.collectedPages, total: state.pages })}
              </>
            ) : (
              t("browse.notCollected")
            )}
          </dd>
        </div>
        <div>
          <dt className="k-section-label">{t("browse.pixivState")}</dt>
          <dd data-on={state.bookmarked || undefined}>
            {state.bookmarked && <Heart size={14} fill="currentColor" aria-hidden="true" />}
            {state.bookmarked ? t("browse.favorited") : t("browse.notBookmarked")}
          </dd>
        </div>
      </dl>
      {/* 一个实底主操作，旁边是安静的在 pixiv 打开；其余收图方式与取消收藏收在菜单里。 */}
      <div className="pw-insp-actions">
        {primary === "favorite" && (
          <button
            type="button"
            className="k-btn is-primary"
            disabled={busy || bookmarking}
            onClick={(e) => collecting.collect(work, { bookmark: true, from: from(e) })}
          >
            {t("browse.favorite")}
          </button>
        )}
        {primary === "bookmark" && feedback && (
          <button
            type="button"
            className="k-btn is-primary"
            disabled={busy || bookmarking}
            onClick={() => void feedback.setBookmark(work, true)}
          >
            {t("browse.bookmark")}
          </button>
        )}
        {primary === "collect" && (
          <button
            type="button"
            className="k-btn is-primary"
            disabled={busy}
            onClick={(e) => collecting.collect(work, { from: from(e) })}
          >
            {t("browse.collect")}
          </button>
        )}
        <Tip label={t("browse.openOnPixiv")}>
          <a
            className="k-icon-btn"
            data-kubai-trigger
            href={work.pageUrl}
            target="_blank"
            rel="noreferrer"
            aria-label={t("browse.openOnPixiv")}
          >
            <ExternalLink size={16} strokeWidth={1.75} trigger="parent" />
          </a>
        </Tip>
        {(collectable || (feedback && state.bookmarked)) && (
          <Menu.Root>
            <Menu.Trigger className="k-icon-btn" data-kubai-trigger aria-label={t("browse.moreActions")}>
              <MoreHorizontal size={16} strokeWidth={1.75} trigger="parent" />
            </Menu.Trigger>
            <MenuPopup label={t("browse.moreActions")} align="end" width={220}>
              {collectable && !state.allCollected && primary !== "collect" && (
                <MenuItem
                  icon={menuIcon(ArrowDownToLine)}
                  disabled={busy}
                  onClick={() => collecting.collect(work, { from: panel() })}
                >
                  {t("browse.collect")}
                </MenuItem>
              )}
              {collectable && state.allCollected && (
                <MenuItem
                  icon={menuIcon(RotateCw)}
                  disabled={busy}
                  onClick={() => collecting.collect(work, { again: true, from: panel() })}
                >
                  {t("browse.collectAgain")}
                </MenuItem>
              )}
              {collectable && (
                <MenuItem
                  icon={menuIcon(FolderInput)}
                  disabled={busy}
                  onClick={() => collecting.collect(work, { choose: true, from: panel() })}
                >
                  {t("browse.collectElsewhere")}
                </MenuItem>
              )}
              {feedback && state.bookmarked && (
                <MenuItem
                  icon={menuIcon(HeartOff)}
                  disabled={bookmarking}
                  onClick={() => void feedback.setBookmark(work, false)}
                >
                  {t("browse.unbookmark")}
                </MenuItem>
              )}
            </MenuPopup>
          </Menu.Root>
        )}
      </div>
      {work.tags.length > 0 && (
        <section className="insp-sec" aria-label={t("browse.tags")}>
          <h4>{t("browse.tags")}</h4>
          <ul className="insp-chips">
            {work.tags.map((tag) => (
              <li key={tag} className="insp-chip">
                {tag}
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

/**
 * 托盘里选中的页（#734）：一页时是这一页的缩略图、页序与是否已收；几页时是页数。整件作品已收几页写在旁边。
 * 页上只收图，不写 pixiv 收藏：pixiv 收藏是整件作品的事，在这一摞上做。
 */
function PageDetails({
  work,
  pages,
  collecting,
  onOpen,
}: {
  work: PixivWork;
  pages: number[];
  collecting: Collecting;
  onOpen: (work: PixivWork, page?: number) => void;
}) {
  const { t } = useTranslation("subscriptions");
  const collected = collecting.collected.get(work.id);
  const state = workState(work, collected);
  const busy = collecting.busy.has(work.id);
  const single = pages.length === 1;
  const page = pages[0];
  const done = pages.filter((p) => collected?.has(p)).length;
  const allCollected = done === pages.length;
  const src = pixivImageSrc(work.pages[page]?.preview ?? "");
  const from = (e: { currentTarget: Element }) => e.currentTarget.closest(".pw-inspector");
  const panel = () => document.querySelector(".pw-inspector");
  return (
    <div className="pw-insp">
      {single && (
        <button
          type="button"
          className="pw-insp-preview"
          aria-label={t("browse.viewFull")}
          onClick={() => onOpen(work, page)}
        >
          {src && <img src={src} alt="" draggable={false} />}
        </button>
      )}
      <div className="pw-insp-head">
        <h2 className="k-title pw-insp-title">
          {single
            ? t("browse.page", { page: page + 1, count: state.pages })
            : t("browse.selectedPages", { count: pages.length })}
        </h2>
        <p className="insp-file-meta pw-insp-meta">
          <span>{work.title}</span>
        </p>
      </div>
      <dl className="pw-insp-state">
        <div>
          <dt className="k-section-label">{single ? t("browse.thisPage") : t("browse.libraryState")}</dt>
          <dd data-on={done > 0 || undefined}>
            {busy ? (
              t("browse.collecting")
            ) : done > 0 ? (
              <>
                <Check size={14} aria-hidden="true" />
                {allCollected ? t("browse.collected") : t("browse.collectedSome", { count: done, total: pages.length })}
              </>
            ) : (
              t("browse.notCollected")
            )}
          </dd>
        </div>
        <div>
          <dt className="k-section-label">{t("browse.wholeWork")}</dt>
          <dd data-on={state.collectedPages > 0 || undefined}>
            {state.allCollected
              ? t("browse.collected")
              : state.collectedPages > 0
                ? t("browse.collectedSome", { count: state.collectedPages, total: state.pages })
                : t("browse.notCollected")}
          </dd>
        </div>
      </dl>
      <div className="pw-insp-actions">
        {!allCollected && (
          <button
            type="button"
            className="k-btn is-primary"
            disabled={busy}
            onClick={(e) => collecting.collect(work, { pages, from: from(e) })}
          >
            {single ? t("browse.collectPage") : t("browse.collect")}
          </button>
        )}
        <a className="k-btn" href={work.pageUrl} target="_blank" rel="noreferrer">
          {t("browse.openOnPixiv")}
        </a>
        <Menu.Root>
          <Menu.Trigger className="k-icon-btn" aria-label={t("browse.moreActions")}>
            <MoreHorizontal size={16} aria-hidden="true" />
          </Menu.Trigger>
          <MenuPopup label={t("browse.moreActions")} align="end" width={220}>
            {allCollected && (
              <MenuItem
                icon={menuIcon(RotateCw)}
                disabled={busy}
                onClick={() => collecting.collect(work, { pages, again: true, from: panel() })}
              >
                {t("browse.collectAgain")}
              </MenuItem>
            )}
            <MenuItem
              icon={menuIcon(FolderInput)}
              disabled={busy}
              onClick={() => collecting.collect(work, { pages, choose: true, from: panel() })}
            >
              {t("browse.collectElsewhere")}
            </MenuItem>
          </MenuPopup>
        </Menu.Root>
      </div>
    </div>
  );
}

/** 选了几件：张数与两种批量处理。 */
function ManyDetails({ works, collecting }: { works: PixivWork[]; collecting: Collecting }) {
  const { t } = useTranslation("subscriptions");
  return (
    <div className="pw-insp">
      <p className="k-title pw-insp-title">{t("browse.selectedWorks", { count: works.length })}</p>
      <div className="pw-insp-actions">
        <button
          type="button"
          className="k-btn is-primary"
          disabled={collecting.batching}
          onClick={() => collecting.collectMany(works, "favorite")}
        >
          {t("browse.favorite")}
        </button>
        <button
          type="button"
          className="k-btn is-quiet"
          disabled={collecting.batching}
          onClick={() => collecting.collectMany(works, "collect")}
        >
          {t("browse.collect")}
        </button>
      </div>
    </div>
  );
}
