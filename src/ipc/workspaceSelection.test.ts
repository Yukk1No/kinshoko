import { expect, it } from "vitest";
import { fakeBackend } from "../test/backend";
import { workspaceSelectionActionChunk } from "./workspace";

it("returns the permitted action page and propagates a rejected command after a channel delivery", async () => {
  const page = { targets: [{ contentId: "c", libraryId: "l", imageId: "i" }], next: "next", skipped: 1 };
  fakeBackend.typed({
    workspace_selection_action_chunk: ({ handle, safeMode, cursor, limit, onChunk }) => {
      expect([handle, safeMode, limit]).toEqual(["handle", true, 8]);
      onChunk.onmessage(page);
      if (cursor) throw new Error("expired");
      return null;
    },
  });
  await expect(workspaceSelectionActionChunk("handle", true, null, 8)).resolves.toEqual(page);
  await expect(workspaceSelectionActionChunk("handle", true, page.next, 8)).rejects.toThrow("expired");
});
