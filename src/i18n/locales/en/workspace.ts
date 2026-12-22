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
    empty: "Select an image to see its tags and sources here",
  },
  organizeWaiting: {
    title: "Organizing after the import finishes",
    description: "Runs once the import into {{names}} finishes",
    name: "“{{name}}”",
    separator: ", ",
  },
};

export default workspace;
