import { createContext } from "react";
import { subscription } from "../bindings/commands/subscription";
import type { Feed } from "../bindings/Feed";
import type { WorksPage } from "../bindings/WorksPage";
import { createBackendMirror } from "../ipc/backendMirror";
import { isLensChanged } from "../ipc/tagsAndSearch";

export const BrowseOwner = createContext<string | null>(null);

type Query = { ownerUserId: string; safeMode: boolean; feed: Feed };

export const firstPages = createBackendMirror<string, WorksPage>({
  read: (key) => subscription.subscriptionBrowse({ ...(JSON.parse(key) as Query), cacheOnly: true }),
  stale: isLensChanged,
});
