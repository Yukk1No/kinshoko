import type { CatalogApproxView } from "../bindings/CatalogApproxView";
import type { ConditionTree } from "../bindings/ConditionTree";
import type { SearchInput } from "../bindings/SearchInput";
import type { TagGroupView } from "../bindings/TagGroupView";
import { isCursorExpired, sharedPersonalApprox, tagGroups, workspaceResolve, workspaceTagGroups } from "../ipc";
import { createBackendMirror } from "../ipc/backendMirror";
import { isLensChanged } from "../ipc/tagsAndSearch";

// 查找相关的后端镜像（#147 S12-b 从 search/、workspace/ 集中到这里）：组件与 hook 只用镜像。

export const approxKey = (lang: string, safe: boolean, safeGeneration: number, revision: string | null) =>
  JSON.stringify([lang, safe, safeGeneration, revision]);
const readApproxKey = (key: string): [string, boolean] => {
  const [lang, safe] = JSON.parse(key) as [string, boolean, number, string];
  return [lang, safe];
};

/** 个人近似对应表的应用级镜像。查询键含界面语言、安全模式视角/代次与工作区修订；修订变化由工作区镜像换成新键。 */
export const sharedPersonalApproxMirror = createBackendMirror<string, CatalogApproxView>({
  read: (key) => {
    const [lang, safe] = readApproxKey(key);
    return sharedPersonalApprox(lang, safe);
  },
  stale: isLensChanged,
});

/** 查找框标签分组的后端镜像：同一浏览透镜共用读取、过期重试与防乱序；安全模式是键的一部分。 */
export const tagGroupPickerMirror = createBackendMirror<string, TagGroupView[]>({
  read: (key) => {
    const [libraryId, safe, workspace, lang] = JSON.parse(key) as [string, boolean, boolean | null, string];
    return workspace ? workspaceTagGroups(libraryId, lang, safe) : tagGroups(libraryId, lang);
  },
  stale: (error) => isCursorExpired(error) || isLensChanged(error),
});

/** 查找条件树的后端镜像：同一个查询键共用读取、过期重试与代次防乱序；安全模式是键的一部分。 */
export const searchTreeMirror = createBackendMirror<string, ConditionTree>({
  read: (key) => {
    const [input, lang, safe, , owner] = JSON.parse(key) as [SearchInput, string, boolean, string[], string?];
    const resolved = workspaceResolve(input, lang, safe);
    if (!owner) return resolved;
    // 工作区会去掉多个图库共有的文件夹编号。编辑智能文件夹时已知所属图库，
    // 像后端 local_folders 一样限定这些项，其他项仍用工作区解析的结果。
    return resolved.then((tree) => ({
      conditions: tree.conditions.map((condition, index) => ({
        ...condition,
        any: [
          ...condition.any.filter((term) => term.kind !== "folder"),
          ...input.conditions[index]!.any.filter((term) => term.kind === "folder").map((term) => ({
            ...term,
            libraryId: owner,
          })),
        ],
      })),
    }));
  },
  // 没有活动写句柄的目录或导入写入也会通过工作区修订通知。
  topics: ["vocabulary", "workspace"],
  stale: (error) => isCursorExpired(error) || isLensChanged(error),
});
export const searchTreeKey = (
  search: SearchInput,
  lang: string,
  safe: boolean,
  providers: readonly string[],
  owner?: string,
) => JSON.stringify([search, lang, safe, providers, owner]);
