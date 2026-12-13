import { invokeEagleSmartFolderConversion } from "../ipc/smartFolders";
import { SMART_FOLDERS_VISIBLE } from "./smartFolders";

export const convertEagleSmartFolders = (libraryId: string) =>
  SMART_FOLDERS_VISIBLE ? invokeEagleSmartFolderConversion(libraryId, SMART_FOLDERS_VISIBLE) : Promise.resolve([]);
