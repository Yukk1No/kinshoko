import { expect, it } from "vitest";
import { fakeBackend } from "../test/backend";
import { convertEagleSmartFolders } from "./eagleSmartFolders";

it("keeps Eagle smart-folder conversion behind the disabled feature", async () => {
  const backend = fakeBackend.typed({ convert_eagle_smart_folders: [] });
  await expect(convertEagleSmartFolders("library")).resolves.toEqual([]);
  expect(backend.calls("convert_eagle_smart_folders")).toEqual([]);
});
