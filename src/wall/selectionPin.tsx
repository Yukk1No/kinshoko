import type { RefObject } from "react";
import { useTranslation } from "react-i18next";
import { Pin } from "kubai-icons-react/line";
import { useBackendMirror } from "../ipc/useBackendMirror";
import { DESK_KEY, deskMirror } from "../state/desk";
import type { DockEntry } from "../ui/Dock";
import type { WallMenuActions } from "./WallMenu";
import { visibleWallItem } from "./core";
import { PIN_LIMIT } from "./useWallActions";
import { selectedWallCards } from "./imageSets";
import type { BrowserCard, WallHandle } from "./wallShared";

export function selectionPin(
  {
    loadedCards,
    selected,
    lastCard,
    wall,
  }: {
    loadedCards: BrowserCard[];
    selected: ReadonlySet<string>;
    lastCard: RefObject<string | null>;
    wall: RefObject<WallHandle | null>;
  },
  frozenCount: number | undefined,
  actions: WallMenuActions,
) {
  // A frozen selection resolves its own first page. The inspector expands stacks even when P only pins a cover.
  const cards = frozenCount === undefined ? selectedWallCards(loadedCards, selected) : [];
  if (frozenCount === undefined && (!cards.length || cards.length !== selected.size)) return;
  return {
    count: frozenCount ?? cards.length,
    covers: cards.some((c) => !!c.set),
    run: () => {
      const root = wall.current?.scroller();
      if (!root) return;
      const id = lastCard.current;
      const anchor = id && selected.has(id) ? visibleWallItem(root, id) : null;
      const rect = anchor?.rect ?? root.getBoundingClientRect();
      actions.pin(cards, { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 });
    },
  };
}

export type SelectionPin = ReturnType<typeof selectionPin>;

export function useSelectionPinItem(pin: SelectionPin): DockEntry | undefined {
  const { t } = useTranslation("wall");
  const desk = useBackendMirror(deskMirror, DESK_KEY, !!pin);
  if (!pin) return;
  const count = Math.min(pin.count, PIN_LIMIT);
  const action = pin.count > count ? t("menu.pinFirst", { count }) : t("menu.pinCount", { count });
  return {
    id: "pin",
    label: pin.covers ? t("menu.pinCovers", { action }) : action,
    shortcut: "P",
    note: desk.value && !desk.error ? t(desk.value.onDesk ? "menu.pinCurrent" : "menu.pinNew") : undefined,
    icon: (
      <span className="selbar-pin">
        <Pin size={18} strokeWidth={1.75} trigger="parent" />
        <span>{t("menu.pin")}</span>
      </span>
    ),
  };
}
