// 走完以后：那张画也画好了，再指三样常用、但教程没带着做的。
import { useTranslation } from "react-i18next";
import { DialogShell } from "../ui/DialogShell";
import { Painting } from "./Painting";

const NEXT = ["folders", "tags", "subscriptions"] as const;

export function GuideEnd({ all, onDone, onMore }: { all: boolean; onDone: () => void; onMore: () => void }) {
  const { t } = useTranslation("guide");
  const { t: feature } = useTranslation("settings", { keyPrefix: "guide.features" });
  return (
    <DialogShell
      open
      onOpenChange={(open) => !open && onDone()}
      purpose="info"
      title={all ? t("end.all") : t("end.part")}
      description={all ? t("end.allMore") : t("end.partMore")}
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
