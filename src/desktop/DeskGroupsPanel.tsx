import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { ArrowLeft, ChevronRight, FolderInput, MoreHorizontal, Plus } from "kubai-icons-react/line";
import type { DeskLists } from "../bindings/DeskLists";
import type { GroupSummary } from "../bindings/GroupSummary";
import { formatDayRange, formatMoment } from "../i18n/format";
import {
  duplicateReferenceGroup,
  exportReferenceGroupPackage,
  importReferenceGroupPackage,
  newReferenceDesk,
  setReferenceGroupFavorite,
  switchReferenceGroup,
} from "../ipc";
import { errorText } from "../ipc/commandError";
import { useBackendMirror, useMirrorErrorReport } from "../ipc/useBackendMirror";
import { keymapRegistry } from "../keymap/registry";
import { SaveDestinationDialog, useSaveDestination } from "../library/SaveDestination";
import { importPrefill } from "../library/savePrefill";
import { useRegisteredLibraries } from "../library/workspaceDirectoriesMirror";
import { DESK_KEY, deskMirror } from "../state/desk";
import { EmptyState } from "../ui/EmptyState";
import { FluidList, FluidRow } from "../ui/FluidList";
import { Menu, MenuPopup } from "../ui/Menu";
import { RetryNotice } from "../ui/RetryNotice";
import { ScrollArea } from "../ui/ScrollArea";
import { Tip } from "../ui/Tip";
import { useToast } from "../ui/Toast";
import { DeskGroupDays } from "./DeskGroupDays";
import { DeskGroupList, type RowActions } from "./DeskGroupList";
import { DeskGroupMenuItems } from "./DeskGroupMenu";
import { DeskGroupPage } from "./DeskGroupPage";
import { DeskGroupRename } from "./DeskGroupRename";
import { DeskGroupSwitcher } from "./DeskGroupSwitcher";
import { firstOf, useFocusAfter } from "./deskFocus";
import { retryDeskGroupView, useDeskGroupView } from "./desktopMirrors";
import { captureCount, entriesOf, isClosed, memberDays } from "./groupMembers";
import { groupLabel, groupName } from "./groupLabel";
import { HOME, TITLE, useDeskGroupActions } from "./useDeskGroupActions";

type Host = {
  /** 标题行右端的“收起侧栏”，由放这块侧栏的页面给。 */
  collapse: ReactNode;
};

/** 侧栏的标题行，和别的侧栏同一条（`.pane-head`）；左边写什么由这一页定。 */
function Head({ collapse, children }: Host & { children: ReactNode }) {
  return (
    <header className="pane-head" data-tauri-drag-region>
      {children}
      {collapse}
    </header>
  );
}

/** 侧栏“参考组”（图标轨 Ctrl+2）：一页只放桌面上那一组（{@link DeskGroupsPanel}）。标题行也在这里，因为标题就是组名。 */
export function ReferenceGroups({ collapse }: Host) {
  const { value: lists, error } = useBackendMirror(deskMirror, DESK_KEY);
  const toast = useToast();
  const { t } = useTranslation("desktop");
  const report = useCallback((e: unknown) => toast.error(errorText(e)), [toast]);
  // 第一次就读不出来时面板里直接写原因、给“重试”，不另弹提示。
  const firstRead = useCallback(() => lists === null, [lists]);
  useMirrorErrorReport(error, report, firstRead);
  if (lists !== null) return <DeskGroupsPanel lists={lists} collapse={collapse} />;
  return (
    <section
      className="reference-groups side-bands"
      aria-label={t("groups.label")}
      aria-busy={error ? undefined : "true"}
    >
      <Head collapse={collapse}>
        <h1 className="k-title">{t("groups.label")}</h1>
      </Head>
      {Boolean(error) && (
        <ScrollArea className="side-scroll-area">
          <div className="side-scroll">
            <RetryNotice
              variant="inline"
              reason={errorText(error)}
              label={t("deskPanel.retry")}
              onRetry={() => deskMirror.invalidate(DESK_KEY)}
            />
          </div>
        </ScrollArea>
      )}
    </section>
  );
}

/**
 * 参考组侧栏，一页一组（design/ui-system/interaction-flows/reference-groups.md）。
 *
 * - 桌面上有一组：标题是组名，点它换组（{@link DeskGroupSwitcher}）；下面一行是添加日期与 `⋯`；正文是
 *   {@link DeskGroupPage}；底边“新参考组”。跨多天时点日期进“按天分开”（{@link DeskGroupDays}）。
 * - 桌面空着：标题“新参考组”，正文就是其他组的名单（{@link DeskGroupList}），底边“导入参考组包”。
 */
export function DeskGroupsPanel({ lists, collapse }: Host & { lists: DeskLists }) {
  const { t } = useTranslation("desktop");
  const toast = useToast();
  const saving = useSaveDestination();
  const registrations = useRegisteredLibraries();
  const libraryNames = useMemo(
    () => new Map((registrations.value ?? []).map((r) => [r.library.id, r.library.name])),
    [registrations.value],
  );
  const [switching, setSwitching] = useState(false);
  const [importing, setImporting] = useState(false);
  // 改名、按天分开都记着是哪一组：换了组，自然回到那组的正文。
  const [renaming, setRenaming] = useState<string | null>(null);
  const [splitting, setSplitting] = useState<string | null>(null);
  const paneRef = useRef<HTMLElement>(null);
  const focusAfter = useFocusAfter(paneRef);

  const all = [...lists.favorites, ...lists.recent, ...lists.older];
  const group = all.find((g) => g.id === lists.onDesk) ?? null;
  // 桌面空了，换组的浮层随页标题消失；不清掉的话，下一组一开出来它会自己弹开。
  if (group === null && switching) setSwitching(false);
  const members = useDeskGroupView(group?.id ?? "", group !== null && !group.problem);
  const view = members.value ?? undefined;
  const days = useMemo(() => (view ? memberDays(entriesOf(view)) : []), [view]);
  const byDay = group !== null && splitting === group.id && days.length > 1;

  const reportError = useCallback((e: unknown) => toast.error(errorText(e)), [toast]);
  useMirrorErrorReport(registrations.error, reportError);
  // 成员还一次都没读出来时正文里写原因、给“重试”，不另弹提示。
  const noView = useCallback(() => members.value === null, [members.value]);
  useMirrorErrorReport(members.error, reportError, noView);

  const { repinAll, prune, removeMember, showMember, split, removeGroup } = useDeskGroupActions(paneRef, focusAfter);

  const openDays = (id: string) => {
    focusAfter(firstOf(".desk-back"));
    setSplitting(id);
  };
  const closeDays = useCallback(() => {
    // 只剩一天时日期不能点，直接到页标题。
    focusAfter(firstOf("button.desk-span", TITLE));
    setSplitting(null);
  }, [focusAfter]);
  // 只剩一天了（移走了一段、撤销、移出）：回到正文，之后又跨多天时不自己翻回来。
  const stale = splitting !== null && view !== undefined && !byDay;
  useEffect(() => {
    if (stale) closeDays();
  }, [stale, closeDays]);

  const run = async (action: () => Promise<unknown>, done?: (value: unknown) => string | null) => {
    try {
      const value = await action();
      const text = done?.(value);
      if (text) toast.show({ title: text, tone: "success" });
    } catch (e) {
      toast.error(errorText(e));
    }
  };

  const pick = (g: GroupSummary) => {
    setSwitching(false);
    if (g.id === lists.onDesk) return;
    // 在空桌面的名单里点的那一行随名单消失。
    focusAfter(firstOf(TITLE));
    void run(() => switchReferenceGroup(g.id));
  };

  const menuItems = (g: GroupSummary, row?: RowActions) => {
    const onDesk = g.id === lists.onDesk;
    const favorite = lists.favorites.some((f) => f.id === g.id);
    return (
      <DeskGroupMenuItems
        usable={!g.problem}
        favorite={favorite}
        onDesk={onDesk}
        canPrune={onDesk && !!view?.group.members.some((m) => m.pinned === false)}
        onRename={() => {
          // 桌面上那组总在标题行里改，名单浮层让开。
          if (row && !onDesk) return row.rename();
          setSwitching(false);
          setSplitting(null);
          setRenaming(g.id);
        }}
        onFavorite={(next) => {
          row?.leaving();
          void run(() => setReferenceGroupFavorite(g.id, next));
        }}
        onCopy={() =>
          void run(
            () => duplicateReferenceGroup(g.id, t("deskPanel.copyName", { name: groupName(g) })),
            () => t("deskPanel.copied"),
          )
        }
        onDays={
          onDesk && days.length > 1
            ? () => {
                setSwitching(false);
                openDays(g.id);
              }
            : undefined
        }
        onPrune={() => void prune(g.id, view ? captureCount(entriesOf(view).filter(isClosed)) : 0)}
        onExport={() =>
          void run(
            () => exportReferenceGroupPackage(g.id),
            (path) => (path ? t("groups.exported", { path: String(path) }) : null),
          )
        }
        onDelete={() => {
          if (onDesk) {
            // 桌面随它清空，页标题和名单浮层一起消失：等页标题没了，再到空桌面的名单里找落点。
            setSwitching(false);
            focusAfter((root) => (root.querySelector(TITLE) ? null : firstOf(...HOME)(root)));
          } else row?.leaving();
          void removeGroup(g);
        }}
      />
    );
  };

  const startImport = () => {
    setSwitching(false);
    setImporting(true);
  };

  let head: ReactNode;
  let line: ReactNode = null;
  let body: ReactNode;
  let foot: ReactNode = null;
  if (group === null) {
    // 这是一页还没有图的新参考组：下一张钉下的图开出它。一组都没有时只写“参考组”。
    head = (
      <Head collapse={collapse}>
        <h1 className="k-title">{t(all.length > 0 ? "deskPanel.newGroup" : "groups.label")}</h1>
      </Head>
    );
    line = all.length > 0 && (
      <div className="desk-line">
        <span className="desk-span">{t("deskPanel.deskEmpty")}</span>
      </div>
    );
    body = (
      <ScrollArea className="desk-scroll-area">
        <div className={`desk-scroll is-home${all.length > 0 ? "" : " is-none"}`}>
          {all.length > 0 ? (
            <DeskGroupList home lists={lists} onPick={pick} onCoverError={reportError} menuItems={menuItems} />
          ) : (
            <EmptyState
              size="list"
              title={
                <>
                  <div>{t("groups.empty")}</div>
                  <div>{t("groups.firstPin")}</div>
                </>
              }
            />
          )}
        </div>
      </ScrollArea>
    );
    foot = <FootRow key="import" icon={FolderInput} label={t("groups.import")} onClick={startImport} />;
  } else if (byDay) {
    head = (
      <Head collapse={collapse}>
        <div className="desk-back-head">
          <Tip label={t("deskPanel.back")} keys="Esc">
            <button
              type="button"
              className="k-icon-btn desk-back"
              aria-label={t("deskPanel.back")}
              data-kubai-trigger
              onClick={closeDays}
            >
              <ArrowLeft size={16} strokeWidth={1.75} trigger="parent" />
            </button>
          </Tip>
          <h1 className="k-title">{t("deskPanel.byDay")}</h1>
        </div>
      </Head>
    );
    body = <DeskGroupDays groupId={group.id} days={days} onSplit={(day) => void split(day)} />;
  } else {
    const first = days[0];
    const last = days.at(-1);
    const span = first && last ? formatDayRange(first.at, last.at) : formatMoment(group.createdAt, { time: false });
    if (renaming === group.id) {
      head = (
        <div className="desk-rename">
          <DeskGroupRename
            group={group}
            onDone={() => {
              focusAfter(firstOf(TITLE));
              setRenaming(null);
            }}
          />
        </div>
      );
    } else {
      head = (
        <Head collapse={collapse}>
          <h1 className="k-title desk-heading">
            <DeskGroupSwitcher
              name={groupName(group)}
              open={switching}
              onOpenChange={setSwitching}
              onImport={startImport}
              lists={lists}
              onPick={pick}
              onCoverError={reportError}
              menuItems={menuItems}
            />
          </h1>
        </Head>
      );
      line = (
        <div className="desk-line">
          {days.length > 1 ? (
            <Tip label={t("deskPanel.byDay")}>
              <button
                type="button"
                className="desk-span"
                aria-label={t("deskPanel.byDayLabel", { span })}
                onClick={() => openDays(group.id)}
              >
                {span}
                <ChevronRight size={12} strokeWidth={2} trigger="none" />
              </button>
            </Tip>
          ) : (
            <span className="desk-span">{span}</span>
          )}
          <Menu.Root modal={false}>
            <Tip label={t("groups.more")}>
              <Menu.Trigger
                className="k-icon-btn is-sm desk-more"
                aria-label={t("groups.moreLabel", { name: groupLabel(group) })}
                data-kubai-trigger
              >
                <MoreHorizontal size={16} strokeWidth={1.75} trigger="parent" />
              </Menu.Trigger>
            </Tip>
            <MenuPopup width={210} align="end" label={t("groups.moreLabel", { name: groupLabel(group) })}>
              {menuItems(group)}
            </MenuPopup>
          </Menu.Root>
        </div>
      );
    }
    body = (
      <DeskGroupPage
        key={group.id}
        group={group}
        view={view}
        viewError={members.error}
        libraryNames={libraryNames}
        onRetry={() => retryDeskGroupView(group.id)}
        // 点成员也带上参考组：复制出的参考组成员身份相同，只给成员身份会钉回桌面上另一组的那张。
        onShow={(entry) => void showMember(group.id, entry)}
        onRemove={(entry, region) => void removeMember(group.id, entry, region)}
        onRepinAll={() => void repinAll(group.id)}
      />
    );
    foot = (
      <FootRow
        key="new"
        icon={Plus}
        label={t("deskPanel.newGroup")}
        onClick={() => {
          focusAfter(firstOf(...HOME));
          void run(newReferenceDesk);
        }}
      />
    );
  }

  return (
    <section
      ref={paneRef}
      className="reference-groups side-bands"
      aria-label={t("groups.label")}
      onKeyDownCapture={(e) => {
        // 只接这一页自己的 Esc：菜单、提示的浮层挂在别处。在捕获阶段接，不用 usePageKeymap：键盘走到“返回”时
        // 它的悬停提示开着，等冒泡到窗口，Esc 已经被提示用掉，要按两次。
        if (!byDay || !(e.target instanceof Node) || !e.currentTarget.contains(e.target)) return;
        if (!keymapRegistry.matches("groups.back", e.nativeEvent)) return;
        e.preventDefault();
        e.stopPropagation();
        closeDays();
      }}
    >
      {importing && (
        <SaveDestinationDialog
          title={t("groups.importTitle")}
          confirmLabel={t("groups.importConfirm")}
          // 参考组包归「导入」入口（ADR-0016）：侧栏没有指向的目标，用导入上次亲手选的。
          initial={importPrefill(undefined, saving.memory.importDestination, saving.providers)}
          onClose={() => setImporting(false)}
          onConfirm={async (destination) => {
            const group = await importReferenceGroupPackage(destination.libraryId, destination);
            // 选文件时取消（null）不算选定；真的导入了才记住。
            if (group) saving.rememberImport(destination);
            if (group) toast.show({ title: t("groups.imported", { name: group.name }), tone: "success" });
          }}
        />
      )}
      {head}
      {line}
      {body}
      {foot}
    </section>
  );
}

/** 底边的一行：桌面上有一组时是“新参考组”，桌面空着时是“导入参考组包”。 */
function FootRow({ icon: Icon, label, onClick }: { icon: typeof Plus; label: string; onClick: () => void }) {
  return (
    <div className="side-foot">
      <FluidList>
        <FluidRow index={0}>
          <button type="button" className="sidebar-item k-row" data-kubai-trigger onClick={onClick}>
            <span className="k-row-icon" aria-hidden="true">
              <Icon size={15} strokeWidth={1.75} trigger="parent" />
            </span>
            <span className="sidebar-label k-label">{label}</span>
          </button>
        </FluidRow>
      </FluidList>
    </div>
  );
}
