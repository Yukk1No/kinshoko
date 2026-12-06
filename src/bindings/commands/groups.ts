// Generated from the Rust IPC contract. Do not edit.
import { bind, type Command } from "./client";
import type { DeletedGroup } from "../DeletedGroup";
import type { DeskLists } from "../DeskLists";
import type { GroupSummary } from "../GroupSummary";
import type { NoArgs } from "./client";
import type { PruneReceipt } from "./shellTypes";
import type { ReferenceGroup } from "../ReferenceGroup";
import type { ReferenceGroupView } from "../ReferenceGroupView";
import type { RepinAll } from "./shellTypes";
import type { SaveDestination } from "../SaveDestination";
import type { SplitOff } from "./shellTypes";

export type GroupsCommands = {
  delete_reference_group: Command<"desktop", { groupId: string }, DeletedGroup>;
  desk_reference_groups: Command<"desktop", NoArgs, DeskLists>;
  duplicate_reference_group: Command<"desktop", { groupId: string; name: string }, string>;
  export_reference_group_package: Command<"desktop", { groupId: string; path?: string | null }, string | null>;
  fold_into_previous: Command<"desktop", { sourceId: string; targetId: string }, null>;
  forget_prune_undo: Command<"desktop", { token: string }, null>;
  import_reference_group_package: Command<"desktop", { libraryId: string; destination?: SaveDestination | null; path?: string | null }, ReferenceGroup | null>;
  new_reference_desk: Command<"desktop", NoArgs, null>;
  prune_unpinned_members: Command<"desktop", { groupId: string }, PruneReceipt>;
  purge_deleted_reference_group: Command<"desktop", { groupId: string }, null>;
  reference_group: Command<"desktop", { groupId: string }, ReferenceGroupView>;
  reference_groups: Command<"desktop", NoArgs, Array<GroupSummary>>;
  remove_desk_group_member: Command<"desktop", { groupId: string; memberId: string }, string | null>;
  rename_reference_group: Command<"desktop", { groupId: string; name: string }, ReferenceGroup>;
  repin_all_group_members: Command<"desktop", { groupId: string }, RepinAll>;
  restore_reference_group: Command<"desktop", { deleted: DeletedGroup }, null>;
  set_reference_group_favorite: Command<"desktop", { groupId: string; favorite: boolean }, null>;
  show_group_member: Command<"desktop", { groupId: string; memberId: string }, null>;
  split_off_reference_group: Command<"desktop", { day: string }, SplitOff | null>;
  switch_reference_group: Command<"desktop", { groupId: string }, null>;
  undo_prune_unpinned: Command<"desktop", { token: string }, null>;
  undo_split_off: Command<"desktop", NoArgs, null>;
};

const call = bind<GroupsCommands>("desktop");
export const groups = {
  deleteReferenceGroup: call("delete_reference_group"),
  deskReferenceGroups: call("desk_reference_groups"),
  duplicateReferenceGroup: call("duplicate_reference_group"),
  exportReferenceGroupPackage: call("export_reference_group_package"),
  foldIntoPrevious: call("fold_into_previous"),
  forgetPruneUndo: call("forget_prune_undo"),
  importReferenceGroupPackage: call("import_reference_group_package"),
  newReferenceDesk: call("new_reference_desk"),
  pruneUnpinnedMembers: call("prune_unpinned_members"),
  purgeDeletedReferenceGroup: call("purge_deleted_reference_group"),
  referenceGroup: call("reference_group"),
  referenceGroups: call("reference_groups"),
  removeDeskGroupMember: call("remove_desk_group_member"),
  renameReferenceGroup: call("rename_reference_group"),
  repinAllGroupMembers: call("repin_all_group_members"),
  restoreReferenceGroup: call("restore_reference_group"),
  setReferenceGroupFavorite: call("set_reference_group_favorite"),
  showGroupMember: call("show_group_member"),
  splitOffReferenceGroup: call("split_off_reference_group"),
  switchReferenceGroup: call("switch_reference_group"),
  undoPruneUnpinned: call("undo_prune_unpinned"),
  undoSplitOff: call("undo_split_off"),
};
