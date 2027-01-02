// 走完以后：那张画也画好了，再指三样常用、但教程没带着做的。
import { useTranslation } from "react-i18next";
import { DialogShell } from "../ui/DialogShell";
import { Painting } from "./Painting";

const NEXT = ["folders", "tags", "subscriptions"] as const;

const KINDS = { ended: "all", endedPart: "part", endedSamples: "samples" } as const;
export type Ending = keyof typeof KINDS;

export function GuideEnd({ how, onDone, onMore }: { how: Ending; onDone: () => void; onMore: () => void }) {
  const kind = KINDS[how];
  const { t } = useTranslation("guide");
  const { t: feature } = useTranslation("settings", { keyPrefix: "guide.features" });
  return (
    <DialogShell
      open
      onOpenChange={(open) => !open && onDone()}
      purpose="info"
      title={t(`end.${kind}`)}
      description={t(`end.${kind}More`)}
      className="guide-end"
      footer={
        <>
          <button type="button" className="k-btn" onClick={onMore}>
            {t("end.more")}
          </button>
          <button type="button" className="k-btn is-primary" onClick={onDone}>
            {t("action.finish")}
          </button>
        </>
      }
    >
      <div className="guide-end-body">
        <Painting done={5} />
        <dl>
          {NEXT.map((id) => (
            <div key={id}>
              <dt>{feature(`${id}.name`)}</dt>
              <dd>{feature(`${id}.how`)}</dd>
            </div>
          ))}
        </dl>
      </div>
    </DialogShell>
  );
}
