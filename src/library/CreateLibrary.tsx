import { type ReactNode, useId, useLayoutEffect, useRef, useState } from "react";
import { DialogShell } from "../ui/DialogShell";
import { ChevronLeft } from "kubai-icons-react/line";
import { useTranslation } from "react-i18next";
import { createLibrary, createLibraryUnopened, errorText, isErrorCode } from "../ipc";
import { FolderField } from "./FolderField";
import { useNewLibraryLocation } from "./useNewLibraryLocation";

/** 新建图库要填的两项：名称与存放位置（新文件夹的上级）。 */
export type NewLibraryDraft = { name: string; parent: string | null };
/** 建好的图库。 */
export type CreatedLibrary = { id: string; name: string; root: string };

/** 新文件夹的完整路径，只用来给画师看；真正的路径由后端拼。 */
export function libraryFolderPreview(parent: string, name: string) {
  return /[\\/]$/.test(parent) ? `${parent}${name}` : `${parent}\\${name}`;
}

/**
 * 新建图库的名称与存放位置两栏（受控）：首次建库、菜单与订阅里的新建、导入图库文件、移动图库都用它。
 * 新文件夹在所选位置下、与图库同名；位置一栏预览完整路径。
 */
export function NewLibraryFields({
  value,
  onNameChange,
  onChoose,
  picking,
  disabled,
  labels,
  renderLocation,
}: {
  value: NewLibraryDraft;
  onNameChange: (name: string) => void;
  onChoose: () => void;
  picking: boolean;
  disabled?: boolean;
  labels?: { name: string; location?: string };
  renderLocation?: (field: ReactNode) => ReactNode;
}) {
  const { t } = useTranslation("library", { keyPrefix: "create" });
  const chooser = useRef<HTMLButtonElement>(null);
  const wasPicking = useRef(false);
  useLayoutEffect(() => {
    if (wasPicking.current && !picking) chooser.current?.focus();
    wasPicking.current = picking;
  }, [picking]);
  const location = (
    <FolderField
      label={labels?.location ?? t("location")}
      path={value.parent ? libraryFolderPreview(value.parent, value.name.trim() || "…") : null}
      disabled={disabled}
      chooserRef={chooser}
      onChoose={onChoose}
    />
  );
  return (
    <>
      <label className="k-field">
        <span className="k-section-label">{labels?.name ?? t("name")}</span>
        <input
          className="k-input"
          value={value.name}
          disabled={disabled}
          onChange={(e) => onNameChange(e.target.value)}
        />
      </label>
      {renderLocation ? renderLocation(location) : location}
    </>
  );
}

/**
 * 新建图库表单的状态与建立动作；位置见 `useNewLibraryLocation`。
 * `opens` 时建好后打开它（主窗口新建）；否则只登记不切换（订阅里就地新建）。
 */
function useNewLibraryForm({
  opens,
  onCreated,
  onBusyChange,
}: {
  opens: boolean;
  onCreated: (library: CreatedLibrary) => void;
  onBusyChange?: (busy: boolean) => void;
}) {
  const { t, i18n } = useTranslation("library", { keyPrefix: "create" });
  const [name, setName] = useState(() => t("defaultName"));
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const { parent, picking, choose, remember } = useNewLibraryLocation(setError);
  const busy = creating || picking;
  const ready = !!parent && !!name.trim() && !busy;

  const create = async () => {
    if (!ready) return;
    setCreating(true);
    onBusyChange?.(true);
    setError(null);
    try {
      const created = await (opens ? createLibrary : createLibraryUnopened)(parent, name.trim());
      remember();
      onCreated(created);
    } catch (e) {
      setError(isErrorCode(e, "notEmpty") ? i18n.t("errors:createLibraryNotEmpty") : errorText(e));
    } finally {
      setCreating(false);
      onBusyChange?.(false);
    }
  };

  const fields = (
    <>
      <NewLibraryFields
        value={{ name, parent }}
        picking={picking}
        disabled={busy}
        onNameChange={setName}
        onChoose={() => void choose()}
      />
      {error && (
        <p className="k-error-text" role="alert">
          {error}
        </p>
      )}
    </>
  );
  return { fields, busy, creating, ready, create };
}

/**
 * 首次使用的建库引导：居中引导（#172 原型 A）的第二步，建好后打开新图库；`onBack` 回到欢迎页。
 */
export function CreateLibrary({
  onBack,
  backLabel,
  ...events
}: {
  onCreated: (library: CreatedLibrary) => void;
  onBusyChange?: (busy: boolean) => void;
  onBack: () => void;
  backLabel: string;
}) {
  const { t } = useTranslation("library");
  const form = useNewLibraryForm({ opens: true, ...events });
  const titleId = useId();
  return (
    <div className="welcome">
      <section className="create-library k-paper" aria-labelledby={titleId}>
        <button
          type="button"
          className="k-btn is-sm is-quiet"
          disabled={form.creating}
          onClick={onBack}
          data-kubai-trigger
        >
          <ChevronLeft size={12} aria-hidden="true" trigger="parent" strokeWidth={2} />
          <span className="k-label">{backLabel}</span>
        </button>
        <h1 id={titleId} className="k-title">
          {t("create.title")}
        </h1>
        {form.fields}
        <div className="create-library-foot">
          <button
            type="button"
            className="k-btn is-primary is-lg"
            disabled={!form.ready}
            onClick={() => void form.create()}
          >
            <span className="k-label">{t("create.submit")}</span>
          </button>
        </div>
      </section>
    </div>
  );
}

/**
 * 新建图库对话框：已有图库时从图库切换器打开（`opens`，建好后打开它），或叠在订阅对话框上就地新建（只登记不切换）。
 * 建立中不能关掉。放在别的对话框里面渲染时成为它的子对话框，Esc 只关掉这一层；按 form 规则点背景不关闭。
 */
export function CreateLibraryDialog({
  opens = false,
  onClose,
  onCreated,
  onBusyChange,
}: {
  opens?: boolean;
  onClose: () => void;
  onCreated: (library: CreatedLibrary) => void;
  onBusyChange?: (busy: boolean) => void;
}) {
  const { t } = useTranslation("library", { keyPrefix: "create" });
  const form = useNewLibraryForm({ opens, onCreated, onBusyChange });
  return (
    <DialogShell
      open
      purpose="form"
      busy={form.busy}
      title={t("title")}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      className="create-library-dialog"
      footer={
        <>
          <span className="k-grow" />
          <button type="button" className="k-btn is-quiet" disabled={form.busy} onClick={onClose}>
            <span className="k-label">{t("cancel")}</span>
          </button>
          <button type="button" className="k-btn is-primary" disabled={!form.ready} onClick={() => void form.create()}>
            <span className="k-label">{t("submit")}</span>
          </button>
        </>
      }
    >
      {form.fields}
    </DialogShell>
  );
}
