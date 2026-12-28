import { useState } from "react";
import { useTranslation } from "react-i18next";
import type { GroupSummary } from "../bindings/GroupSummary";
import { renameReferenceGroup } from "../ipc";
import { errorText } from "../ipc/commandError";
import { useToast } from "../ui/Toast";
import { GroupNameForm } from "./GroupNameForm";

/** 参考组改名：留空回到“未命名”。保存成功或取消时调 `onDone`；保存不成给提示，留在表单里。 */
export function DeskGroupRename({ group, onDone }: { group: GroupSummary; onDone: () => void }) {
  const { t } = useTranslation("desktop");
  const toast = useToast();
  const [name, setName] = useState(group.name);
  const [busy, setBusy] = useState(false);
  return (
    <GroupNameForm
      title={t("groups.renameTitle")}
      label={t("groups.nameLabel")}
      value={name}
      busy={busy}
      allowEmpty
      onChange={setName}
      onCancel={onDone}
      onSubmit={() => {
        setBusy(true);
        void renameReferenceGroup(group.id, name).then(onDone, (e) => {
          setBusy(false);
          toast.error(errorText(e));
        });
      }}
    />
  );
}
