import { useCallback, useMemo, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { ChevronRight, FolderInput, LayoutDashboard, MoreHorizontal, Plus } from "kubai-icons-react/line";
import type { DeskLists } from "../bindings/DeskLists";
import type { GroupSummary } from "../bindings/GroupSummary";
import {
  duplicateReferenceGroup,
  exportReferenceGroupPackage,
  importReferenceGroupPackage,
  newReferenceDesk,
  renameReferenceGroup,
  setReferenceGroupFavorite,
  switchReferenceGroup,
} from "../ipc";
import { describeCommandError, errorText } from "../ipc/commandError";
import { useBackendMirror, useMirrorErrorReport } from "../ipc/useBackendMirror";
import { SaveDestinationDialog, useSaveDestination } from "../library/SaveDestination";
import { importPrefill } from "../library/savePrefill";
import { useIndicatorSlide } from "../library/useIndicatorSlide";
import { useRegisteredLibraries } from "../library/workspaceDirectoriesMirror";
import { DESK_KEY, deskMirror } from "../state/desk";
import { ContextMenu } from "@base-ui/react/context-menu";
import { EmptyState } from "../ui/EmptyState";
import { FluidList, FluidRow } from "../ui/FluidList";
import { Menu, MenuPopup } from "../ui/Menu";
import { Name } from "../ui/Name";
import { ScrollArea } from "../ui/ScrollArea";
import { Tip } from "../ui/Tip";
import { useToast } from "../ui/Toast";
import { WarnIcon } from "../ui/WarnIcon";
import { ActiveDeskCard } from "./ActiveDeskCard";
import { firstOf, useFocusAfter } from "./deskFocus";
import { captureCount, entriesOf, isClosed } from "./DeskGroupMembers";
import { DeskGroupMenuItems } from "./DeskGroupMenu";
import { retryDeskGroupView, useDeskGroupView } from "./desktopMirrors";
import { GroupNameForm } from "./GroupNameForm";
import { groupLabel } from "./groupLabel";
import { CARD, CARD_HEAD, FIRST_ROW, useDeskGroupActions } from "./useDeskGroupActions";

function useDesk() {
  return useBackendMirror(deskMirror, DESK_KEY);
}

/** 侧栏“参考组”（图标轨 Ctrl+2）：顶上桌面上那组的活动卡片，下面收藏、最近、更早三段（{@link DeskGroupsPanel}）。 */
export function ReferenceGroups() {
  const { value: lists, error } = useDesk();
  const toast = useToast();
  const { t } = useTranslation("desktop");
  const report = useCallback((e: unknown) => toast.error(errorText(e)), [toast]);
  // 第一次就读不出来时面板里直接写原因、给“重试”，不另弹提示。
  const firstRead = useCallback(() => lists === null, [lists]);
  useMirrorErrorReport(error, report, firstRead);
  if (lists === null) {
    if (!error) return <section className="reference-groups" aria-busy="true" />;
    return (
      <section className="reference-groups desk-groups side-bands" aria-label={t("groups.label")}>
        <ScrollArea className="side-scroll-area">
          <div className="side-scroll desk-groups-failed">
            <p className="k-error-text">{errorText(error)}</p>
            <button type="button" className="k-btn is-sm is-quiet" onClick={() => deskMirror.invalidate(DESK_KEY)}>
              <span className="k-label">{t("deskPanel.retry")}</span>
            </button>
          </div>
        </ScrollArea>
      </section>
    );
  }
  return <DeskGroupsPanel lists={lists} />;
}

/** 侧栏标题行右侧的“新参考组”（#592）：清空桌面。桌面已经空着时变灰。 */
export function DeskNewGroupButton() {
  const { value: lists } = useDesk();
  const toast = useToast();
  const { t } = useTranslation("desktop", { keyPrefix: "deskPanel" });
  if (lists === null) return null;
  const empty = lists.onDesk === null;
  return (
    <Tip label={t("newGroup")}>
      <button
        type="button"
        className="k-icon-btn desk-new-group"
        aria-label={t("newGroup")}
        disabled={empty}
        data-kubai-trigger
        onClick={() => void newReferenceDesk().catch((e) => toast.error(errorText(e)))}
      >
        <Plus size={16} strokeWidth={1.75} trigger="parent" />
      </button>
    </Tip>
  );
}

/**
 * 参考组侧栏（#592）。顶上是桌面上那组的活动卡片（{@link ActiveDeskCard}）；下面收藏、最近、更早三段只列各组一行，
 * 单击一项整桌换成它。换组时只有卡片的内容换掉，列表各行不挪位置；桌面上那一项由左边的短条标出
 * （useIndicatorSlide）。“更早”默认折起。减弱动效时都直接到终态。
 */
export function DeskGroupsPanel({ lists }: { lists: DeskLists }) {
  const { t } = useTranslation("desktop");
  const toast = useToast();
  const saving = useSaveDestination();
  const registrations = useRegisteredLibraries();
  const libraryNames = useMemo(
    () => new Map((registrations.value ?? []).map((r) => [r.library.id, r.library.name])),
    [registrations.value],
  );
  const [renaming, setRenaming] = useState<{ id: string; name: string; busy: boolean } | null>(null);
  const [folded, setFolded] = useState<ReadonlySet<SectionKey>>(() => new Set(["older"]));
  const paneRef = useRef<HTMLElement>(null);
  useIndicatorSlide(paneRef);
  const focusAfter = useFocusAfter(paneRef);
  const [importing, setImporting] = useState(false);

  const all = [...lists.favorites, ...lists.recent, ...lists.older];
  const onDeskGroup = all.find((g) => g.id === lists.onDesk) ?? null;
  const deskGroup = useDeskGroupView(onDeskGroup?.id ?? "", onDeskGroup !== null && !onDeskGroup.problem);
  const onDeskView = deskGroup.value ?? undefined;

  const reportError = useCallback((e: unknown) => toast.error(errorText(e)), [toast]);
  useMirrorErrorReport(registrations.error, reportError);
  // 成员还一次都没读出来时卡片里写原因、给“重试”，不另弹提示。
  const noView = useCallback(() => deskGroup.value === null, [deskGroup.value]);
  useMirrorErrorReport(deskGroup.error, reportError, noView);
  const closedCaptures = () => captureCount(onDeskView ? entriesOf(onDeskView).filter(isClosed) : []);

  const run = async (action: () => Promise<unknown>, done?: (value: unknown) => string | null) => {
    try {
      const value = await action();
      const text = done?.(value);
      if (text) toast.show({ title: text, tone: "success" });
    } catch (e) {
      toast.error(errorText(e));
    }
  };

  const { repinAll, prune, removeMember, showMember, split, removeGroup } = useDeskGroupActions(paneRef, focusAfter);

  /** 改名表单卸载后，焦点回到卡片或那一行的“⋯”。 */
  const endRename = (id: string) => {
    focusAfter(
      firstOf(
        id === lists.onDesk ? `${CARD} .desk-card-more` : `.desk-group[data-id="${id}"] .desk-group-more`,
        CARD_HEAD,
        FIRST_ROW,
      ),
    );
    setRenaming(null);
  };
  const renameForm = (g: GroupSummary) =>
    renaming?.id === g.id ? (
      <GroupNameForm
        title={t("groups.renameTitle")}
        label={t("groups.nameLabel")}
        value={renaming.name}
        busy={renaming.busy}
        allowEmpty
        onChange={(value) => setRenaming({ id: g.id, name: value, busy: false })}
        onCancel={() => endRename(g.id)}
        onSubmit={() => {
          setRenaming({ ...renaming, busy: true });
          void renameReferenceGroup(g.id, renaming.name).then(
            () => endRename(g.id),
            (e) => {
              setRenaming((now) => now && { ...now, busy: false });
              toast.error(errorText(e));
            },
          );
        }}
      />
    ) : null;

  const menuItems = (g: GroupSummary, favorite: boolean) => {
    const label = groupLabel(g);
    const onDesk = g.id === lists.onDesk;
    return (
      <DeskGroupMenuItems
        usable={!g.problem}
        favorite={favorite}
        onDesk={onDesk}
        canPrune={onDesk && !!onDeskView?.group.members.some((m) => m.pinned === false)}
        onRename={() => setRenaming({ id: g.id, name: g.name, busy: false })}
        onFavorite={(next) => void run(() => setReferenceGroupFavorite(g.id, next))}
        onCopy={() =>
          void run(
            () => duplicateReferenceGroup(g.id, t("deskPanel.copyName", { name: label })),
            () => t("deskPanel.copied"),
          )
        }
        onPrune={() => void prune(g.id, closedCaptures())}
        onExport={() =>
          void run(
            () => exportReferenceGroupPackage(g.id),
            (path) => (path ? t("groups.exported", { path: String(path) }) : null),
          )
        }
        onDelete={() => void removeGroup(g)}
      />
    );
  };

  const toggleSection = (section: SectionKey) =>
    setFolded((prev) => {
      const next = new Set(prev);
      if (!next.delete(section)) next.add(section);
      return next;
    });

  let rowIndex = 0;
  const item = (g: GroupSummary, section: SectionKey) => {
    const label = groupLabel(g);
    const onDesk = g.id === lists.onDesk;
    const items = menuItems(g, section === "favorites");
    // 桌面上那组在卡片里改名，列表里的行照旧。
    const form = onDesk ? null : renameForm(g);
    const rowBody = (
      <>
        <span className="k-row-icon" aria-hidden="true">
          {g.problem ? <WarnIcon /> : <LayoutDashboard size={15} strokeWidth={1.75} trigger="none" />}
        </span>
        <Name className="sidebar-label k-label">{label}</Name>
        <span className="sidebar-count k-label" aria-hidden="true">
          {g.problem ? "" : g.memberCount}
        </span>
      </>
    );
    return (
      <li key={g.id} className="desk-group" data-id={g.id}>
        {form ?? (
          <FluidRow index={rowIndex++} className="desk-group-row">
            <ContextMenu.Root>
              <ContextMenu.Trigger
                render={
                  g.problem ? (
                    // 读不懂的参考组点了也不换：只是一行名字，原因写在下面。
                    <div className="k-row desk-group-head" />
                  ) : (
                    <button
                      type="button"
                      className="sidebar-item k-row desk-group-head"
                      aria-label={label}
                      aria-current={onDesk ? "true" : undefined}
                      onClick={() => {
                        if (!onDesk) void run(() => switchReferenceGroup(g.id));
                      }}
                    />
                  )
                }
              >
                {rowBody}
              </ContextMenu.Trigger>
              <MenuPopup width={200} label={t("groups.moreLabel", { name: label })}>
                {items}
              </MenuPopup>
            </ContextMenu.Root>
            <Menu.Root modal={false}>
              <Tip label={t("groups.more")}>
                <Menu.Trigger
                  className="k-icon-btn desk-group-more"
                  aria-label={t("groups.moreLabel", { name: label })}
                  data-kubai-trigger
                >
                  <MoreHorizontal size={14} strokeWidth={1.75} trigger="parent" />
                </Menu.Trigger>
              </Tip>
              <MenuPopup width={200} label={t("groups.moreLabel", { name: label })}>
                {items}
              </MenuPopup>
            </Menu.Root>
          </FluidRow>
        )}
        {g.problem && <p className="desk-group-problem">{describeCommandError(g.problem)}</p>}
      </li>
    );
  };

  const section = (key: SectionKey, groups: GroupSummary[]) =>
    groups.length > 0 && (
      <Section
        id={`desk-groups-${key}`}
        title={t(`deskPanel.${key}`)}
        count={groups.length}
        open={!folded.has(key)}
        onToggle={() => toggleSection(key)}
      >
        {groups.map((g) => item(g, key))}
      </Section>
    );

  const favorite = onDeskGroup !== null && lists.favorites.some((f) => f.id === onDeskGroup.id);
  const card = onDeskGroup && (
    <ActiveDeskCard
      key={onDeskGroup.id}
      group={onDeskGroup}
      label={groupLabel(onDeskGroup)}
      view={onDeskView}
      viewError={deskGroup.error}
      favorite={favorite}
      libraryNames={libraryNames}
      menuItems={menuItems(onDeskGroup, favorite)}
      renameForm={renameForm(onDeskGroup)}
      onFavorite={(next) => void run(() => setReferenceGroupFavorite(onDeskGroup.id, next))}
      onRetry={() => retryDeskGroupView(onDeskGroup.id)}
      // 点成员也带上参考组：复制出的参考组成员身份相同，只给成员身份会钉回桌面上另一组的那张。
      onShow={(entry) => void showMember(onDeskGroup.id, entry)}
      onRemove={(entry, region) => void removeMember(onDeskGroup.id, entry, region)}
      onSplit={(day) => void split(day)}
      onRepinAll={() => void repinAll(onDeskGroup.id)}
      onPrune={(captures) => void prune(onDeskGroup.id, captures)}
    />
  );

  return (
    <section ref={paneRef} className="reference-groups desk-groups side-bands" aria-label={t("groups.label")}>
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
      {all.length > 0 && (
        // 活动卡片固定在列表上面，不随列表滚走；成员多时卡片里自己滚（desk-groups.css）。
        <div className={`desk-active-slot${card ? "" : " is-empty"}`}>
          {card ?? <EmptyState size="list" title={t("deskPanel.deskEmpty")} />}
        </div>
      )}
      <ScrollArea className="side-scroll-area">
        <div className="side-scroll">
          {all.length === 0 && (
            <EmptyState
              size="list"
              className="desk-groups-empty"
              title={
                <>
                  <strong>{t("groups.empty")}</strong>
                  {t("groups.firstPin")}
                </>
              }
            />
          )}
          {section("favorites", lists.favorites)}
          {section("recent", lists.recent)}
          {section("older", lists.older)}
        </div>
      </ScrollArea>
      <div className="side-foot">
        <FluidList>
          <FluidRow index={0}>
            <button type="button" className="sidebar-item k-row" data-kubai-trigger onClick={() => setImporting(true)}>
              <span className="k-row-icon" aria-hidden="true">
                <FolderInput size={15} strokeWidth={1.75} trigger="parent" />
              </span>
              <span className="sidebar-label k-label">{t("groups.import")}</span>
            </button>
          </FluidRow>
        </FluidList>
      </div>
    </section>
  );
}

type SectionKey = "favorites" | "recent" | "older";

/**
 * 一段（#608 的图库行与托盘）：标题行留在纸上，30 高、13 px 加粗，前面是展开箭头，张数与行的张数成一列；
 * 段里的参考组放进一块浅凹槽，悬停的高亮块在槽里滑。
 */
function Section({
  id,
  title,
  count,
  open,
  onToggle,
  children,
}: {
  id: string;
  title: string;
  count: number;
  open: boolean;
  onToggle: () => void;
  children: ReactNode;
}) {
  return (
    <div className="desk-groups-section">
      <h3 className="desk-groups-head">
        <button
          type="button"
          className="desk-groups-toggle"
          id={id}
          aria-expanded={open}
          aria-controls={`${id}-list`}
          onClick={onToggle}
        >
          <span className="desk-groups-chevron" aria-hidden="true">
            <ChevronRight size={14} strokeWidth={1.75} trigger="none" />
          </span>
          <span className="sidebar-label">{title}</span>
          <span className="sidebar-count">{count}</span>
        </button>
      </h3>
      {open && (
        <FluidList className="desk-groups-tray">
          <ul className="desk-groups-list" id={`${id}-list`} aria-label={title}>
            {children}
          </ul>
        </FluidList>
      )}
    </div>
  );
}
