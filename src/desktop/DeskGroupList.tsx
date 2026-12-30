import { useContext, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { ContextMenu } from "@base-ui/react/context-menu";
import { ChevronRight, LayoutDashboard, MoreHorizontal } from "kubai-icons-react/line";
import type { DeskLists } from "../bindings/DeskLists";
import type { GroupSummary } from "../bindings/GroupSummary";
import type { ReferenceGroupView } from "../bindings/ReferenceGroupView";
import { formatMoment, formatNumber } from "../i18n/format";
import { describeCommandError, isErrorCode } from "../ipc/commandError";
import { useBackendMirrors, useMirrorErrorReport } from "../ipc/useBackendMirror";
import { deskGroupViewKey, deskGroupViewMirror } from "../state/desk";
import { FluidList, FluidRow } from "../ui/FluidList";
import { Menu, MenuPopup } from "../ui/Menu";
import { Name } from "../ui/Name";
import { SealLock } from "../ui/SealLock";
import { Tip } from "../ui/Tip";
import { WarnIcon } from "../ui/WarnIcon";
import { DeskGroupRename } from "./DeskGroupRename";
import { firstOf, useFocusAfter } from "./deskFocus";
import { DeskViewGeneration } from "./desktopMirrors";
import { coverOf } from "./groupMembers";
import { groupLabel, groupName } from "./groupLabel";
import { MemberPicture } from "./MemberPicture";

/** 名单里的一行（按钮或读不懂的那一行）。 */
export const GROUP_ROW = ".desk-group-head";

/** 名单交给菜单的两件事：在这一行里改名；这一行要挪走（收藏、取消收藏）或消失（删除）时，把焦点留在名单里。 */
export type RowActions = { rename: () => void; leaving: () => void };

export function coverPositions(ids: readonly string[]) {
  const positions = new Map<string, number>();
  ids.forEach((id, index) => {
    if (!positions.has(id)) positions.set(id, index);
  });
  return positions;
}

/** 封面：读回来之前、读不出来时都是一块安静的纸，不转圈；读不出来由名单统一报一次。 */
function Cover({ group, view }: { group: GroupSummary; view: ReferenceGroupView | null }) {
  const cover = view ? coverOf(view) : null;
  if (cover?.kind === "picture") {
    return (
      <span className="desk-cover">
        <MemberPicture entry={cover.entry} groupId={group.id} ratio={1} tier={128} />
      </span>
    );
  }
  return (
    <span className="desk-cover is-blank">
      {group.problem || cover?.kind === "missing" ? (
        <WarnIcon size={14} />
      ) : cover?.kind === "sealed" ? (
        <SealLock />
      ) : (
        cover?.kind === "empty" && <LayoutDashboard size={16} strokeWidth={1.75} trigger="none" />
      )}
    </span>
  );
}

/**
 * 参考组名单：收藏、最近、更早。点开页标题时在浮层里；桌面空着时直接铺在侧栏的纸上（`home`，封面大一号），是同一份。
 * 单击一行整桌换过去；`⋯` 与右键是同一组菜单。封面在名单出现时才读，名单收起就放掉（`deskGroupViewMirror`）。
 */
export function DeskGroupList({
  lists,
  home = false,
  onPick,
  onCoverError,
  menuItems,
}: {
  lists: DeskLists;
  home?: boolean;
  onPick: (group: GroupSummary) => void;
  onCoverError: (error: unknown) => void;
  menuItems: (group: GroupSummary, row: RowActions) => ReactNode;
}) {
  const { t } = useTranslation("desktop");
  const root = useRef<HTMLDivElement>(null);
  const focusAfter = useFocusAfter(root);
  const [olderOpen, setOlderOpen] = useState(false);
  const [renaming, setRenaming] = useState<string | null>(null);

  const [focused, setFocused] = useState<string | null>(null);
  const [menu, setMenu] = useState<string | null>(null);
  const [visible, setVisible] = useState<string[]>([]);
  const eligible = useMemo(() => {
    const groups = [...lists.favorites, ...lists.recent, ...(olderOpen ? lists.older : [])];
    return new Set(groups.filter((g) => !g.problem && g.memberCount > 0).map((g) => g.id));
  }, [lists, olderOpen]);
  // 保留所有行供键盘与读屏遍历，只在滚动区上下各多读约四行。
  useLayoutEffect(() => {
    const list = root.current!;
    const windowIds = new Set<string>();
    const observer = new IntersectionObserver(
      (entries) => {
        for (const { target, isIntersecting } of entries) {
          const id = (target as HTMLElement).dataset.id!;
          if (isIntersecting) windowIds.add(id);
          else windowIds.delete(id);
        }
        setVisible([...windowIds]);
      },
      { root: list.closest("[data-k-scroll-viewport]"), rootMargin: "192px 0px" },
    );
    for (const row of list.querySelectorAll<HTMLElement>(".desk-group")) {
      if (eligible.has(row.dataset.id!)) observer.observe(row);
    }
    return () => observer.disconnect();
  }, [eligible]);
  const ids = useMemo(() => {
    const wanted = new Set(visible);
    for (const id of [focused, menu, renaming, lists.onDesk]) if (id) wanted.add(id);
    return [...wanted].filter((id) => eligible.has(id));
  }, [visible, focused, menu, renaming, lists.onDesk, eligible]);
  const generation = useContext(DeskViewGeneration);
  const keys = useMemo(
    () => (generation === null ? [] : ids.map((id) => deskGroupViewKey(generation, id))),
    [generation, ids],
  );
  const covers = useBackendMirrors(deskGroupViewMirror, keys);
  const positions = useMemo(() => coverPositions(ids), [ids]);
  const viewOf = (id: string) => covers[positions.get(id) ?? -1]?.value ?? null;

  // 错误提示要点掉才收，所以几张封面一起读不出来只报第一份，全好了再重新算。桌面上那组由面板自己报；
  // 刚删掉的组比名单先重读到时读不到，不算失败。
  const failed = covers.find(
    ({ error }, i) => error !== null && ids[i] !== lists.onDesk && !isErrorCode(error, "unknownGroup"),
  );
  const [reported, setReported] = useState<{ error: unknown } | null>(null);
  if (!failed !== !reported) setReported(failed ? { error: failed.error } : null);
  useMirrorErrorReport(reported ? reported.error : null, onCoverError);

  let rowIndex = 0;
  const row = (g: GroupSummary) => {
    const label = groupLabel(g);
    const onDesk = g.id === lists.onDesk;
    const own = `.desk-group[data-id="${g.id}"]`;
    if (renaming === g.id) {
      return (
        <li key={g.id} className="desk-group is-renaming" data-id={g.id}>
          <DeskGroupRename
            group={g}
            onDone={() => {
              focusAfter(firstOf(`${own} ${GROUP_ROW}`, GROUP_ROW));
              setRenaming(null);
            }}
          />
        </li>
      );
    }
    const onOpenChange = (open: boolean) => setMenu((id) => (open ? g.id : id === g.id ? null : id));
    const items = menuItems(g, {
      rename: () => setRenaming(g.id),
      leaving: () => focusAfter(firstOf(`${own} .desk-group-more`, `button${GROUP_ROW}`)),
    });
    const popup = (
      <MenuPopup width={210} label={t("groups.moreLabel", { name: label })}>
        {items}
      </MenuPopup>
    );
    const count = home ? t("groups.memberCount", { count: g.memberCount }) : formatNumber(g.memberCount);
    const date = g.name.trim() ? null : formatMoment(g.createdAt, { time: false });
    const body = (
      <>
        <Cover group={g} view={viewOf(g.id)} />
        <span className="desk-group-text">
          <Name>{groupName(g)}</Name>
          {(date || home) && !g.problem && (
            <span className="desk-group-meta">
              {date && <span>{date}</span>}
              {home && <span>{count}</span>}
            </span>
          )}
        </span>
        {!home && (
          <span className="sidebar-count k-label" aria-hidden="true">
            {g.problem ? "" : count}
          </span>
        )}
      </>
    );
    return (
      <li key={g.id} className="desk-group" data-id={g.id}>
        <FluidRow index={rowIndex++} className="desk-group-row">
          <ContextMenu.Root onOpenChange={onOpenChange}>
            <ContextMenu.Trigger
              render={
                g.problem ? (
                  // 读不懂的参考组点了也不换：只是一行名字，原因写在下面。
                  <div className="k-row desk-group-head" />
                ) : (
                  <button
                    type="button"
                    className="k-row desk-group-head"
                    aria-label={label}
                    aria-current={onDesk ? "true" : undefined}
                    onClick={() => onPick(g)}
                  />
                )
              }
            >
              {body}
            </ContextMenu.Trigger>
            {popup}
          </ContextMenu.Root>
          <Menu.Root modal={false} onOpenChange={onOpenChange}>
            <Tip label={t("groups.more")}>
              <Menu.Trigger
                className="k-icon-btn is-sm desk-group-more"
                aria-label={t("groups.moreLabel", { name: label })}
                data-kubai-trigger
              >
                <MoreHorizontal size={14} strokeWidth={1.75} trigger="parent" />
              </Menu.Trigger>
            </Tip>
            {popup}
          </Menu.Root>
        </FluidRow>
        {g.problem && <p className="desk-group-problem">{describeCommandError(g.problem)}</p>}
      </li>
    );
  };

  const section = (title: string, groups: GroupSummary[]) =>
    groups.length > 0 && (
      <section className="desk-group-section">
        <h2 className="desk-group-section-title">{title}</h2>
        <ul className="desk-group-rows" aria-label={title}>
          {groups.map(row)}
        </ul>
      </section>
    );

  return (
    <div
      ref={root}
      onFocus={(event) => setFocused(event.target.closest<HTMLElement>(".desk-group")?.dataset.id ?? null)}
      onBlur={() => setFocused(null)}
    >
      <FluidList className={`desk-group-list${home ? " is-home" : ""}`} gapClick={false}>
        {section(t("deskPanel.favorites"), lists.favorites)}
        {section(t("deskPanel.recent"), lists.recent)}
        {lists.older.length > 0 && (
          <section className="desk-group-section">
            <h2 className="desk-group-section-title">
              <button
                type="button"
                className="desk-group-older"
                aria-expanded={olderOpen}
                onClick={() => setOlderOpen((open) => !open)}
              >
                <span>{t("deskPanel.older")}</span>
                <ChevronRight size={12} strokeWidth={2} trigger="none" />
                <span className="desk-group-older-count">{formatNumber(lists.older.length)}</span>
              </button>
            </h2>
            {olderOpen && (
              <ul className="desk-group-rows" aria-label={t("deskPanel.older")}>
                {lists.older.map(row)}
              </ul>
            )}
          </section>
        )}
      </FluidList>
    </div>
  );
}
