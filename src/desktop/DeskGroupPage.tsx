import { useCallback, useRef, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Pin } from "kubai-icons-react/line";
import type { GroupSummary } from "../bindings/GroupSummary";
import type { ReferenceGroupView } from "../bindings/ReferenceGroupView";
import { formatNumber } from "../i18n/format";
import { describeCommandError, errorText } from "../ipc/commandError";
import { EmptyState } from "../ui/EmptyState";
import { RetryNotice } from "../ui/RetryNotice";
import { ScrollArea } from "../ui/ScrollArea";
import { Tip } from "../ui/Tip";
import { WarnIcon } from "../ui/WarnIcon";
import { useFocusAfter } from "./deskFocus";
import { DeskLayout } from "./DeskLayout";
import { entriesOf, isClosed, type Entry, type TileRegion } from "./groupMembers";
import { groupLabel } from "./groupLabel";
import { MemberPlates } from "./MemberPlates";

/** 一块的头：名字、张数，右边是这一块的动作。滚过去贴在顶上，还没滚到时贴在底边（desk-groups.css）。 */
function ShelfHead({ title, count, children }: { title: string; count: number; children?: ReactNode }) {
  return (
    <div className="desk-shelf-head">
      <h2 className="desk-shelf-title">
        <span className="k-label">{title}</span>
        <span className="desk-shelf-count k-label">{formatNumber(count)}</span>
      </h2>
      {children}
    </div>
  );
}

/**
 * 桌面上那组的成员（design/ui-system/interaction-flows/reference-groups.md）：白纸上的图在桌面上，沙色托盘里的不在。
 * 托盘头右边的“全部钉上”不随图滚走；整组都不在桌面上时，它是本页唯一的实底按钮。
 */
export function DeskGroupPage({
  group,
  view,
  viewError,
  libraryNames,
  onRetry,
  onShow,
  onRemove,
  onRepinAll,
}: {
  group: GroupSummary;
  /** 成员视图；还没读回来时为 `undefined`。 */
  view: ReferenceGroupView | undefined;
  viewError: unknown;
  libraryNames: ReadonlyMap<string, string>;
  onRetry: () => void;
  onShow: (entry: Entry) => void;
  onRemove: (entry: Entry, region: TileRegion) => void;
  onRepinAll: () => void;
}) {
  const { t } = useTranslation("desktop");
  const page = useRef<HTMLDivElement>(null);
  const focusAfter = useFocusAfter(page);
  const entries = view ? entriesOf(view) : [];
  const pinned = entries.filter((e) => !isClosed(e));
  const closed = entries.filter(isClosed);
  // 还有图在桌面上时，刚关的在前；整组都不在时照参考组里的先后。
  const shelved =
    pinned.length > 0 ? closed.toSorted((a, b) => (b.member.closedAt ?? 0) - (a.member.closedAt ?? 0)) : closed;
  const plates = (region: TileRegion, shown: Entry[]) => (
    <MemberPlates
      entries={shown}
      total={entries.length}
      groupId={group.id}
      libraryNames={libraryNames}
      onShow={onShow}
      onRemove={(entry) => onRemove(entry, region)}
    />
  );

  const missing = (entry: Entry) => entry.status.state.kind === "unavailable";
  const pinnedMissing = pinned.find(missing);
  const retryId = (pinnedMissing ?? shelved.find(missing))?.member.id;
  // 等按钮真的卸载再安排焦点，移动盘重连慢也不会耗尽 useFocusAfter 的等待时间。
  const retryRef = useCallback(
    (button: HTMLButtonElement | null) => {
      if (!button) return;
      return () => {
        if (document.activeElement !== button) return;
        focusAfter((root) => {
          if (button.isConnected) return null;
          const tiles = [...root.querySelectorAll<HTMLElement>(".desk-plate-body")];
          return (
            tiles.find((tile) => tile.closest<HTMLElement>("[data-member]")?.dataset.member === retryId) ??
            tiles[0] ??
            root
          );
        });
      };
    },
    [focusAfter, retryId],
  );
  const retry = (
    <button ref={retryRef} type="button" className="k-btn is-quiet is-sm desk-shelf-act" onClick={onRetry}>
      <span className="k-label">{t("deskPanel.retry")}</span>
    </button>
  );
  let body: ReactNode = null;
  if (group.problem) {
    body = (
      <p className="desk-page-problem">
        <WarnIcon />
        {describeCommandError(group.problem)}
      </p>
    );
  } else if (!view) {
    body = viewError ? (
      <RetryNotice variant="inline" reason={errorText(viewError)} label={t("deskPanel.retry")} onRetry={onRetry} />
    ) : null;
  } else if (entries.length === 0) {
    body = <EmptyState size="list" title={t("deskPanel.groupEmpty")} />;
  }

  return (
    <ScrollArea className="desk-scroll-area">
      <div
        ref={page}
        tabIndex={-1}
        className="desk-scroll"
        role="group"
        aria-label={t("groups.membersLabel", { name: groupLabel(group) })}
        aria-busy={!view && !viewError && !group.problem ? true : undefined}
      >
        {body && <div className="desk-page-note">{body}</div>}
        {pinned.length > 0 && (
          <>
            <div className="desk-stick">
              <ShelfHead title={t("deskPanel.onDesk")} count={pinned.length}>
                {pinnedMissing && retry}
                {pinned.length >= 2 && pinned.length <= 4 && <DeskLayout key={group.id} groupId={group.id} />}
              </ShelfHead>
            </div>
            <div className="desk-sheet" data-region="pinned">
              {plates("pinned", pinned)}
            </div>
          </>
        )}
        {shelved.length > 0 && (
          <>
            <div className="desk-stick is-tray">
              <ShelfHead title={t("deskPanel.offDesk")} count={shelved.length}>
                {!pinnedMissing && retryId !== undefined && retry}
                <Tip label={t("deskPanel.repinAll")}>
                  <button
                    type="button"
                    className={`k-btn is-sm desk-repin-all${pinned.length === 0 ? " is-primary" : ""}`}
                    aria-label={t("deskPanel.repinAll")}
                    data-kubai-trigger
                    onClick={onRepinAll}
                  >
                    <Pin size={16} strokeWidth={1.75} trigger="parent" />
                  </button>
                </Tip>
              </ShelfHead>
            </div>
            <div className={`desk-tray${pinned.length === 0 ? " is-only" : ""}`} data-region="closed">
              {plates("closed", shelved)}
            </div>
          </>
        )}
      </div>
    </ScrollArea>
  );
}
