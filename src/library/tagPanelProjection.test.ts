import { expect, it } from "vitest";
import type { ImageTags } from "../bindings/ImageTags";
import type { TagLabel } from "../bindings/TagLabel";
import type { TagOrigin } from "../bindings/TagOrigin";
import { DEFAULT_TAG_DISPLAY } from "../tags/tagConfidence";
import { deriveTagPanel } from "./tagPanelInput";

const label = (id: string, namespace: TagLabel["namespace"] = "general"): TagLabel => ({
  id,
  name: id,
  namespace,
  untranslated: false,
  hasExternal: false,
});
const model = (score: number | null): TagOrigin => ({ kind: "source", source: "model:test", score });

it("平铺和分组共用出处顺序，只有一般模型标签计入折叠，排除项不占候选名额", () => {
  const image: ImageTags = {
    imageId: "a",
    tags: [
      { tag: label("unknown"), origins: [model(null)] },
      { tag: label("low"), origins: [model(0.2)] },
      { tag: label("artist", "artist"), origins: [model(0.1)] },
      { tag: label("manual"), origins: [model(0.1), { kind: "manual" }] },
      { tag: label("high"), origins: [model(0.8)] },
      { tag: label("mid"), origins: [model(0.4)] },
    ],
    rejected: [label("out")],
  };
  const identities = [{ localTagId: "out", catalogId: "c", tag: label("c") }];
  const panel = deriveTagPanel(image, identities, DEFAULT_TAG_DISPLAY);
  expect(panel.groups.map(({ kind }) => kind)).toEqual(["manual", "model"]);
  expect(panel.general).toEqual(panel.groups.flatMap((group) => group.tags));
  expect(panel.general.map((entry) => entry.tag.id)).toEqual(["manual", "high", "mid", "low", "unknown"]);
  expect(panel.existing).toEqual(new Set(["unknown", "low", "artist", "manual", "high", "mid"]));
  expect(panel.byLocalId.get("out")).toEqual(identities);
  expect(panel).toMatchObject({ low: 1, mid: 2, excluded: 1 });
  expect(deriveTagPanel(image, identities, { ...DEFAULT_TAG_DISPLAY, low: 0.5 })).toMatchObject({ low: 2, mid: 1 });
});
