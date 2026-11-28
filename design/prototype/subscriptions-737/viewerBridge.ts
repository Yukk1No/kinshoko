import { createContext, createElement, useContext, type Dispatch, type ReactNode, type SetStateAction } from "react";
import type { DockItem } from "../../../src/ui/Dock";
import type { Background } from "../../../src/viewer/ViewerParts";

export type ViewerActionHandlers = {
  reset: (next: "fit" | "pixels") => void;
  toggleFlip: () => void;
  setBackground: Dispatch<SetStateAction<Background>> | ((ground: Background) => void);
  onToggleInspector?: () => void;
};

export type ProtoViewerAdapterValue = {
  title: string;
  dockItems: (state: { background: Background; inspectorOpen: boolean; flipped: boolean }) => DockItem[];
  handleDock: (id: string, member: string | undefined, handlers: ViewerActionHandlers) => boolean;
  renderMenu: (
    state: ViewerActionHandlers & {
      flipped: boolean;
      background: Background;
      inspectorOpen: boolean;
    },
  ) => ReactNode;
};

const ProtoViewerContext = createContext<ProtoViewerAdapterValue | null>(null);

export function ProtoViewerProvider({
  value,
  children,
}: {
  value: ProtoViewerAdapterValue | null;
  children: ReactNode;
}) {
  return createElement(ProtoViewerContext, { value }, children);
}

export function useProtoViewerAdapter(): ProtoViewerAdapterValue | null {
  return useContext(ProtoViewerContext);
}
