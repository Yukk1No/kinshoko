import { useId, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { ChevronRight, MoreHorizontal, Pin, Star, Trash } from "kubai-icons-react/line";
import type { GroupSummary } from "../bindings/GroupSummary";
import type { ReferenceGroupView } from "../bindings/ReferenceGroupView";
import { describeCommandError, errorText } from "../ipc/commandError";
import { EmptyState } from "../ui/EmptyState";
import { Menu, MenuPopup } from "../ui/Menu";
import { Name } from "../ui/Name";
import { Tip } from "../ui/Tip";
import { WarnIcon } from "../ui/WarnIcon";
import { captureCount, entriesOf, isClosed, memberDays, MemberDays, MemberTiles, type Entry } from "./DeskGroupMembers";

/** 活动卡片上的区域：焦点回退按它找同一区里的下一张。 */
export type TileRegion = "pinned" | "closed";

/**
 * 桌面上那组的状态（design/ui-system/interaction-flows.md“参考组”）：全在桌、有钉着也有已关闭、全部已关闭、
 * 一张都没有。桌面空着（没有卡片）由面板自己画。
 */
export type DeskCardState = "allPinned" | "mixed" | "allClosed" | "empty";

export function deskCardState(entries: Entry[]): DeskCardState {
  const closed = entries.filter(isClosed).length;
  if (entries.length === 0) return "empty";
  if (closed === 0) return "allPinned";
  return closed === entries.length ? "allClosed" : "mixed";
}

const ICON = { size: 14, strokeWidth: 1.75, trigger: "parent" } as const;

/**
 * 侧栏顶上的活动卡片：桌面上那组参考组的成员与两个批量动作（全部钉上、移出已关闭）。
 * 下面的切换列表换组时只有这张卡片的内容换掉，列表各行不挪位置。
 *
 * - 有钉着也有已关闭：钉着的在上面；已关闭的放进下面的凹槽，槽头左边折叠、右边两个图标按钮
 *   （全部钉上｜移出已关闭），不展开也能点。收藏的组凹槽默认展开，没收藏的默认折起；只记在这张卡片上，换组回来按默认。
 * - 全部已关闭：顶上一个整宽的“全部钉上”；下面一行“已关闭 N”与文字按钮“移出已关闭”，已关闭的直接平铺。
 * - 一张都没有（有名称的空组）：一行空状态。
 */
export function ActiveDeskCard({
  group,
  label,
  view,
  viewError,
  favorite,
  libraryNames,
  menuItems,
  renameForm,
  onFavorite,
  onRetry,
  onShow,
  onRemove,
  onSplit,
  onRepinAll,
  onPrune,
}: {
  group: GroupSummary;
  label: string;
  /** 成员视图；还没读回来时为 `undefined`。 */
  view: ReferenceGroupView | undefined;
  viewError: unknown;
  favorite: boolean;
  libraryNames: Map<string, string>;
  menuItems: ReactNode;
  /** 正在改名时的表单，替换卡片的标题行。 */
  renameForm: ReactNode | null;
  onFavorite: (favorite: boolean) => void;
  onRetry: () => void;
  onShow: (entry: Entry) => void;
  onRemove: (entry: Entry, region: TileRegion) => void;
  onSplit: (day: string) => void;
  onRepinAll: () => void;
  /** 移出已关闭；`captures` 是其中参考组自带的截图张数（提示里要说）。 */
  onPrune: (captures: number) => void;
}) {
  const { t } = useTranslation("desktop");
  const nameId = useId();
  const shelfId = useId();
  const [shelfOpen, setShelfOpen] = useState(favorite);

  const entries = view ? entriesOf(view) : [];
  const state = view ? deskCardState(entries) : null;
  const pinned = entries.filter((e) => !isClosed(e));
  const closed = entries.filter(isClosed);
  // 凹槽里刚关的在前；全部已关闭时照参考组里的先后（按天分段）。
  const recent = closed.toSorted((a, b) => (b.member.closedAt ?? 0) - (a.member.closedAt ?? 0));
  const earliest = memberDays(entries)[0]?.day;
  const captures = captureCount(closed);
  const tile = (region: TileRegion) => ({
    groupId: group.id,
    libraryNames,
    onShow,
    onRemove: (entry: Entry) => onRemove(entry, region),
  });

  const meta =
    state === "allClosed"
      ? t("deskPanel.allClosed", { count: closed.length })
      : state === "empty"
        ? t("groups.memberCount", { count: 0 })
        : state
          ? t("deskPanel.pinnedCount", { count: pinned.length })
          : null;
  const pruneTip =
    captures > 0
      ? t("deskPanel.pruneTipCaptures", { count: captures, closed: closed.length })
      : t("deskPanel.pruneTip", { count: closed.length });

  const head = renameForm ?? (
    <div className="desk-card-head">
      <span
        className={`desk-card-dot${state === "allClosed" || state === "empty" ? " is-idle" : ""}`}
        aria-hidden="true"
      />
      <div className="desk-card-title">
        <span id={nameId} className="desk-card-name">
          <Name>{label}</Name>
        </span>
        {meta && <span className="desk-card-meta">{meta}</span>}
      </div>
      {!group.problem && (
        <Tip label={t(favorite ? "deskPanel.unfavorite" : "deskPanel.favorite")}>
          <button
            type="button"
            className={`k-icon-btn is-sm desk-card-star${favorite ? " is-on" : ""}`}
            aria-label={t("deskPanel.favorite")}
            aria-pressed={favorite}
            data-kubai-trigger
            onClick={() => onFavorite(!favorite)}
          >
            <Star {...ICON} />
          </button>
        </Tip>
      )}
      <Menu.Root modal={false}>
        <Tip label={t("groups.more")}>
          <Menu.Trigger
            className="k-icon-btn is-sm desk-card-more"
            aria-label={t("groups.moreLabel", { name: label })}
            data-kubai-trigger
          >
            <MoreHorizontal {...ICON} />
          </Menu.Trigger>
        </Tip>
        <MenuPopup width={200} label={t("groups.moreLabel", { name: label })}>
          {menuItems}
        </MenuPopup>
      </Menu.Root>
    </div>
  );

  let body: ReactNode = null;
  if (group.problem) {
    body = (
      <p className="desk-card-problem">
        <WarnIcon />
        {describeCommandError(group.problem)}
      </p>
    );
  } else if (!view && viewError) {
    body = (
      <div className="desk-card-failed">
        <p className="k-error-text">{errorText(viewError)}</p>
        <button type="button" className="k-btn is-xs is-quiet" onClick={onRetry}>
          <span className="k-label">{t("deskPanel.retry")}</span>
        </button>
      </div>
    );
  } else if (state === "empty") {
    body = <EmptyState size="list" title={t("deskPanel.groupEmpty")} />;
  } else if (state === "allClosed") {
    body = (
      <>
        <button type="button" className="k-btn is-sm is-primary desk-repin-all" data-kubai-trigger onClick={onRepinAll}>
          <Pin {...ICON} />
          <span className="k-label">{t("deskPanel.repinAll")}</span>
        </button>
        <div className="desk-shelf is-flat" data-region="closed">
          <div className="desk-shelf-head">
            <span className="desk-shelf-title">
              <span className="k-label">{t("deskPanel.closed")}</span>
              <span className="desk-shelf-count">{closed.length}</span>
            </span>
            <Tip label={pruneTip}>
              <button
                type="button"
                className="k-btn is-xs is-quiet is-danger desk-prune"
                aria-label={t("deskPanel.prune")}
                data-kubai-trigger
                onClick={() => onPrune(captures)}
              >
                <span className="k-label">{t("deskPanel.prune")}</span>
                <Trash {...ICON} />
              </button>
            </Tip>
          </div>
          <MemberDays entries={closed} earliest={earliest} onSplit={onSplit} {...tile("closed")} />
        </div>
      </>
    );
  } else if (state) {
    body = (
      <>
        <div className="desk-card-pinned" data-region="pinned">
          <MemberDays entries={pinned} earliest={earliest} onSplit={onSplit} {...tile("pinned")} />
        </div>
        {state === "mixed" && (
          <div className="desk-shelf" data-region="closed">
            <div className="desk-shelf-head">
              <button
                type="button"
                className="desk-shelf-toggle"
                aria-expanded={shelfOpen}
                aria-controls={shelfId}
                aria-label={t("deskPanel.closedCount", { count: closed.length })}
                onClick={() => setShelfOpen((open) => !open)}
              >
                <span className="desk-groups-chevron" aria-hidden="true">
                  <ChevronRight size={14} strokeWidth={1.75} trigger="none" />
                </span>
                <span className="k-label">{t("deskPanel.closed")}</span>
                <span className="desk-shelf-count">{closed.length}</span>
              </button>
              <div className="desk-shelf-actions">
                <Tip label={t("deskPanel.repinAllTip", { count: closed.length })}>
                  <button
                    type="button"
                    className="k-icon-btn is-sm desk-shelf-repin"
                    aria-label={t("deskPanel.repinAll")}
                    data-kubai-trigger
                    onClick={onRepinAll}
                  >
                    <Pin {...ICON} />
                  </button>
                </Tip>
                <span className="desk-shelf-divider" aria-hidden="true" />
                <Tip label={pruneTip}>
                  <button
                    type="button"
                    className="k-icon-btn is-sm is-danger desk-shelf-prune"
                    aria-label={t("deskPanel.prune")}
                    data-kubai-trigger
                    onClick={() => onPrune(captures)}
                  >
                    <Trash {...ICON} />
                  </button>
                </Tip>
              </div>
            </div>
            {shelfOpen && <MemberTiles id={shelfId} entries={recent} {...tile("closed")} />}
          </div>
        )}
      </>
    );
  }

  return (
    <section
      className="desk-active-card"
      aria-labelledby={renameForm ? undefined : nameId}
      aria-label={renameForm ? label : undefined}
      aria-busy={!view && !viewError && !group.problem ? true : undefined}
    >
      {head}
      {body && (
        <div className="desk-card-body" role="group" aria-label={t("groups.membersLabel", { name: label })}>
          {body}
        </div>
      )}
    </section>
  );
}
