import { Popover } from "@base-ui/react/popover";
import {
  ChevronDown,
  LayoutGrid,
  List,
  LoaderCircle,
  Plus,
  RotateCw,
  Search as SearchIcon,
  Sliders,
  XSmall,
} from "kubai-icons-react/line";
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";
import { useUiLang } from "../../i18n";
import type { DirectorySync } from "../../bindings/DirectorySync";
import { isErrorCode } from "../../ipc/commandError";
import { ScrollArea } from "../../ui/ScrollArea";
import { Segmented } from "../../ui/Segmented";
import { Select } from "../../ui/Select";
import { WarnIcon } from "../../ui/WarnIcon";
import type { ArtistDirectoryView, DirectoryRelation, DirectorySort } from "../useArtistDirectoryView";
import { useLibraryRows } from "./libraries";
import type { TopFit } from "./CompassTop";

export type DirectoryTopControls = {
  view: ArtistDirectoryView;
  sync: DirectorySync | null;
  onSyncFull: () => void;
  onCancelSync: () => void;
  onAdd: () => void;
};

const Sep = () => <span className="pw-top-sep" aria-hidden="true" />;

/** 左端条自己的可用宽。`.pw-top-left` 本身随内容 shrink-to-fit，直接量它会越看越小；按外框与角岛算样式表里的 max-width。 */
function useOwnWidth() {
  const ref = useRef<HTMLDivElement | null>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = ref.current;
    const page = el?.closest<HTMLElement>(".pw-page");
    if (!el || !page) return;
    const corner = () => page.querySelector<HTMLElement>(".pw-corner-island:not([data-away])");
    const measure = () => {
      const island = corner();
      setWidth(page.clientWidth - (island ? island.offsetWidth + 8 : 0) - 24);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(page);
    if (corner()) observer.observe(corner() as HTMLElement);
    return () => observer.disconnect();
  }, []);
  return { ref, width };
}

function relationOptions(view: ArtistDirectoryView, t: TFunction<"subscriptions", undefined>) {
  return [
    { value: "all" as const, label: t("browse.allDirectory", { count: view.counts.all }) },
    { value: "subscribed" as const, label: t("browse.subscribedOnly", { count: view.counts.subscribed }) },
    { value: "unsubscribed" as const, label: t("browse.unsubscribedOnly", { count: view.counts.unsubscribed }) },
  ];
}

function SearchInput({ view }: { view: ArtistDirectoryView }) {
  const { t } = useTranslation("subscriptions");
  return (
    <label className="pw-dir-searchbox">
      <SearchIcon size={15} strokeWidth={1.75} trigger="none" aria-hidden="true" />
      <input
        type="search"
        className="pw-dir-search"
        value={view.search}
        onChange={(event) => view.setSearch(event.target.value)}
        placeholder={t("browse.filterArtists")}
        aria-label={t("browse.filterArtists")}
      />
    </label>
  );
}

function FilterSelects({ view }: { view: ArtistDirectoryView }) {
  const { t } = useTranslation("subscriptions");
  const { rows } = useLibraryRows(view.library || null);
  const libraryOptions = [
    { value: "", label: t("browse.allLibraries") },
    ...rows.filter((row) => !row.missing).map((row) => ({ value: row.id, label: row.name })),
  ];
  const quietOptions = [
    { value: "0", label: t("browse.anyUpdate") },
    { value: "1", label: t("browse.quietFor", { count: 1 }) },
    { value: "3", label: t("browse.quietFor", { count: 3 }) },
    { value: "6", label: t("browse.quietFor", { count: 6 }) },
    { value: "12", label: t("browse.quietFor", { count: 12 }) },
  ];
  const sortOptions: { value: DirectorySort; label: string }[] = [
    { value: "name", label: t("browse.sortName") },
    { value: "recent", label: t("browse.sortRecent") },
    { value: "most", label: t("browse.sortMost") },
  ];
  return (
    <>
      <Select
        value={view.library}
        options={libraryOptions}
        onChange={view.setLibrary}
        label={t("browse.filterLibrary")}
        fit
      />
      <Select value={view.quiet} options={quietOptions} onChange={view.setQuiet} label={t("browse.filterQuiet")} fit />
      <Select<DirectorySort>
        value={view.sort}
        options={sortOptions}
        onChange={view.setSort}
        label={t("browse.sortArtists")}
        fit
      />
    </>
  );
}

/** 网格 / 列表：岛里沿用岛的分段；收进浮层后落在纸面上，用纸面分段。 */
function ModeSwitch({ view, paper }: { view: ArtistDirectoryView; paper?: boolean }) {
  const { t } = useTranslation("subscriptions");
  return (
    <Segmented
      paper={paper}
      className="pw-dir-mode"
      label={t("browse.directoryViewMode")}
      value={view.mode}
      onChange={view.setMode}
      options={[
        {
          value: "grid",
          label: null,
          icon: <LayoutGrid size={15} strokeWidth={1.75} trigger="none" />,
          ariaLabel: t("browse.gridView"),
        },
        {
          value: "list",
          label: null,
          icon: <List size={15} strokeWidth={1.75} trigger="none" />,
          ariaLabel: t("browse.listView"),
        },
      ]}
    />
  );
}

function ChooseAdd({ directory }: { directory: DirectoryTopControls }) {
  const { t } = useTranslation("subscriptions");
  const { view } = directory;
  return (
    <>
      <button
        type="button"
        className="pw-top-btn"
        aria-pressed={view.selecting}
        onClick={() => view.setSelecting(!view.selecting)}
      >
        <span className="pw-top-text">{view.selecting ? t("browse.stopSelecting") : t("browse.select")}</span>
      </button>
      <button type="button" className="pw-top-btn" aria-label={t("browse.addArtist")} onClick={directory.onAdd}>
        <Plus size={15} strokeWidth={1.75} trigger="parent" />
        <span className="pw-top-text">{t("browse.addArtist")}</span>
      </button>
    </>
  );
}

function SyncState({ directory, compact = false }: { directory: DirectoryTopControls; compact?: boolean }) {
  const { t } = useTranslation("subscriptions");
  const running = directory.sync?.running ?? null;
  const error = directory.sync?.error ?? null;
  if (running) {
    const text = t("browse.directoryReading", { count: running.artists });
    return (
      <span
        className="pw-dir-sync k-description"
        data-state="running"
        title={compact ? text : undefined}
        aria-label={text}
      >
        <LoaderCircle size={13} strokeWidth={2} className="k-spinner" trigger="none" />
        {!compact && <span>{text}</span>}
        <button type="button" aria-label={t("browse.cancelSync")} onClick={directory.onCancelSync} data-kubai-trigger>
          <XSmall size={12} strokeWidth={2} trigger="parent" />
        </button>
      </span>
    );
  }
  if (error) {
    const cancelled = isErrorCode(error, "subscriptionSource") && error.reason.code === "cancelled";
    if (cancelled) {
      const text = t("browse.directorySyncCancelled");
      return (
        <span className="pw-dir-sync" data-state="cancelled" title={compact ? text : undefined}>
          {!compact && <span>{text}</span>}
          <button type="button" aria-label={compact ? text : undefined} onClick={directory.onSyncFull}>
            {compact ? (
              <RotateCw size={13} strokeWidth={1.75} aria-hidden="true" trigger="none" />
            ) : (
              t("browse.retrySync")
            )}
          </button>
        </span>
      );
    }
    return (
      <span
        className="pw-dir-sync is-warn"
        data-state="error"
        title={compact ? t("browse.directoryReadFailed") : undefined}
      >
        <WarnIcon />
        {!compact && <span>{t("browse.directoryReadFailed")}</span>}
        <button type="button" onClick={directory.onSyncFull}>
          {t("browse.retrySync")}
        </button>
      </span>
    );
  }
  const text = directory.sync?.complete ? t("browse.directorySynced") : t("browse.directoryNotSynced");
  return (
    <button
      type="button"
      className="pw-dir-sync k-description"
      data-state="idle"
      title={compact ? text : undefined}
      aria-label={text}
      onClick={directory.onSyncFull}
    >
      {!compact && text}
      {compact && <RotateCw size={13} strokeWidth={1.75} aria-hidden="true" trigger="none" />}
    </button>
  );
}

/** 顶行收起后的浮层内容：窗口矮到放不下时在滚动区里滚，浮层只做外框。 */
function PopBody({ children }: { children: ReactNode }) {
  return (
    <ScrollArea lane="menu" className="pw-dir-pop-area">
      <div className="pw-dir-pop-body">{children}</div>
    </ScrollArea>
  );
}

function PopoverShell({ trigger, label, children }: { trigger: ReactNode; label: string; children: ReactNode }) {
  return (
    <Popover.Root>
      <Popover.Trigger className="pw-top-btn" aria-label={label} data-kubai-trigger="">
        {trigger}
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner className="k-positioner" side="bottom" align="start" sideOffset={8}>
          <Popover.Popup className="k-popup pw-dir-filter-pop" aria-label={label}>
            <PopBody>{children}</PopBody>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}

function FilterPopover({
  directory,
  includeSearch,
  includeActions,
  includeSync = false,
}: {
  directory: DirectoryTopControls;
  includeSearch: boolean;
  includeActions: boolean;
  includeSync?: boolean;
}) {
  const { t } = useTranslation("subscriptions");
  return (
    <PopoverShell
      label={t("browse.filters")}
      trigger={
        <>
          <Sliders size={15} strokeWidth={1.75} trigger="parent" />
          <span className="pw-top-text">{t("browse.filters")}</span>
        </>
      }
    >
      {includeSearch && <SearchInput view={directory.view} />}
      <FilterSelects view={directory.view} />
      {includeSync && <SyncState directory={directory} />}
      {includeActions && (
        <div className="pw-dir-pop-actions">
          <ModeSwitch paper view={directory.view} />
          <ChooseAdd directory={directory} />
        </div>
      )}
    </PopoverShell>
  );
}

function TinyDirectoryPopover({ directory }: { directory: DirectoryTopControls }) {
  const { t } = useTranslation("subscriptions");
  const { view } = directory;
  const options = relationOptions(view, t);
  const current = options.find((option) => option.value === view.relation) ?? options[0];
  return (
    <Popover.Root>
      <Popover.Trigger
        className="pw-top-btn pw-dir-all"
        aria-label={t("browse.directoryRelation")}
        data-kubai-trigger=""
      >
        <span className="pw-top-text">{current.label}</span>
        <ChevronDown size={11} strokeWidth={2} trigger="parent" />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner className="k-positioner" side="bottom" align="start" sideOffset={8}>
          <Popover.Popup className="k-popup pw-dir-filter-pop" aria-label={t("browse.directoryRelation")}>
            <PopBody>
              <Segmented<DirectoryRelation>
                paper
                label={t("browse.directoryRelation")}
                value={view.relation}
                onChange={view.setRelation}
                options={options}
              />
              <SearchInput view={view} />
              <FilterSelects view={view} />
              <SyncState directory={directory} />
              <div className="pw-dir-pop-actions">
                <ModeSwitch paper view={view} />
                <ChooseAdd directory={directory} />
              </div>
            </PopBody>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}

/** 筛选至少要这么宽才展开；实际要多宽看字数（英文比中文宽两百多），展开时量到放不下就记住，不再来回变。 */
const FILTERS_MIN = 940;
/** 岛左右内边距之和（pixiv.css 的 .pw-top-island）。 */
const ISLAND_PADDING = 8;

/** 画师名录自己的顶行（M3）：关系分段、搜索、筛选、同步状态、网格/列表与选择/添加。 */
export function DirectoryPill({ directory, fit }: { directory: DirectoryTopControls; fit: TopFit }) {
  const { t } = useTranslation("subscriptions");
  const { view } = directory;
  const host = useOwnWidth();
  const lang = useUiLang();
  const [need, setNeed] = useState({ lang, width: FILTERS_MIN });
  const fallback = fit === "narrow" ? 150 : fit === "compact" ? 450 : 1200;
  const width = host.width || fallback;
  const tiny = width < 160;
  const relationCollapsed = width < 300;
  const compact = width < 480;
  const filtersCollapsed = width < (need.lang === lang ? need.width : FILTERS_MIN);
  useLayoutEffect(() => {
    const row = host.ref.current;
    if (!row || filtersCollapsed) return;
    const natural = row.scrollWidth + ISLAND_PADDING;
    if (natural > width) setNeed({ lang, width: natural });
  });
  const options = relationOptions(view, t);
  if (tiny) {
    return (
      <div ref={host.ref} className="pw-dir-top" data-narrow="true">
        <TinyDirectoryPopover directory={directory} />
      </div>
    );
  }
  return (
    <div ref={host.ref} className="pw-dir-top" data-narrow={filtersCollapsed || undefined}>
      {relationCollapsed ? (
        <Select<DirectoryRelation>
          value={view.relation}
          onChange={view.setRelation}
          label={t("browse.directoryRelation")}
          options={options}
          fit
        />
      ) : (
        <Segmented<DirectoryRelation>
          label={t("browse.directoryRelation")}
          value={view.relation}
          onChange={view.setRelation}
          options={options}
        />
      )}
      <Sep />
      {!compact && <SearchInput view={view} />}
      {filtersCollapsed ? (
        <FilterPopover directory={directory} includeSearch={compact} includeActions={compact} />
      ) : (
        <FilterSelects view={view} />
      )}
      <Sep />
      <SyncState directory={directory} compact={filtersCollapsed} />
      <Sep />
      {!compact && (
        <>
          <ModeSwitch view={view} />
          <ChooseAdd directory={directory} />
        </>
      )}
    </div>
  );
}
