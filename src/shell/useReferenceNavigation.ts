import { useCallback, useState, type Dispatch, type SetStateAction } from "react";
import type { Section } from "./Rail";

export type ReferenceRequest = { libraryId: string; imageId: string; kind: "pin" | "capture" };

export function useReferenceNavigation(setSection: Dispatch<SetStateAction<Section>>) {
  const [referenceRequest, setReferenceRequest] = useState<ReferenceRequest | null>(null);
  const openPinnedReference = useCallback(
    (libraryId: string, imageId: string) => {
      setSection((current) => (current === "subscriptions" ? "browse" : current));
      setReferenceRequest({ libraryId, imageId, kind: "pin" });
    },
    [setSection],
  );
  const showCollectedCapture = useCallback((libraryId: string, imageId: string) => {
    setReferenceRequest({ libraryId, imageId, kind: "capture" });
  }, []);
  return { referenceRequest, openPinnedReference, showCollectedCapture };
}
