import { createContext, use } from "react";
import type { useViewerFlight } from "./ViewerFlight";

export type ViewerTransition = Pick<
  ReturnType<typeof useViewerFlight>,
  "attr" | "hideImage" | "onPlaced" | "back" | "stop"
>;
export const ViewerTransitionContext = createContext<ViewerTransition | null>(null);
export const useViewerTransition = () => use(ViewerTransitionContext);
