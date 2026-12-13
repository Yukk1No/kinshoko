import { expect, it, vi } from "vitest";
import { fakeBackend } from "../test/backend";
import { convertEagleSmartFolders } from "./eagleSmartFolders";

vi.mock("./smartFolders", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./smartFolders")>()),
  SMART_FOLDERS_VISIBLE: false,
}));

it("keeps Eagle smart-folder conversion behind the switch when it is off", async () => {
  const backend = fakeBackend.typed({ convert_eagle_smart_folders: [] });
  await expect(convertEagleSmartFolders("library")).resolves.toEqual([]);
  expect(backend.calls("convert_eagle_smart_folders")).toEqual([]);
});
