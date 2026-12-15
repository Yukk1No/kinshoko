import type { ComponentProps, ContextType } from "react";
import { SelectionActionGate } from "../wall/SelectionActionGate";
import { TrashWall } from "../library/TrashWall";

/** The sidebar and wall share the active view and the same optimistic removal lifecycle. */
export function WorkspaceActions({
  gate,
  ...wall
}: ComponentProps<typeof TrashWall> & {
  gate: ContextType<typeof SelectionActionGate>;
}) {
  return (
    <SelectionActionGate value={gate}>
      <TrashWall {...wall} />
    </SelectionActionGate>
  );
}
