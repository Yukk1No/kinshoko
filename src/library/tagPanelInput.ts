import type { ImageTag } from "../bindings/ImageTag";
import type { ImageTags } from "../bindings/ImageTags";
import type { ResolvedTagIdentity } from "../bindings/ResolvedTagIdentity";
import type { TagDisplay } from "../bindings/TagDisplay";
import type { TagEdit } from "../bindings/TagEdit";
import type { TagNamespace } from "../bindings/TagNamespace";
import { confidenceBand, tagStanding, type TagStanding } from "../tags/tagConfidence";

import { splitTags } from "./PrimaryTags";

export const NAMESPACES: TagNamespace[] = ["general", "artist", "character", "work"];

type Group = { kind: TagStanding["kind"]; tags: ImageTag[] };

/**
 * 按出处分组（#482）：你添加的 / 导入 / 打标模型（按可信度从高到低，没有分数的在后）；空组不列。
 * 不分组时也按这个次序排成一列：人写的在前，模型标签在后。
 */
export function deriveTagPanel(
  tags: ImageTags | null,
  identities: readonly ResolvedTagIdentity[],
  display: TagDisplay,
) {
  // 一个本库标签可对应多条身份，查找和说明用全部，改名用第一条。
  const byLocalId = Map.groupBy(identities, (identity) => identity.localTagId);
  const existing = new Set<string>();
  const scoreOf = new Map<ImageTag, number>();
  let low = 0;
  let mid = 0;
  const byStanding = Object.groupBy(tags?.tags ?? [], (entry) => {
    existing.add(entry.tag.id);
    const standing = tagStanding(entry.origins);
    if (standing.kind === "model") {
      scoreOf.set(entry, standing.score ?? -1);
      if (entry.tag.namespace === "general") {
        const band = standing.score === null ? "mid" : confidenceBand(standing.score, display);
        if (band === "low") low++;
        if (band === "mid") mid++;
      }
    }
    return standing.kind;
  });
  byStanding.model?.sort((a, b) => scoreOf.get(b)! - scoreOf.get(a)!);

  const groups: Group[] = [];
  const properties: ImageTag[] = [];
  for (const kind of ["manual", "imported", "model"] as const) {
    const general: ImageTag[] = [];
    for (const entry of byStanding[kind] ?? []) {
      if (entry.tag.namespace === "general") general.push(entry);
      else properties.push(entry);
    }
    if (general.length) groups.push({ kind, tags: general });
  }
  const { primary } = splitTags(properties, (entry) => entry.tag);
  const general = groups.flatMap((group) => group.tags);
  return { byLocalId, existing, primary, general, groups, low, mid, excluded: tags?.rejected.length ?? 0 };
}

/**
 * 输入框里的字：开头写了类别（“角色：初音”“作品:xx”，与标签的显示名同一写法）就按它新建，候选也只列这个类别。
 * 全角、半角冒号都认；不写类别时 `namespace` 为 null。
 */
// 半角或全角冒号结尾（全角写成转义，免得被当成写死的界面文字）。
const ENDS_WITH_COLON = new RegExp("[:" + String.fromCharCode(0xff1a) + "]$");

export function parseTyped(
  text: string,
  prefixOf: (namespace: TagNamespace) => string,
): { namespace: TagNamespace | null; name: string } {
  const trimmed = text.trim();
  for (const namespace of NAMESPACES) {
    const prefix = prefixOf(namespace).trim().replace(ENDS_WITH_COLON, "");
    if (!prefix) continue;
    const head = trimmed.slice(0, prefix.length + 1);
    if (
      head.length === prefix.length + 1 &&
      ENDS_WITH_COLON.test(head) &&
      head.slice(0, -1).toLocaleLowerCase() === prefix.toLocaleLowerCase()
    )
      return { namespace, name: trimmed.slice(prefix.length + 1).trim() };
  }
  return { namespace: null, name: trimmed };
}

/**
 * 在候选行上按键或单击做什么：回车 / 单击添加；Alt+回车 / Ctrl+单击排除，与查找框的写法相同；
 * Shift+回车 / Shift+单击改回自动（行尾按钮不可聚焦，键盘靠它）。
 */
export const decisionOf = (event: {
  type: string;
  altKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
}): TagEdit["kind"] =>
  event.shiftKey
    ? "clear"
    : (event.type === "keydown" ? event.altKey : event.ctrlKey || event.metaKey)
      ? "reject"
      : "add";
