import { useTranslation } from "react-i18next";
import { DialogShell } from "../ui/DialogShell";
import { ObjectSummary } from "../ui/ObjectSummary";
import { describeIntent, intentThumbs, type SaveStep } from "./collectIntent";
import type { BatchMode } from "./workState";

/** 新增 pixiv 收藏前的确认：写明哪件作品、收成公开还是非公开。只改 pixiv 收藏，没有本地去向。 */
export function BookmarkConfirm({
  steps,
  batch = null,
  safe,
  onConfirm,
  onCancel,
}: {
  steps: SaveStep[];
  batch?: BatchMode | null;
  safe: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const { t } = useTranslation("subscriptions");
  const { t: common } = useTranslation("common");
  const { title, facts, label } = describeIntent(t, { steps, batch });
  return (
    <DialogShell
      open
      purpose="form"
      title={t("browse.bookmark")}
      onOpenChange={(open) => {
        if (!open) onCancel();
      }}
      footer={
        <>
          <span className="k-grow" />
          <button type="button" className="k-btn" onClick={onCancel}>
            <span className="k-label">{common("saveDestination.cancel")}</span>
          </button>
          <button type="button" className="k-btn is-primary" onClick={onConfirm}>
            <span className="k-label">{label}</span>
          </button>
        </>
      }
    >
      <ObjectSummary compact title={title} facts={facts} thumbs={intentThumbs({ steps }, safe)} />
    </DialogShell>
  );
}
