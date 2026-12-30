import { XSmall } from "kubai-icons-react/line";
import { useTranslation } from "react-i18next";
import { Tip } from "../ui/Tip";
import { type ColorSearch, colorGroups, dropGroup } from "./colorSearch";
import { Dab } from "./Dab";
import { anyOf, useColorName } from "./names";

type Props = {
  search: ColorSearch;
  /** 选色区开着：颜色都在下面摆着，顶栏只留角标，不写两份。 */
  open: boolean;
  onChange: (next: ColorSearch) => void;
  /** 展开或收起选色区；给了第几种就微调那一种。 */
  onOpen: (open: boolean, index?: number) => void;
};

/** 顶栏上的角标：几笔颜料叠在一起，写着几种。选色区开着时点它收起，写不下全部条件时点它展开。 */
export function ColorBadge({ search, open, onOpen }: Props) {
  const { t } = useTranslation("colors");
  const nameOf = useColorName();
  const count = search.list.length;
  const said = colorGroups(search.list)
    .map((group) =>
      anyOf(
        t,
        group.map((i) => nameOf(search.list[i].hex)),
      ),
    )
    .join(t("listSeparator"));
  return (
    <Tip label={said}>
      <button
        type="button"
        className="color-badge"
        aria-label={t(open ? "badgeLabel" : "badgeOpenLabel", { count })}
        aria-expanded={open}
        onClick={() => onOpen(!open)}
      >
        <span className="color-badge-dabs">
          {search.list.map(({ hex }) => (
            <Dab key={hex} hex={hex} width={13} height={13} r={6.5} rough={0.6} />
          ))}
        </span>
        <span>{t("badge", { count })}</span>
      </button>
    </Tip>
  );
}

/** 顶栏上写全的颜色：一定要有的各占一块，“任选其一”合成一块。点它展开选色区微调那一种。 */
export function ColorChips({ search, onChange, onOpen }: Props) {
  const { t } = useTranslation("colors");
  const nameOf = useColorName();
  return colorGroups(search.list).map((group) => {
    const name = anyOf(
      t,
      group.map((i) => nameOf(search.list[i].hex)),
    );
    return (
      <li key={group[0]} className="k-token is-28 is-color color-chip">
        <button
          type="button"
          className="color-chip-main"
          aria-label={t("chip", { name })}
          onClick={() => onOpen(true, group[0])}
        >
          <span className="color-chip-dabs">
            {group.map((i) => (
              <Dab key={i} hex={search.list[i].hex} width={18} height={13} />
            ))}
          </span>
          <span>{name}</span>
        </button>
        <Tip label={t("remove", { name })}>
          <button
            type="button"
            className="k-token-action is-20 is-condition-action"
            aria-label={t("remove", { name })}
            onClick={() => onChange(dropGroup(search, group[0]))}
            data-kubai-trigger
          >
            <XSmall size={12} strokeWidth={1.75} trigger="parent" aria-hidden="true" />
          </button>
        </Tip>
      </li>
    );
  });
}
