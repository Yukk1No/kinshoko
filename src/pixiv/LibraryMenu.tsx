import { useCallback, useRef, useState } from "react";
import { ChevronDown } from "kubai-icons-react/line";
import { useTranslation } from "react-i18next";
import type { Subscription } from "../bindings/Subscription";
import { CreateLibraryDialog, type CreatedLibrary } from "../library/CreateLibrary";
import { LibraryPicker, useCurrentLibrary } from "./compass/libraries";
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

/** 画师名片与目录卡片上的“收进「某库」”：点开换库。`quiet` 是网格卡里无底的小按钮，把纸面按钮留给“订阅”。 */
export function LibraryChip({ subscription, quiet = false }: { subscription: Subscription; quiet?: boolean }) {
  const { t } = useTranslation("subscriptions");
  const subs = useSubscriptionsContext();
  const { name, state } = useCurrentLibrary(subscription.libraryId);
  const change = useLibraryChange(() => [subscription]);
  const chip = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const busy = !!subs?.pending("library");
  return (
    <>
      <button
        ref={chip}
        type="button"
        className={`k-btn ${quiet ? "is-xs is-quiet" : "is-sm"} pw-library-chip`}
        disabled={busy}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={t("browse.changeLibraryOf", { name })}
        onClick={() => setOpen((was) => !was)}
        data-kubai-trigger
      >
        {state === "missing" ? (
          <span className="k-label">{t("browse.savesIntoMissing")}</span>
        ) : (
          <>
            <span className="k-label">{t("browse.savesTo")}</span>
            <span className="k-name" title={name}>
              {name}
            </span>
          </>
        )}
        <ChevronDown size={12} strokeWidth={2} trigger="parent" />
      </button>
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
