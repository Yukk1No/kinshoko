import { Plus, XSmall } from "kubai-icons-react/line";
import { Fragment, type PointerEvent, useRef } from "react";
import { useTranslation } from "react-i18next";
import { Tip } from "../ui/Tip";
import { type ColorSearch, dropColor, moveColor } from "./colorSearch";
import { Dab } from "./Dab";
import { useColorName } from "./names";

/** 按住一种挪开这么多，才算要放到另一只托盘里。 */
const SLIP = 4;

type Props = { search: ColorSearch; onChange: (next: ColorSearch) => void; compact: boolean };

/**
 * 正在找什么，连起来读是一句话：散在纸上的每种都要有，盛在同一只浅碟里的有一种就行。
 * 点名字微调那一种，叉去掉它；换托盘可以点碟子旁边写着的那一句，也可以直接拖过去。
 */
export function Trays({ search, onChange, compact }: Props) {
  const { t } = useTranslation("colors");
  const nameOf = useColorName();
  const { list, cur } = search;
  const at = list.map((_, i) => i);
  const slip = (i: number) => <Slip key={i} index={i} search={search} onChange={onChange} />;
  const join = (indexes: number[], word: string) =>
    indexes.map((i, k) => (
      <Fragment key={i}>
        {k > 0 && <em>{word}</em>}
        {slip(i)}
      </Fragment>
    ));
  if (list.length === 0) return <span className="cond-say">{t("empty")}</span>;
  if (list.length === 1)
    return (
      <>
        <span className="tray">
          <span className="tray-name">{t("one")}</span>
          {slip(0)}
        </span>
        <span className="cond-say">{t("oneMore")}</span>
      </>
    );
  const all = at.filter((i) => !list[i].any);
  const any = at.filter((i) => list[i].any);
  const name = nameOf(list[cur].hex);
  /** 换一边，写明动的是哪一种。 */
  const take = (toAny: boolean, dish = false) => (
    <Tip label={t(toAny ? "toAnyTip" : "toAllTip", { name })}>
      <button
        type="button"
        className="tray-take"
        aria-label={t(toAny ? "toAny" : "toAll", { name })}
        onClick={() => onChange(moveColor(search, cur, toAny))}
        data-kubai-trigger
      >
        {dish && <Plus size={12} strokeWidth={2} trigger="parent" aria-hidden="true" />}
        <span>{dish ? name : toAny ? t(compact ? "toAnyShort" : "toAny", { name }) : t("toAll", { name })}</span>
      </button>
    </Tip>
  );
  return (
    <>
      {all.length > 0 && (
        <span className="tray" data-any="false">
          {!(compact && list.length > 2) && <span className="tray-name">{t("all")}</span>}
          {join(all, t("and"))}
        </span>
      )}
      {any.length > 0 ? (
        <>
          {all.length > 0 && <em className="tray-and">{t(compact ? "and" : "also")}</em>}
          <span className="tray is-dish" data-any="true">
            <span className="tray-name">{t("any")}</span>
            {join(any, t("or"))}
            {!list[cur].any && take(true, true)}
          </span>
        </>
      ) : (
        <span className="tray is-offer" data-any="true">
          {take(true)}
        </span>
      )}
      {list[cur].any && (
        <span className="tray is-offer" data-any="false">
          {take(false)}
        </span>
      )}
    </>
  );
}

function Slip({ index, search, onChange }: { index: number } & Omit<Props, "compact">) {
  const { t } = useTranslation("colors");
  const nameOf = useColorName();
  const { hex, any } = search.list[index];
  const name = nameOf(hex);
  const on = index === search.cur;
  const el = useRef<HTMLSpanElement>(null);
  const drag = useRef<{ x: number; y: number; moved: boolean; over: HTMLElement | null } | null>(null);

  // 跟手走的位移直接写在元素上；松手时落在另一只托盘里才算数。
  const settle = (event: PointerEvent, land: boolean) => {
    const held = drag.current;
    drag.current = null;
    if (!held || !el.current) return;
    el.current.style.translate = "";
    delete el.current.dataset.held;
    if (held.over) delete held.over.dataset.over;
    if (!held.moved) return;
    event.preventDefault();
    if (land && held.over) onChange(moveColor(search, index, held.over.dataset.any === "true"));
  };
  const onPointerMove = (event: PointerEvent) => {
    const held = drag.current;
    if (!held || !el.current) return;
    const [dx, dy] = [event.clientX - held.x, event.clientY - held.y];
    if (!held.moved && Math.hypot(dx, dy) < SLIP) return;
    if (!held.moved) {
      held.moved = true;
      el.current.dataset.held = "";
      el.current.setPointerCapture(event.pointerId);
    }
    el.current.style.translate = `${dx}px ${dy}px`;
    // 拿着的这一块不挡指针（样式里 pointer-events 关着），底下就是要放进去的托盘
    const tray = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>(".tray[data-any]");
    const over = tray && tray.dataset.any !== String(any) ? tray : null;
    if (over === held.over) return;
    if (held.over) delete held.over.dataset.over;
    if (over) over.dataset.over = "";
    held.over = over;
  };
  return (
    <span
      ref={el}
      className="slip"
      data-on={on || undefined}
      onPointerDown={(event) => {
        if (event.button === 0) drag.current = { x: event.clientX, y: event.clientY, moved: false, over: null };
      }}
      onPointerMove={onPointerMove}
      onPointerUp={(event) => settle(event, true)}
      onPointerCancel={(event) => settle(event, false)}
      onLostPointerCapture={(event) => settle(event, false)}
    >
      <Tip label={t("adjust", { name })}>
        <button
          type="button"
          className="slip-main"
          aria-label={t("adjust", { name })}
          aria-pressed={on}
          onClick={() => onChange({ ...search, cur: index })}
        >
          <Dab hex={hex} width={22} height={15} />
          <span>{name}</span>
        </button>
      </Tip>
      <Tip label={t("remove", { name })}>
        <button
          type="button"
          className="k-token-action is-20 is-condition-action"
          aria-label={t("remove", { name })}
          onClick={() => onChange(dropColor(search, index))}
          data-kubai-trigger
        >
          <XSmall size={12} strokeWidth={1.75} trigger="parent" aria-hidden="true" />
        </button>
      </Tip>
    </span>
  );
}
