import { Popover } from "@base-ui/react/popover";
import { ChevronDown, Folder, FolderSearch, Unplug } from "kubai-icons-react/line";
import { memo, type RefObject, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { WorkspaceScope } from "../bindings/WorkspaceScope";
import { useUiLang } from "../i18n";
import { useBackendMirror } from "../ipc/useBackendMirror";
import { SmartFolderQuery } from "../library/SmartFolderQuery";
import { useSmartFolderScope } from "../library/useSmartFolderScope";
import { folderPath } from "../library/WorkspacePaneRows";
import { useWorkspaceDirectories } from "../library/workspaceDirectoriesMirror";
import { fitLead, type LeadFit } from "../search/fitLead";
import type { SearchLeadSlot } from "../search/SearchBox";
import { SAFE_MODE_KEY, safeModeMirror } from "../state/settings";
import { smartFolderCountsKey, smartFolderCountsMirror } from "../state/smartFolders";
import { Name } from "../ui/Name";
import { ScrollArea } from "../ui/ScrollArea";
import { WarnIcon } from "../ui/WarnIcon";
import type { SmartFolderTopbar } from "./useSmartFolders";

// 查找框最前面写着现在在哪里（design/ui-system/main-window-material.md“顶栏”）：智能文件夹是浮起的纸签，写着名字、
// 收图范围与存好的条件，点开看全部；普通文件夹在同一处平放名字，点不开。这次的查找条件排在放大镜后面，两样分得开。

type Current = NonNullable<SmartFolderTopbar["current"]>;

const ALL: LeadFit = { name: true, scope: true, terms: Infinity, count: false };
const same = (a: LeadFit, b: LeadFit) =>
  a.name === b.name && a.scope === b.scope && a.terms === b.terms && a.count === b.count;

/** 收起的几段仍排在纸签里量宽度，看不见（search-lead.css）。 */
const collapsed = (hidden: boolean) => hidden || undefined;

/**
 * 量各段的自然宽度，决定这点地方写到哪一段；条件的名称晚一步才到，宽度变了再量一次。
 * `held`：卡片开着时纸签写着什么不变，挂在它下面的卡片不跟着挪，关上再量。
 */
function useLeadFit(room: number, state: boolean, onFit: () => void, content: string, held: boolean) {
  const lead = useRef<HTMLButtonElement>(null);
  const [fit, setFit] = useState(ALL);
  // biome-ignore lint/correctness/useExhaustiveDependencies(content): 名字、范围、条件或语言换了，各段要重新认领、重新量
  useLayoutEffect(() => {
    const el = lead.current;
    if (!el || held || room === 0) return;
    const width = (selector: string) => el.querySelector<HTMLElement>(selector)?.offsetWidth ?? 0;
    const terms = [...el.querySelectorAll<HTMLElement>(".smart-folder-query > span")];
    const measure = () => {
      const style = getComputedStyle(el);
      const gap = parseFloat(style.columnGap) || 0;
      // 只剩图标时内边距是 0，照写着字的时候算，否则这一次放不下、下一次又放得下，名字只露出一个字。
      const px = (name: string) => parseFloat(style.getPropertyValue(name)) || 0;
      const pad = px("--lead-start") + px("--lead-end");
      const next = fitLead(
        {
          frame: pad + width(".search-lead-icon") + width(".search-lead-chevron-box") + gap * 2,
          name: el.querySelector<HTMLElement>(".k-name")?.scrollWidth ?? 0,
          scope: width(".search-lead-scope"),
          terms: terms.map((term) => term.offsetWidth),
          count: width(".search-lead-count"),
        },
        room,
        state,
      );
      setFit((last) => (same(last, next) ? last : next));
    };
    measure();
    const observer = new ResizeObserver(measure);
    for (const part of [...terms, ...el.querySelectorAll(".search-lead-scope, .search-lead-count")])
      observer.observe(part);
    return () => observer.disconnect();
  }, [room, state, content, held]);
  // 纸签的宽度定了，查找框再按剩下的地方排这次的条件。
  // biome-ignore lint/correctness/useExhaustiveDependencies(fit): 写到哪一段变了，宽度才变
  useLayoutEffect(onFit, [fit, onFit]);
  // 写着的几段没变，字也会变宽（条件的名称后到、范围改名）：照实际宽度再排一次。
  useLayoutEffect(() => {
    const el = lead.current;
    if (!el) return;
    const observer = new ResizeObserver(onFit);
    observer.observe(el);
    return () => observer.disconnect();
  }, [onFit]);
  return { lead, fit };
}

/** 点开纸签的卡片：几张、从哪里收图、全部条件，以及编辑条件。 */
function SmartFolderCard({
  current: { folder, libraryId, safe, edit, widen },
  close,
}: {
  current: Current;
  close: () => void;
}) {
  const { t } = useTranslation("library");
  const { t: label } = useTranslation("library", { keyPrefix: "smartFolders.dialog" });
  const lang = useUiLang();
  const { offline, invalid, target } = useSmartFolderScope(folder, libraryId, safe);
  const lens = useBackendMirror(safeModeMirror, SAFE_MODE_KEY).value?.generation;
  const counts = useBackendMirror(
    smartFolderCountsMirror,
    smartFolderCountsKey(libraryId, safe, lens ?? 0, lang),
    lens !== undefined && !offline && !invalid,
  );
  const count = counts.error ? undefined : counts.value?.find((row) => row.id === folder.id)?.count;
  const whole = folder.scope.kind === "library";
  return (
    <>
      <div className="search-lead-card-head">
        <FolderSearch size={16} trigger="none" strokeWidth={1.75} aria-hidden="true" />
        <Name>{folder.name}</Name>
        {offline ? (
          <span className="search-lead-card-count">{t("scope.offline")}</span>
        ) : (
          count !== undefined && <span className="search-lead-card-count tabular">{label("images", { count })}</span>
        )}
      </div>
      <ScrollArea lane="menu" className="search-lead-card-body">
        <dl>
          {(invalid || whole || target) && (
            <div>
              <dt className="k-description">{label("scope")}</dt>
              {invalid ? (
                <dd>
                  <span className="search-lead-card-warn">
                    <WarnIcon size={14} />
                    {target ? label("unavailable") : label("gone")}
                  </span>
                  <button
                    type="button"
                    className="k-btn is-quiet is-sm"
                    disabled={offline}
                    onClick={() => {
                      close();
                      widen();
                    }}
                  >
                    <span className="k-label">{label("useWhole")}</span>
                  </button>
                </dd>
              ) : (
                <dd>
                  {whole ? label("whole") : target?.path}
                  {!whole && (
                    <span className="k-description">
                      {label(folder.scope.kind === "folder" ? "children" : "smartHint")}
                    </span>
                  )}
                </dd>
              )}
            </div>
          )}
          {folder.query.conditions.length > 0 && (
            <div>
              <dt className="k-description">{label("conditions")}</dt>
              <dd>
                <SmartFolderQuery query={folder.query} libraryId={libraryId} safe={safe} />
              </dd>
            </div>
          )}
        </dl>
      </ScrollArea>
      <div className="search-lead-card-foot">
        <button
          type="button"
          className="k-btn"
          disabled={offline}
          onClick={() => {
            close();
            edit();
          }}
        >
          <span className="k-label">{t("smartFolders.editQuery")}</span>
        </button>
      </div>
    </>
  );
}

/** 智能文件夹的纸签。`room` 是它最多能占的宽度；0 表示连图标都放不下，整段让开，在侧栏里看。 */
export const SmartFolderLead = memo(function SmartFolderLead({
  current,
  memory,
  room,
  onFit,
}: { current: Current; memory?: RefObject<{ focused: boolean; open: boolean } | null> } & SearchLeadSlot) {
  const { folder, libraryId, safe } = current;
  const { t } = useTranslation("workspace");
  const { t: library } = useTranslation("library");
  const { t: label } = useTranslation("library", { keyPrefix: "smartFolders.dialog" });
  const lang = useUiLang();
  const [open, setOpen] = useState(false);
  const { offline, invalid, known, target } = useSmartFolderScope(folder, libraryId, safe);
  const state = offline ? "offline" : invalid ? "invalid" : undefined;
  const scope = offline
    ? library("scope.offline")
    : invalid
      ? label("unavailable")
      : folder.scope.kind === "library"
        ? label("whole")
        : known
          ? label("only", { name: target?.name ?? "…" })
          : null;
  const total = folder.query.conditions.length;
  const content = JSON.stringify([folder.name, scope, folder.query, lang]);
  const { lead, fit } = useLeadFit(room, !!state, onFit, content, open);
  const away = room === 0;
  // 纸签让开时，挂在它下面的卡片一起关上。
  if (away && open) setOpen(false);
  useLayoutEffect(() => {
    const trigger = lead.current;
    if (!memory || !trigger) return;
    if (memory.current?.open) setOpen(true);
    else if (memory.current?.focused) trigger.focus({ preventScroll: true });
    // 旧位置卸载前记下状态，新位置在绘制前接回。条件卡的焦点由 Popover 管理。
    return () => {
      memory.current = {
        focused: document.activeElement === trigger,
        open: trigger.getAttribute("aria-expanded") === "true",
      };
    };
  }, [lead, memory]);
  const rest = total - Math.min(fit.terms, total);
  const saved = fit.scope || fit.terms > 0 || fit.count;
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger
        ref={lead}
        className="search-lead"
        data-state-tone={state}
        data-bare={fit.name || saved ? undefined : ""}
        data-away={away || undefined}
        style={{ maxWidth: Number.isFinite(room) ? room : undefined }}
        aria-label={[folder.name, scope].filter(Boolean).join(" ")}
        data-kubai-trigger
      >
        <span className="search-lead-icon">
          {offline ? (
            <Unplug size={14} strokeWidth={1.75} trigger="none" aria-hidden="true" />
          ) : invalid ? (
            <WarnIcon size={14} />
          ) : (
            <FolderSearch size={14} strokeWidth={1.75} trigger="parent" aria-hidden="true" />
          )}
        </span>
        <span className="search-lead-text">
          <span className="search-lead-name" data-collapsed={collapsed(!fit.name)}>
            <Name>{folder.name}</Name>
          </span>
          <span className="search-lead-saved" data-empty={saved ? undefined : ""} data-alone={collapsed(!fit.name)}>
            {scope !== null && (
              <span className="search-lead-scope" data-collapsed={collapsed(!fit.scope)}>
                {scope}
              </span>
            )}
            {!state && total > 0 && (
              <>
                <SmartFolderQuery query={folder.query} libraryId={libraryId} safe={safe} shown={fit.terms} />
                {fit.terms > 0 && rest > 0 && <span className="tabular">+{rest}</span>}
                <span className="search-lead-count" data-collapsed={collapsed(!fit.count)}>
                  {t("smartFolders.savedCount", { count: total })}
                </span>
              </>
            )}
          </span>
        </span>
        <span className="search-lead-chevron-box">
          <ChevronDown className="k-chevron" size={12} strokeWidth={2} trigger="none" aria-hidden="true" />
        </span>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner className="k-positioner" side="bottom" align="start" sideOffset={8}>
          <Popover.Popup className="k-popup search-lead-card" aria-label={folder.name}>
            <SmartFolderCard current={current} close={() => setOpen(false)} />
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
});

/** 名字放不下两三个字时，普通文件夹这一段整个让开：侧栏里还看得到。 */
const PLACE_MIN = 64;

/** 普通文件夹的名字：平放，没有条件，点不开。不在文件夹里时什么都不写。 */
export const FolderLead = memo(function FolderLead({
  scope,
  safe,
  room,
  onFit,
}: { scope: WorkspaceScope; safe: boolean } & SearchLeadSlot) {
  const inside =
    scope.kind === "library" && (scope.scope.kind === "folder" || scope.scope.kind === "folderTree")
      ? { libraryId: scope.libraryId, id: scope.scope.id }
      : null;
  const folders = useWorkspaceDirectories(safe, !!inside).value?.providers.find(
    (p) => p.registration.library.id === inside?.libraryId,
  )?.sidebar?.folders;
  const name = inside && folders ? folderPath(folders, inside.id)?.at(-1) : undefined;
  const shown = name && room >= PLACE_MIN ? name : undefined;
  // biome-ignore lint/correctness/useExhaustiveDependencies: 名字换了、收起了，查找框剩下的地方就变了
  useLayoutEffect(onFit, [shown, room, onFit]);
  if (!shown) return null;
  return (
    <span className="search-lead is-place" style={{ maxWidth: Number.isFinite(room) ? room : undefined }}>
      <span className="search-lead-icon">
        <Folder size={14} strokeWidth={1.75} trigger="none" aria-hidden="true" />
      </span>
      <Name>{shown}</Name>
    </span>
  );
});
