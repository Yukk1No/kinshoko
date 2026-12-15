import { createContext, useContext, useState, useMemo, type ReactNode } from "react";
import type { WorkspaceStatus } from "../bindings/WorkspaceStatus";
import type { BrowserCard } from "../wall/wallShared";
import { removeLeaving, type RemoveCards, type RemoveFromWall } from "../wall/removal";
import { Name } from "../ui/Name";

export const TrashWallContext = createContext<{
  host: HTMLElement | null;
  setHost?: (node: HTMLDivElement | null) => void;
  remove?: RemoveFromWall;
}>({ host: null });

const Names = createContext<ReadonlyMap<string, string> | null>(null);

export function TrashWall({
  status,
  cards,
  removeCards,
  children,
}: {
  status: WorkspaceStatus | null;
  cards: BrowserCard[];
  removeCards: RemoveCards;
  children: ReactNode;
}) {
  const [host, setHost] = useState<HTMLDivElement | null>(null);
  const names = useMemo(() => {
    const libraries = status?.libraries.filter((r) => !r.unavailable) ?? [];
    return libraries.length > 1 ? new Map(libraries.map(({ library }) => [library.id, library.name])) : null;
  }, [status?.libraries]);
  const remove: RemoveFromWall = (gone) =>
    removeLeaving(
      cards.flatMap((c) => c.set?.pages ?? [c]),
      gone,
      "purge",
      removeCards,
    );
  return (
    <TrashWallContext value={{ host, setHost, remove }}>
      <Names value={names}>{children}</Names>
    </TrashWallContext>
  );
}

export function TrashBarSlot() {
  return <div ref={useContext(TrashWallContext).setHost} />;
}

export function TrashOrigin({ id }: { id: string }) {
  const name = useContext(Names)?.get(id);
  return name ? <Name className="trash-origin k-description">{name}</Name> : null;
}
