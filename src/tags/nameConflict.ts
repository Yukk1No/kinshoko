import type { CatalogTag } from "../bindings/CatalogTag";
import type { TagNamespace } from "../bindings/TagNamespace";
import type { LibraryTagMapping } from "../bindings/LibraryTagMapping";

// Match Rust search::fold: NFKC, then lowercase each Unicode scalar independently.
export const foldName = (text: string) =>
  Array.from(text.replace(/^\p{White_Space}+|\p{White_Space}+$/gu, "").normalize("NFKC"), (character) =>
    character.toLowerCase(),
  ).join("");

export function nameConflict(
  tags: readonly CatalogTag[],
  self: { id?: string; namespace: TagNamespace },
  text: string,
  mappings: readonly LibraryTagMapping[] = [],
) {
  const word = foldName(text);
  if (!word) return undefined;
  const matches = (names: readonly { name: string }[]) => names.some((name) => foldName(name.name) === word);
  const retainedMatches = new Set(
    mappings
      .filter(
        (mapping) =>
          mapping.nameProvenance === "pending" && (matches(mapping.legacy.names) || matches(mapping.legacy.aliases)),
      )
      .map((mapping) => mapping.catalogId),
  );
  return tags.find(
    (tag) =>
      tag.id !== self.id &&
      tag.namespace === self.namespace &&
      (retainedMatches.has(tag.id) ||
        matches(tag.names) ||
        matches(tag.defaultNames) ||
        matches(tag.namePreferences) ||
        matches(tag.sourceNames ?? []) ||
        matches(tag.aliases) ||
        (tag.names.length === 0 &&
          tag.external.length > 0 &&
          foldName(tag.external[0].name.replaceAll("_", " ")) === word)),
  );
}
