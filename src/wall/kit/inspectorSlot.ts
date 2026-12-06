// Report-and-release protocol for panels fed by whichever wall is in front (details, a dock, a viewer flag).

import { useLayoutEffect, useState } from "react";

/**
 * Where a wall reports into: a panel that shows one wall's report at a time and tells walls apart by `owner`.
 * Reporting the panel's empty value hands the slot back.
 */
export type InspectorSlotSink<Report> = (owner: object, report: Report) => void;

/** A stable identity for one wall, shared by every slot it reports into. */
export function useSlotOwner(): object {
  const [owner] = useState(() => ({}));
  return owner;
}

/**
 * Keeps one slot filled with this wall's report. The report goes in before paint, so the panel never draws a
 * frame of a report the wall has already replaced; the slot is handed back with `empty` only when the wall
 * unmounts or the sink changes, not on every new report (a panel would otherwise flash empty in between).
 *
 * `report` is compared by identity: memoise it, or every render reports again. `empty` should be a constant
 * (`null`, `false`). A wall that is not in front reports `empty` itself.
 */
export function useInspectorSlot<Report>(
  sink: InspectorSlotSink<Report> | null | undefined,
  owner: object,
  report: Report,
  empty: Report,
): void {
  useLayoutEffect(() => {
    sink?.(owner, report);
  }, [sink, owner, report]);
  useLayoutEffect(() => () => sink?.(owner, empty), [sink, owner, empty]);
}
