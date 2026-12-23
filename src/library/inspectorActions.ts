import { createContext } from "react";
import type { BrowserCard } from "../wall/Wall";
import type { GroupPick, WallMenuActions } from "../wall/WallMenu";

/** 图片墙给详情面板的动作：和右键菜单是同一套。没有图片墙时（只挂面板的地方）不给，面板就不画这些按钮。 */
export type InspectorActions = {
  /** 面板正在显示的那张。 */
  card: BrowserCard;
  /** 查看器开着：大图已经在旁边，面板不再放一张。 */
  viewing: boolean;
  wall: Pick<WallMenuActions, "open" | "pin" | "addToGroup" | "newGroup" | "groups">;
  /** 参考组多时打开选择浮层，和右键菜单是同一个。 */
  onPickGroup: (pick: GroupPick) => void;
};

export const InspectorActionsContext = createContext<InspectorActions | null>(null);
