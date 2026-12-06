// Public interface of the wall kit: the pieces every wall builds its behaviour from, above the masonry layout
// in `../core`. Like core, it knows nothing about what a wall shows; each wall's own difference stays with it.

export {
  type CommandSpec,
  type ResolvedCommand,
  resolveCommands,
  useWallCommands,
  useWallContextMenu,
  type WallCommands,
} from "./commands";
export { type InspectorSlotSink, useInspectorSlot, useSlotOwner } from "./inspectorSlot";
export {
  type ExplicitSelection,
  explicitSelection,
  resolveWallSelection,
  useWallSelection,
  type WallSelection,
  type WallSelectionSection,
  type WallSelectionSource,
} from "./selection";
