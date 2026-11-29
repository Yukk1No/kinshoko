import { createContext, useContext } from "react";

export const SelectionActionGate = createContext<() => boolean>(() => true);

export function useCanActOnSelection() {
  return useContext(SelectionActionGate);
}
