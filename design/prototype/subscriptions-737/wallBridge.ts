import { createContext, createElement, Fragment, useContext, useLayoutEffect, type ReactNode } from "react";
import type { Box } from "../../../src/wall/layout";
import type { BrowserCard } from "../../../src/wall/Wall";

export type ProtoWallBridgeValue = {
  onOpenSetChange: (openSet: string | null) => void;
  registerCloseTray: (closeTray: (keep?: string) => void) => void;
  beforeOpenTray: (card: BrowserCard, proceed: () => void) => void;
  renderWallHeader?: (workspaceLibraryId: string) => ReactNode;
  renderCardOverlay: (props: {
    cardId: string;
    box: Box;
    corner: number;
    trayPage: number;
  }) => ReactNode;
};

const ProtoWallContext = createContext<ProtoWallBridgeValue | null>(null);

export function ProtoWallProvider({
  value,
  children,
}: {
  value: ProtoWallBridgeValue;
  children: ReactNode;
}) {
  return createElement(ProtoWallContext, { value }, children);
}

export function useProtoWallBridge({
  openSet,
  closeTray,
}: {
  openSet: string | null;
  closeTray: (keep?: string) => void;
}): ProtoWallBridgeValue | null {
  const ctx = useContext(ProtoWallContext);
  useLayoutEffect(() => {
    if (!ctx) return;
    ctx.registerCloseTray(closeTray);
  }, [ctx, closeTray]);

  useLayoutEffect(() => {
    if (!ctx) return;
    ctx.onOpenSetChange(openSet);
  }, [ctx, openSet]);

  return ctx;
}

export function ProtoCardOverlay({
  cardId,
  box,
  corner,
  trayPage,
}: {
  cardId: string;
  box: Box;
  corner: number;
  trayPage: number;
}) {
  const ctx = useContext(ProtoWallContext);
  if (!ctx) return null;
  return createElement(Fragment, null, ctx.renderCardOverlay({ cardId, box, corner, trayPage }));
}
