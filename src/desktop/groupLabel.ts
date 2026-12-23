import type { GroupSummary } from "../bindings/GroupSummary";
import { formatMoment } from "../i18n/format";
import { i18n } from "../i18n/instance";

/** 参考组的名称；没有名称时写“未命名”。旁边另有封面或日期的地方（侧栏的页标题与名单）用它。 */
export function groupName(group: Pick<GroupSummary, "name">): string {
  return group.name.trim() || i18n.t("desktop:deskPanel.unnamed");
}

/**
 * 参考组在一行字里的叫法（右键菜单、轻提示、读屏名称）：名称；没有名称时是“未命名”加新建的日期和时间，
 * 几个未命名的组因此分得清。
 */
export function groupLabel(group: Pick<GroupSummary, "name" | "createdAt">): string {
  return group.name.trim() || `${groupName(group)} ${formatMoment(group.createdAt)}`;
}

/** 本地日期 `YYYY-MM-DD`：成员按添加日期分段（#588“按天分段”），也是“移到新参考组”的参数。 */
export function localDay(at: number): string {
  const d = new Date(at);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
