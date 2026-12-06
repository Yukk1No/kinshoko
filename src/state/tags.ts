import type { CatalogGroupView } from "../bindings/CatalogGroupView";
import type { CatalogTag } from "../bindings/CatalogTag";
import type { Vocabulary } from "../bindings/Vocabulary";
import { isLensChanged, sharedTagGroups, tagNameConflictTags, vocabulary } from "../ipc";
import { createBackendMirror } from "../ipc/backendMirror";

// 标签相关的后端镜像（#147 S12-a 从 TagAliasEditor.tsx、TagGroupsPane.tsx 集中到这里）：组件只用镜像，不再各自声明。

/** 别名编辑器的词表镜像（#780）：按资料库与标签建键，共用读取、过期重试与代次防乱序。 */
export const aliasVocabularyMirror = createBackendMirror<string, Vocabulary>({
  read: (key) => {
    const [libraryId] = JSON.parse(key) as [string, string];
    return vocabulary(libraryId);
  },
  stale: isLensChanged,
});

/** 重名对照的镜像：读取失败按原样忽略（编辑别名时它只是提示）。 */
export const nameConflictMirror = createBackendMirror<string, CatalogTag[]>({
  read: (key) => {
    const [libraryId, tagId] = JSON.parse(key) as [string, string];
    return tagNameConflictTags(libraryId, tagId);
  },
  stale: isLensChanged,
});

/** 词表与重名对照两个镜像共用的键。 */
export const aliasKey = (libraryId: string, tagId: string) => JSON.stringify([libraryId, tagId]);

/** 应用级标签分组列表镜像：工作区对话框与设置页里的同一个透镜共用读取、重试与防乱序。 */
export const sharedTagGroupsMirror = createBackendMirror<string, CatalogGroupView[]>({
  read: (key) => {
    const [lang, safe] = JSON.parse(key) as [string, boolean];
    return sharedTagGroups(lang, safe);
  },
  stale: isLensChanged,
});

export const tagGroupsKey = (lang: string, safe: boolean) => JSON.stringify([lang, safe]);
