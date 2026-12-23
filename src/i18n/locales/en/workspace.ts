import type zh from "../zh-CN/workspace";
import type { Translation } from "../../translation";

const workspace: Translation<typeof zh> = {
  searchCleared: "Search cleared",
  backToSearch: "Back to search",
  movedToAll: "Switched to All images",
  goBack: "Back",
  folderMissing: "Couldn't locate this image: it's no longer in this folder",
  openFailed: "Couldn't open this reference image: {{error}}",
  expandPane: "Expand sidebar",
  collapsePane: "Collapse sidebar",
  results: "Search results",
  resultCount_one: "{{count, number}} image",
  resultCount_other: "{{count, number}} images",
  copyOneOnly: "Copies one image at a time",
  sort: {
    label: "Sort",
    field: "Sort by",
    direction: "Order",
    importedAt: "Import date",
    deletedAt: "Deletion time",
    filename: "Filename",
    fileSize: "File size",
    resolution: "Resolution",
    desc: "Descending",
    asc: "Ascending",
  },
  smartFolders: {
    saveAs: "Save as smart folder",
    saveAsItem: "Save as smart folder…",
    editing: "Editing conditions of {{name}}",
  },
  empty: {
    container: "No images here yet",
    expandSmart: "Expand this folder to open its smart folders",
    importFiles: "Import images",
    importFolder: "Import a folder",
    clearConditions: "Clear search",
  },
  pane: {
    folders: "Folders",
    groups: "Reference groups",
    captures: "Screenshots",
    capturesLabel: "Screenshots",
  },
  inspector: {
    label: "Details",
    collapse: "Collapse details",
    title: "Details",
    empty: "Select an image to see its details here",
    across: {
      title_one: "This image isn't in one library",
      title_other: "These {{count, number}} images aren't in the same library",
      reason: "Each library keeps its own tags and folders, so you can only organize one library's images at a time. ",
      choose: "Choose a library to keep only its images:",
      keep_one: "Keep only this image",
      keep_other: "Keep only these {{count, number}} images",
      several_one: "{{count, number}} image is in several libraries. Select it on its own to organize it.",
      several_other: "{{count, number}} images are in several libraries. Select them one at a time to organize them.",
    },
    idle: {
      all: "All images",
      trash: "Trash",
      unassigned: "Unsorted",
      tags: "Common tags",
      recent: "Recently collected",
      open: "Open this image",
    },
  },
  organizeWaiting: {
    title: "Organizing after the import finishes",
    description: "Runs once the import into {{names}} finishes",
    name: "“{{name}}”",
    separator: ", ",
  },
};

export default workspace;
