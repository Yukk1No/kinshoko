import { useTranslation } from "react-i18next";
import type { ContentRating } from "../bindings/ContentRating";
import type { ImageEdit } from "../bindings/ImageEdit";
import type { ImageRating } from "../bindings/ImageRating";
import type { RatingTally } from "../bindings/RatingTally";
import { Sparkles } from "kubai-icons-react/line";
import { Select } from "../ui/Select";

const RATINGS: ContentRating[] = ["general", "sensitive", "questionable", "explicit"];

/**
 * 一张图的内容分级（#518）：下拉里模型给的那一档写“自动”，前面画星；画师改过之后当前这一档没有星也没有“自动”。画师改过之后，选写着“自动”的那一档就是改回自动。
 */
export function RatingSelect({ rating, edit }: { rating: ImageRating; edit: (edits: ImageEdit[]) => void }) {
  const { t } = useTranslation(["inspector", "common"]);
  const { suggested, manual, effective } = rating;
  const overridden = manual !== null && suggested !== null && manual !== suggested;
  return (
    <Select<ContentRating | "none">
      label={t("rating.label")}
      className="is-plain"
      tip={suggested !== null && effective === suggested ? t("rating.autoTip") : undefined}
      fit
      value={effective ?? "none"}
      onChange={(value) => {
        if (value === "none") return;
        edit([overridden && value === suggested ? { kind: "revertRating" } : { kind: "setRating", rating: value }]);
      }}
      options={[
        ...(effective === null ? [{ value: "none" as const, label: t("rating.none"), disabled: true }] : []),
        ...RATINGS.map((value) => ({
          value,
          label:
            value === suggested ? (
              <>
                {t(`common:rating.${value}`)}{" "}
                <span className="insp-auto">
                  <Sparkles size={12} aria-hidden="true" trigger="none" strokeWidth={2} />
                  {t("rating.auto")}
                </span>
              </>
            ) : (
              t(`common:rating.${value}`)
            ),
        })),
      ]}
    />
  );
}

/** 选中几张时的分级：都一样就写那一档，不一样时写“不一样”；选一档就给每张都设成它。 */
export function SharedRatingSelect({
  ratings,
  total,
  edit,
}: {
  ratings: RatingTally[];
  total: number;
  edit: (edits: ImageEdit[]) => void;
}) {
  const { t } = useTranslation(["inspector", "common"]);
  const same = ratings.length === 1 && ratings[0].count === total ? ratings[0].rating : null;
  const none = ratings.every((entry) => entry.rating === null);
  const other = none ? t("rating.none") : t("rating.mixed");
  return (
    <Select<ContentRating | "other">
      label={t("rating.label")}
      className="is-plain"
      fit
      value={same ?? "other"}
      onChange={(value) => {
        if (value !== "other") edit([{ kind: "setRating", rating: value }]);
      }}
      options={[
        ...(same === null ? [{ value: "other" as const, label: other, disabled: true }] : []),
        ...RATINGS.map((value) => ({ value, label: t(`common:rating.${value}`) })),
      ]}
    />
  );
}
