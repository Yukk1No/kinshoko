import { useCallback, useRef, useState } from "react";
import { ChevronDown, Library } from "kubai-icons-react/line";
import { useTranslation } from "react-i18next";
import type { Subscription } from "../bindings/Subscription";
import { CreateLibraryDialog, type CreatedLibrary } from "../library/CreateLibrary";
import { LibraryPicker, useCurrentLibrary } from "./compass/libraries";
import { Tip } from "../ui/Tip";
import { WarnIcon } from "../ui/WarnIcon";
import { useSubscriptionsContext } from "./useSubscriptions";

/** 几条订阅现在都收进的那个库；收进不同的库时为空。 */
export function sharedLibrary(subs: Subscription[]): string | null {
  const first = subs[0]?.libraryId ?? null;
  return subs.every((s) => s.libraryId === first) ? first : null;
}

/**
 * 改几条订阅收进的库，包括新建一个库再改过去。返回给 `LibraryPicker` 用的 `pick`、`create`，以及要挂在页面上的新建对话框。
 */
export function useLibraryChange(targets: () => Subscription[]) {
  const subs = useSubscriptionsContext();
  const [creating, setCreating] = useState<Subscription[] | null>(null);
  const pick = useCallback((libraryId: string) => void subs?.setLibrary(targets(), libraryId), [subs, targets]);
  const create = useCallback(() => setCreating(targets()), [targets]);
  const dialog = creating && (
    <CreateLibraryDialog
      onClose={() => setCreating(null)}
      onCreated={(library: CreatedLibrary) => {
        setCreating(null);
        void subs?.setLibrary(creating, library.id, library.name);
      }}
    />
  );
  return { pick, create, dialog };
}

/** 画师名片与目录卡片上的“收进「某库」”：点开换库。`quiet` 是目录卡片上的写法，只有图标与库名，没有底。 */
export function LibraryChip({ subscription, quiet = false }: { subscription: Subscription; quiet?: boolean }) {
  const { t } = useTranslation("subscriptions");
  const subs = useSubscriptionsContext();
  const { name, state } = useCurrentLibrary(subscription.libraryId);
  const change = useLibraryChange(() => [subscription]);
  const chip = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const busy = !!subs?.pending("library");
  const missing = state === "missing";
  const props = {
    ref: chip,
    type: "button" as const,
    disabled: busy,
    "aria-haspopup": "dialog" as const,
    "aria-expanded": open,
    "aria-label": t("browse.changeLibraryOf", { name }),
    onClick: () => setOpen((was) => !was),
    "data-kubai-trigger": true,
  };
  const button = quiet ? (
    <span className="pw-library-slot">
      <Tip label={missing ? t("browse.savesIntoMissing") : t("browse.savesToNamed", { name })}>
        <button {...props} className={`k-btn is-xs is-quiet pw-library-tag${missing ? " is-warn" : ""}`}>
          {missing ? <WarnIcon /> : <Library size={14} strokeWidth={1.75} trigger="parent" />}
          <span className="k-name">{missing ? t("browse.savesIntoMissing") : name}</span>
        </button>
      </Tip>
    </span>
  ) : (
    <button {...props} className="k-btn is-sm pw-library-chip">
      {missing ? (
        <span className="k-label">{t("browse.savesIntoMissing")}</span>
      ) : (
        <>
          <span className="k-label">{t("browse.savesTo")}</span>
          <span className="k-name">{name}</span>
        </>
      )}
      <ChevronDown size={12} strokeWidth={2} trigger="parent" />
    </button>
  );
  return (
    <>
      {button}
      <LibraryPicker
        open={open && !busy}
        anchor={chip.current}
        current={subscription.libraryId}
        onPick={change.pick}
        onCreate={change.create}
        onClose={(restore) => {
          setOpen(false);
          if (restore) chip.current?.focus({ preventScroll: true });
        }}
      />
      {change.dialog}
    </>
  );
}
