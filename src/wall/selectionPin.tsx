import type { TFunction } from "i18next";
import type { RefObject } from "react";
import { useTranslation } from "react-i18next";
import { Pin } from "kubai-icons-react/line";
import { useBackendMirror, useMirrorErrorReport } from "../ipc/useBackendMirror";
import { DESK_KEY, deskMirror } from "../state/desk";
import type { DockEntry } from "../ui/Dock";
import type { WallMenuActions } from "./WallMenu";
import { visibleWallItem } from "./core";
import { PIN_LIMIT } from "./useWallActions";
import { selectedWallCards } from "./imageSets";
import type { BrowserCard, WallHandle } from "./wallShared";

export function pinSummary(cards: readonly BrowserCard[], frozenCount?: number) {
  return { count: frozenCount ?? cards.length, covers: frozenCount === undefined && cards.some((card) => !!card.set) };
}

export function selectionPinLabel(t: TFunction<"wall">, pin: ReturnType<typeof pinSummary>) {
  const count = Math.min(pin.count, PIN_LIMIT);
  const action = pin.count > count ? t("menu.pinFirst", { count }) : t("menu.pinCount", { count });
  return pin.covers ? t("menu.pinCovers", { action }) : action;
}

export function selectionPin(
  {
    loadedCards,
    selected,
    lastCard,
    wall,
    inGroups,
  }: {
    loadedCards: BrowserCard[];
    selected: ReadonlySet<string>;
    lastCard: RefObject<string | null>;
    wall: RefObject<WallHandle | null>;
    inGroups: boolean;
  },
  frozenCount: number | undefined,
  actions: WallMenuActions,
) {
  // A frozen selection resolves its own first page. The inspector expands stacks even when P only pins a cover.
  const cards = frozenCount === undefined ? selectedWallCards(loadedCards, selected) : [];
  if (frozenCount === undefined && (!cards.length || cards.length !== selected.size)) return;
  return {
    inGroups,
    ...pinSummary(cards, frozenCount),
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

export function useSelectionPinItem(pin: SelectionPin, onError: (error: unknown) => void): DockEntry | undefined {
  const { t } = useTranslation("wall");
  const desk = useBackendMirror(deskMirror, DESK_KEY, !!pin);
  const destination = desk.error || desk.refreshing ? null : desk.value;
  // ReferenceGroups already reports the same read when it owns the sidebar.
  useMirrorErrorReport(desk.error, onError, () => !!pin?.inGroups);
  if (!pin) return;
  return {
    id: "pin",
    label: selectionPinLabel(t, pin),
    shortcut: "P",
    note: destination ? t(destination.onDesk ? "menu.pinCurrent" : "menu.pinNew") : undefined,
    icon: (
      <span className="selbar-pin">
        <Pin size={18} strokeWidth={1.75} trigger="parent" />
        <span>{t("menu.pin")}</span>
      </span>
    ),
  };
}
