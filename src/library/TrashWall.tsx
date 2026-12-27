import { createContext, useContext, useState, useMemo, type ReactNode } from "react";
import { Library } from "kubai-icons-react/line";
import type { WorkspaceStatus } from "../bindings/WorkspaceStatus";
import type { BrowserCard } from "../wall/wallShared";
import { removeLeaving, type RemoveCards, type RemoveFromWall } from "../wall/removal";
import { libraryDisplayNames } from "./library-path";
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
    return libraries.length > 1 ? libraryDisplayNames(libraries.map(({ library }) => library)) : null;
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

/** 左下角写来自哪个图库；连着两个以上图库时才写。它是选项的名称的一部分，留在卡片里面。 */
export function TrashOrigin({ id }: { id: string }) {
  const name = useContext(Names)?.get(id);
  if (!name) return null;
  return (
    <div className="trash-origin-slot">
      <div className="k-media-corner is-bottomStart">
        <span className="k-mark trash-origin">
          <Library size={12} strokeWidth={2} trigger="none" aria-hidden="true" />
          <Name className="k-mark-text">{name}</Name>
        </span>
      </div>
    </div>
  );
}
