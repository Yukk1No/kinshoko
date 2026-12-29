import { ChevronDown, XSmall } from "kubai-icons-react/line";
import { Fragment, useLayoutEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { Tip } from "../ui/Tip";
import { type ColorSearch, colorGroups, dropColor } from "./colorSearch";
import { Dab } from "./Dab";
import { useColorName } from "./names";

/** 顶栏的查找框收成钮时写不下条件：颜色另占一行。每种都能直接去掉，点一种就展开微调它。 */
export function ColorStrip({
  search,
  count,
  onChange,
  onOpen,
  onClear,
}: {
  search: ColorSearch;
  count: string | null;
  onChange: (next: ColorSearch) => void;
  /** 展开选色区，不给第几种时照旧微调原来那一种。 */
  onOpen: (index?: number) => void;
  onClear: () => void;
}) {
  const { t } = useTranslation("colors");
  const nameOf = useColorName();
  const root = useRef<HTMLDivElement>(null);
  const words = useRef<HTMLDivElement>(null);
  // 写不下名字时只留颜色，这一条始终只有一行。先放开量一遍，再定收不收。
  useLayoutEffect(() => {
    const el = root.current!;
    const measure = () => {
      delete el.dataset.many;
      if (words.current!.scrollWidth > words.current!.clientWidth) el.dataset.many = "";
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  });
  const bit = (i: number) => {
    const name = nameOf(search.list[i].hex);
    return (
      <span className="bit" key={i}>
        <button type="button" className="bit-main" aria-label={t("adjust", { name })} onClick={() => onOpen(i)}>
          <Dab hex={search.list[i].hex} width={22} height={15} />
          <span>{name}</span>
        </button>
        <Tip label={t("remove", { name })}>
          <button
            type="button"
            className="k-token-action is-20 is-condition-action"
            aria-label={t("remove", { name })}
            onClick={() => onChange(dropColor(search, i))}
            data-kubai-trigger
          >
            <XSmall size={12} strokeWidth={1.75} trigger="parent" aria-hidden="true" />
          </button>
        </Tip>
      </span>
    );
  };
  return (
    <div className="color-strip" ref={root} role="group" aria-label={t("title")}>
      <div className="strip-words" ref={words}>
        {colorGroups(search.list).map((group, i) => (
          <Fragment key={group[0]}>
            {i > 0 && <em>{t("and")}</em>}
            <span className="bits" data-any={group.length > 1 || undefined}>
              {group.map((at, k) => (
                <Fragment key={at}>
                  {k > 0 && <em>{t("or")}</em>}
                  {bit(at)}
                </Fragment>
              ))}
            </span>
          </Fragment>
        ))}
      </div>
      <span className="strip-count" role="status">
        {count}
      </span>
      <button type="button" className="k-btn is-quiet is-sm" onClick={onClear}>
        {t("clear")}
      </button>
      <button
        type="button"
        className="k-btn is-quiet is-sm"
        aria-expanded={false}
        onClick={() => onOpen()}
        data-kubai-trigger
      >
        {t("adjustMore")}
        <ChevronDown size={12} strokeWidth={2} trigger="parent" aria-hidden="true" />
      </button>
    </div>
  );
}
