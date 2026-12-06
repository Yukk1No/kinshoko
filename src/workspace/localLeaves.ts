const leaves = new WeakSet<ReadonlySet<string>>();

export const isLeafSelection = (ids: ReadonlySet<string>) => leaves.has(ids);

export function leafSelection(ids: Set<string>) {
  leaves.add(ids);
  return ids;
}
