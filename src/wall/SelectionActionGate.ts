import { createContext, useContext } from "react";

export const SelectionActionGate = createContext<{ canAct: () => boolean; view: string }>({
  canAct: () => true,
  view: "",
});

export function useCanActOnSelection() {
  return useContext(SelectionActionGate).canAct;
}
