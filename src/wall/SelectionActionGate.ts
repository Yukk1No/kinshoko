import { createContext, useContext } from "react";

export const SelectionActionGate = createContext({
  canAct: (): boolean => true,
  view: "",
  previewRevision: "",
});

export function useCanActOnSelection() {
  return useContext(SelectionActionGate).canAct;
}

export function useDeletePreviewRevision() {
  return useContext(SelectionActionGate).previewRevision;
}
