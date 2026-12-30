import { noOverlayOpen } from "../keymap/overlay";
import { usePageKeymap } from "../keymap/usePageKeymap";
import { memo, useCallback, useLayoutEffect, useRef, useState } from "react";
import type { KeyboardEvent, MouseEvent } from "react";
import type { Condition } from "../bindings/Condition";
import type { ConditionTree } from "../bindings/ConditionTree";
import type { SearchInput } from "../bindings/SearchInput";
import type { SimilarTag } from "../bindings/SimilarTag";
import type { TagLabel } from "../bindings/TagLabel";
import type { TermInput } from "../bindings/TermInput";
import type { ReactNode, RefObject } from "react";
import { Popover } from "@base-ui/react/popover";
import { Ban, Search, XSmall } from "kubai-icons-react/line";
import { useTranslation } from "react-i18next";
import { Combobox, Highlight, type ComboboxOption } from "../ui/Combobox";
import { ExactToggle } from "./ExactToggle";
import { searchTagOptions } from "./tagOptions";
import { chipsThatFit, colorRoom, leadRoom, SUMMARY_WIDTH } from "./fitChips";
import { RatingName, ratingName, tagName } from "./tagLabel";
import { TermView } from "./TermView";
import { isScopeTerm, ScopeTermName } from "./ScopeTermName";
import { Menu, MenuItem, MenuLabel, MenuPopup } from "../ui/Menu";
import { ScrollArea } from "../ui/ScrollArea";
import { useUiLang } from "../i18n";
import { lensKey, useCandidates, useRatingCandidates, type Lens } from "./useCandidates";
import { setTagApprox, editSharedApprox } from "../ipc";
import { AddSimilar } from "./AddSimilar";
import { inputLabel, resolvedTerm } from "./termResolution";
import { escapeKey } from "../keymap/escape";

export { TagMarks, tagName, untranslatedHint } from "./tagLabel";

type Place = { condition: number; term: number };

/** 查找框最前面那一段（现在在哪个文件夹里）：最多占 `room` 宽，自己决定写多少；宽度定了调 `onFit`，查找框再排条件。 */
export type SearchLeadSlot = { room: number; onFit: () => void };

/** 几项任一的条件从这个项数起，收起时写项数与含义（#516）；更短的列表照旧是“+n”。 */
const SUMMARY_TERMS = 3;

function SummaryNames({ names, separator }: { names: string[]; separator: string }) {
  const frame = useRef<HTMLSpanElement>(null);
  const row = useRef<HTMLSpanElement>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: 标签间的宽度变化可能抵消，总宽没变也要重新量
  useLayoutEffect(() => {
    const viewport = frame.current;
    const items = row.current;
    if (!viewport || !items) return;
    let hidden: Element | undefined;
    const fit = () => {
      hidden?.removeAttribute("data-summary-overflow");
      hidden = undefined;
      let remaining = viewport.getBoundingClientRect().width;
      for (const item of items.children) {
        remaining -= item.getBoundingClientRect().width;
        if (remaining >= 0) continue;
        hidden = item;
        item.setAttribute("data-summary-overflow", "");
        break;
      }
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(viewport);
    observer.observe(items);
    return () => {
      observer.disconnect();
      hidden?.removeAttribute("data-summary-overflow");
    };
  }, [names, separator]);

  return (
    <span className="search-more-names" aria-hidden="true" ref={frame}>
      <span className="search-more-names-row" ref={row}>
        {names.map((name, index) => (
          <span key={index}>{index === 0 ? name : separator + name}</span>
        ))}
      </span>
    </span>
  );
}

type Props = {
  workspace?: boolean;
  libraryId: string;
  /** 浏览视角：安全模式是否开启（界面当前的状态，切换的这一刻就变）。 */
  safe: boolean;
  /** 词表代次：词表、图片或安全模式变化时递增，候选随之重新取得。 */
  generation: number;
  input: SearchInput;
  /** 当前条件的可见条件树（Search 解析结果）；还没解析好时为空。 */
  tree: ConditionTree | null;
  /** 在相近标签旁标出来源（内置／个人），设置中开启。 */
  showSource: boolean;
  onChange: (input: SearchInput) => void;
  onError: (error: unknown) => void;
  /** 精确查找开关前面的东西（#607）：顶栏放张数与标签分组。 */
  extras?: ReactNode;
  /** 放大镜前面的一段：现在在哪个文件夹里、智能文件夹存着的条件（Item #176），不算进查找条件。 */
  lead?: (slot: SearchLeadSlot) => ReactNode;
  /** 临时的颜色条件，排在条件标签后面：写全的几块，与放不下（或选色区开着）时的角标。 */
  colors?: { full: ReactNode; brief: ReactNode } | null;
  /** 输入框里的提示文字；不给时写“查找标签或文字”。 */
  placeholder?: string;
  /** 输入框的可访问名称；不给时写“查找参考图”。 */
  label?: string;
  /** 放在表单里（智能文件夹对话框）：条件换行全部列出，不收进“+n”，也没有放大镜。 */
  form?: boolean;
  inputRef?: RefObject<HTMLInputElement | null>;
  /** 按 Ctrl+F 或 / 走到这个查找框；所在的页藏起时不给。 */
  hotkey?: boolean;
  /** 按了这两个键之后做什么；不给时焦点放进输入框。 */
  onHotkey?: () => void;
};

const SEARCH_KEYS = ["main.search"] as const;

/**
 * 搜索框：条件以标签块显示，各条件同时满足。打字时下拉第一行是“查找‘X’”（按文字匹配），
 * 下面是匹配的内容分级（标明“分级”，#161），再按命名空间与别名列出候选标签。回车或单击加
 * 一个新条件；Alt+回车或 Ctrl 单击把它加进上一个条件，作为“任一”。标签块上可以排除或去掉条件。
 *
 * 近似查找默认开启：标签块里列出展开的相近标签。关掉一个时选“只这次”或“以后都不展开”
 * （记进个人近似对应表）；“＋”从可见标签里挑一个加为相近；“精确查找”一键不展开。
 */
export const SearchBox = memo(function SearchBox({
  libraryId,
  safe,
  generation,
  input,
  tree,
  showSource,
  onChange,
  onError,
  workspace = false,
  extras,
  lead,
  colors = null,
  hotkey = false,
  onHotkey,
  placeholder,
  label,
  form = false,
  inputRef,
}: Props) {
  const { t } = useTranslation("search");
  const uiLang = useUiLang();
  const [text, setText] = useState("");
  const lens: Lens = { libraryId, safe, generation, workspace };
  const candidates = useCandidates(lens, text);
  const ratings = useRatingCandidates(lens, text);
  const context = lensKey(lens, "");

  // 放不下的条件标签收进“+n”（#222）：只在条件、条件树、附加区或查找框宽度变化时量一次，空条件时直接跳过 DOM 读取。
  const root = useRef<HTMLDivElement>(null);
  /** 条件里能写出名字的各项（已删除的标签不算）。 */
  const termNames = (i: number) =>
    input.conditions[i].any.flatMap((item) => {
      const condition = tree?.conditions[i];
      const term = condition && resolvedTerm(condition, item);
      if (!term) return [];
      if (term.kind === "tag") return [tagName(term.tag)];
      if (term.kind === "rating") return [ratingName(term.rating)];
      if (term.kind === "text") return [t("quoted", { text: term.text })];
      return term.kind === "taggingUnfinished" ? [t("taggingUnfinished")] : [];
    });
  /** 前 `hidden` 个收起的条件里，最靠近末尾的长“任一”条件；没有时为 -1。 */
  const summaryAt = (hidden: number) => {
    for (let i = hidden - 1; i >= 0; i--) if (termNames(i).length >= SUMMARY_TERMS) return i;
    return -1;
  };
  const summaryLead = (i: number, count: number) => t(input.conditions[i].negate ? "noneOf" : "anyOf", { count });
  const ownField = useRef<HTMLInputElement>(null);
  const field = inputRef ?? ownField;
  usePageKeymap(SEARCH_KEYS, () => (onHotkey ? onHotkey() : field.current?.focus()), {
    disabled: !hotkey,
    when: noOverlayOpen,
  });
  const [fit, setFit] = useState(Infinity);
  const [room, setRoom] = useState(Infinity);
  const [brief, setBrief] = useState(false);
  /** 最前面写着文件夹时，开始打字的这一刻起先保证输入框，收回那一段。 */
  const typing = !!lead && text !== "";
  const measure = useRef(() => {});
  measure.current = () => {
    const painted = colorRoom(root.current, input.conditions.length);
    setBrief(painted.brief);
    if (lead) setRoom(leadRoom(root.current, typing, uiLang, painted.taken));
    if (form || input.conditions.length === 0) return setFit(Infinity);
    let shown = chipsThatFit(root.current, undefined, typing, painted.taken);
    // 收起按钮要写几项任一时比“+n”宽：按它再量一次，末尾的标签块让出位置。
    if (summaryAt(input.conditions.length - shown) >= 0)
      shown = chipsThatFit(root.current, SUMMARY_WIDTH, typing, painted.taken);
    setFit(shown);
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: 只在条件、条件树、来源标记、两头的附加区或界面语言变化时量一次宽度
  useLayoutEffect(() => {
    measure.current();
  }, [input.conditions, tree, showSource, extras, lead, colors, uiLang, typing]);
  useLayoutEffect(() => {
    if (!root.current) return;
    const observer = new ResizeObserver(() => measure.current());
    observer.observe(root.current);
    return () => observer.disconnect();
  }, []);

  const onFit = useCallback(() => measure.current(), []);

  // 第一行“查找‘X’”按文字匹配，下面是匹配的内容分级，再是候选标签。
  const query = text.trim();
  const rows: (ComboboxOption & { term: TermInput })[] = query
    ? [
        {
          id: "text",
          icon: <Search size={14} strokeWidth={1.75} trigger="none" />,
          label: t("findText", { text: query }),
          term: { kind: "text", text: query, dismissed: [] },
        },
        ...ratings.map((r) => ({
          id: `rating-${r.rating.ratings.join("-")}`,
          label: <RatingName rating={r.rating} />,
          via: r.via ? (
            <>
              {t("ratingVia")} <Highlight text={r.via} query={query} />
            </>
          ) : undefined,
          term: { kind: "rating" as const, ratings: r.rating.ratings },
        })),
        ...searchTagOptions(candidates, query).map((option) => ({
          ...option,
          term: { kind: "tag" as const, id: option.tag.id, dismissed: [] },
        })),
      ]
    : [];

  const change = (conditions: SearchInput["conditions"]) => onChange({ ...input, conditions });

  const add = (term: TermInput, alternative: boolean) => {
    const conditions = [...input.conditions];
    const last = conditions.at(-1);
    if (alternative && last) {
      conditions[conditions.length - 1] = { ...last, any: [...last.any, term] };
    } else {
      conditions.push({ any: [term], negate: false });
    }
    change(conditions);
    setText("");
  };

  // 回车加 Alt、单击加 Ctrl：加进上一个条件，作为“任一”。
  const pick = (row: (typeof rows)[number], e: KeyboardEvent | MouseEvent) =>
    add(row.term, e.type === "keydown" ? e.altKey : e.ctrlKey || e.metaKey);

  const toggle = (i: number) => change(input.conditions.map((c, j) => (j === i ? { ...c, negate: !c.negate } : c)));
  const remove = (i: number) => change(input.conditions.filter((_, j) => j !== i));

  /** “只这次”：只在这一项里不展开这个相近标签。 */
  const dismissOnce = ({ condition, term, similar }: Place & { similar: SimilarTag }) => {
    change(
      input.conditions.map((c, i) =>
        i !== condition
          ? c
          : {
              ...c,
              any: c.any.map((t, j) =>
                j === term && (t.kind === "tag" || t.kind === "text")
                  ? { ...t, dismissed: [...t.dismissed, similar.tag.id] }
                  : t,
              ),
            },
      ),
    );
  };

  /** “以后都不展开”：每一对都记为不相近；词表变化后条件会重新解析。 */
  const dismissForever = (similar: SimilarTag) => {
    (workspace
      ? editSharedApprox(
          { kind: "set", rules: similar.of.map((id) => ({ a: id, b: similar.tag.id, relation: "notSimilar" })) },
          safe,
        )
      : Promise.all(similar.of.map((id) => setTagApprox(libraryId, id, similar.tag.id, "notSimilar")))
    ).catch((e) => onError(e));
  };

  const addSimilar = (to: TagLabel, tag: TagLabel) => {
    (workspace
      ? editSharedApprox({ kind: "set", rules: [{ a: to.id, b: tag.id, relation: "similar" }] }, safe)
      : setTagApprox(libraryId, to.id, tag.id, "similar")
    ).catch((e) => onError(e));
  };

  /**
   * 一个条件的标签块；收起的标签块（`collapsed`）只占位量宽度，看不见也点不到。
   * `last`：“+n”浮层里仅剩的一个，去掉后浮层随之消失，焦点交回输入框。
   */
  const chip = (c: SearchInput["conditions"][number], i: number, collapsed = false, last = false, overflow = false) => {
    const resolved: Condition | undefined = tree?.conditions[i];
    const terms = c.any.map((input, j) => ({ input, place: j, term: resolved && resolvedTerm(resolved, input) }));
    const visible = resolved ? terms.filter((x) => x.term) : terms;
    // 几个标签任一（比如按分组的“任一成员”）时只列标签名：相近标签照样参与查找，但列出来太长，读不过来。
    const brief = visible.length > 1;
    // 顶栏浮层里含标签的两项条件也写明含义。相近标签只说明查找范围，不计入手选项数。
    const tagGroup = overflow && !form && brief && visible.some(({ term }) => term?.kind === "tag");
    const lead =
      tagGroup || (overflow && resolved && visible.length >= SUMMARY_TERMS) ? summaryLead(i, visible.length) : null;
    const similar =
      tagGroup &&
      visible.some(({ term }) => (term?.kind === "tag" || term?.kind === "text") && term.similar.length > 0);
    const scope = similar
      ? t(c.negate ? "excludeSimilar" : "includeSimilar")
      : tagGroup && input.exact
        ? t("exact")
        : null;
    return (
      <li
        key={i}
        className={`k-token is-28 is-condition ${overflow ? "is-multiline" : "is-topbar"}`}
        data-negate={c.negate || undefined}
        data-collapsed={collapsed || undefined}
        aria-hidden={collapsed || undefined}
        inert={collapsed || undefined}
      >
        {lead ? (
          <span className="search-condition-lead">
            {lead}
            {scope && <span className="k-description search-condition-scope"> {scope}</span>}
          </span>
        ) : (
          c.negate && <span className="search-condition-not">{t("not")}</span>
        )}
        {visible.length === 0 ? (
          <span className="search-condition-missing">{t("missingTag")}</span>
        ) : (
          visible.map(({ input, place, term }, k) => (
            <span key={place} className="search-term">
              {k > 0 && (
                <span className="search-condition-or">
                  <span aria-hidden="true">{t("or")}</span>
                  <span className="sr-only">{t("orSpoken")}</span>
                </span>
              )}
              {term && isScopeTerm(term) ? (
                <ScopeTermName term={term} input={input} safe={safe} />
              ) : term ? (
                <TermView
                  term={term}
                  showSource={showSource}
                  brief={brief}
                  // 菜单与浮层随视角（图库、安全模式、词表代次）重建：视角变了就收起。
                  dismiss={(similar, button) => (
                    <Menu.Root key={context} modal={false}>
                      <Menu.Trigger render={button} />
                      <MenuPopup label={t("dismiss.label")}>
                        <MenuLabel>{t("dismiss.prompt", { name: tagName(similar.tag) })}</MenuLabel>
                        <MenuItem
                          icon={<XSmall size={16} strokeWidth={1.75} trigger="parent" />}
                          onClick={() => dismissOnce({ condition: i, term: place, similar })}
                        >
                          {t("dismiss.once")}
                        </MenuItem>
                        <MenuItem
                          icon={<Ban size={16} strokeWidth={1.75} trigger="parent" />}
                          onClick={() => dismissForever(similar)}
                        >
                          {t("dismiss.forever")}
                        </MenuItem>
                      </MenuPopup>
                    </Menu.Root>
                  )}
                  add={(to, button) => (
                    <AddSimilar
                      key={context}
                      lens={lens}
                      to={to}
                      button={button}
                      onPick={(tag) => addSimilar(to, tag)}
                    />
                  )}
                />
              ) : (
                <span>{inputLabel(input)}</span>
              )}
            </span>
          ))
        )}
        <button
          type="button"
          className="k-token-action is-20 is-condition-action"
          aria-label={c.negate ? t("include") : t("exclude")}
          aria-pressed={c.negate}
          data-kubai-trigger
          onClick={() => toggle(i)}
        >
          <Ban size={14} strokeWidth={1.75} trigger="parent" aria-hidden="true" />
        </button>
        <button
          type="button"
          className="k-token-action is-20 is-condition-action"
          aria-label={t("remove")}
          data-kubai-trigger
          onClick={() => {
            remove(i);
            if (last || form) field.current?.focus();
          }}
        >
          <XSmall size={14} strokeWidth={1.75} trigger="parent" aria-hidden="true" />
        </button>
      </li>
    );
  };

  const hiddenCount = Math.max(input.conditions.length - fit, 0);
  const showMatchAll =
    hiddenCount > 1 &&
    hiddenCount === input.conditions.length &&
    tree?.conditions.some((c) => c.any.some((term) => term.kind === "tag")) &&
    input.conditions.every((_, i) => termNames(i).length > 0);
  const summarized = summaryAt(hiddenCount);
  const summary = () => {
    const names = termNames(summarized);
    const lead = summaryLead(summarized, names.length);
    const others = hiddenCount - 1;
    const spoken = t("summaryLabel", { summary: lead, names: names.join(` ${t("orSpoken")} `) });
    return {
      label: others ? t("summaryMore", { label: spoken, more: t("hiddenConditions", { count: others }) }) : spoken,
      content: (
        <>
          <span className="search-condition-lead is-full">{lead}</span>
          <span className="search-condition-lead is-short">
            {t(input.conditions[summarized].negate ? "noneShort" : "anyShort")}
          </span>
          <SummaryNames names={names} separator={t("listSeparator")} />
          {others > 0 && <span className="search-more-others">+{others}</span>}
        </>
      ),
    };
  };
  const more = summarized >= 0 ? summary() : null;
  return (
    <div
      className={form ? "search is-form" : "search"}
      ref={root}
      data-summary={more ? true : undefined}
      data-colors={colors ? (brief ? "brief" : "full") : undefined}
    >
      {lead?.({ room, onFit })}
      {!form && <Search className="search-icon" size={16} strokeWidth={1.75} trigger="none" aria-hidden="true" />}
      <ul className="search-chips" aria-label={t("conditions")}>
        {hiddenCount > 0 && (
          <li className="search-more">
            <Popover.Root>
              <Popover.Trigger
                className="search-more-btn"
                aria-label={more?.label ?? t("hiddenConditions", { count: hiddenCount })}
                // 很窄且正在打字时按钮退回“+n”，把地方让给输入框（search-bar.css）。
                data-count={more ? `+${hiddenCount}` : undefined}
                // 打字时点它：焦点先留在输入框，按钮按下到松开之间不改宽度，这一下才点得中。
                onMouseDown={(e) => {
                  if (document.activeElement === field.current) e.preventDefault();
                }}
                data-negate={(summarized >= 0 && input.conditions[summarized].negate) || undefined}
              >
                {more?.content ?? `+${hiddenCount}`}
              </Popover.Trigger>
              <Popover.Portal>
                <Popover.Positioner className="k-positioner" side="bottom" align="start" sideOffset={8}>
                  <Popover.Popup className="k-popup search-more-pop" aria-label={t("collapsedConditions")}>
                    {showMatchAll && (
                      <Popover.Description className="k-section-label search-condition-match">
                        {t("matchAll")}
                      </Popover.Description>
                    )}
                    <ScrollArea lane="menu">
                      <ul className="search-chips">
                        {input.conditions
                          .slice(0, hiddenCount)
                          .map((c, i) => chip(c, i, false, hiddenCount === 1, true))}
                      </ul>
                    </ScrollArea>
                  </Popover.Popup>
                </Popover.Positioner>
              </Popover.Portal>
            </Popover.Root>
          </li>
        )}
        {input.conditions.map((c, i) => chip(c, i, i < hiddenCount, false, form))}
        {colors?.full}
        {colors && <li className="color-sum">{colors.brief}</li>}
      </ul>
      <div className="search-field">
        <Combobox
          bare
          anchor={root}
          inputRef={field}
          label={label ?? t("label")}
          placeholder={placeholder ?? t("placeholder")}
          value={text}
          options={rows}
          onValueChange={setText}
          onSelect={pick}
          onBackspaceEmpty={() => input.conditions.length && change(input.conditions.slice(0, -1))}
          // Esc 先清掉打了一半的字；外面的对话框收不到这一次，再按一次才关。
          onKeyDown={(e) => {
            if (text && escapeKey(e)) setText("");
          }}
        />
      </div>
      {extras && <div className="search-extras">{extras}</div>}
      <ExactToggle exact={input.exact} onChange={(exact) => onChange({ ...input, exact })} />
    </div>
  );
});
