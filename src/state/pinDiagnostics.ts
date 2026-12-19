import { pinDiagnostics } from "../ipc/shell";
import { createBackendMirror } from "../ipc/backendMirror";

// Positive while recording, negative when frozen, zero when discarded.
export const pinDiagnosticsMirror = createBackendMirror<"session", number>({
  read: () => pinDiagnostics("read"),
});
