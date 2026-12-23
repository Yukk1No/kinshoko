import type { CSSProperties } from "react";
import type { GroupMember } from "../bindings/GroupMember";
import { captureUrl, thumbnailUrl } from "../ipc";
import { SealLock } from "../ui/SealLock";
import { WarnIcon } from "../ui/WarnIcon";
import type { Entry } from "./groupMembers";
import { turned } from "./plateRows";

/**
 * 按钉图里的方式看：先裁切、翻转，再旋转。`ratio` 是格子的宽高比；转过四分之一圈时，图片元素自己的宽高要对调，
 * 转完才正好填满格子（CSS 的旋转不改变排版尺寸）。
 */
export function pictureStyle(member: GroupMember, ratio: number): CSSProperties {
  const { crop, sourceWidth, sourceHeight, placement } = member;
  const style: CSSProperties = {
    transform: `translate(-50%, -50%) rotate(${placement.rotation * 90}deg) scale(${placement.flipH ? -1 : 1}, ${placement.flipV ? -1 : 1})`,
  };
  if (turned(member)) {
    style.width = `${100 / ratio}%`;
    style.height = `${100 * ratio}%`;
  }
  if (crop) {
    // 只取选区当作图片内容，铺满或留边都不会露出选区外的像素。
    const percent = (part: number, total: number) => `${(100 * part) / total}%`;
    const origin = `${percent(crop.x, sourceWidth)} ${percent(crop.y, sourceHeight)}`;
    const size = `${percent(crop.width, sourceWidth)} ${percent(crop.height, sourceHeight)}`;
    style.objectViewBox = `xywh(${origin} ${size})`;
  }
  return style;
}

/**
 * 参考组的一张图。封印的画小圆锁（与封印遮罩同一个），找不到原图的画警示图标，都不出图。
 * `tier` 是图库缩略图的档位；钉了局部时至少用 384，不放大 128 档里的一小块。
 */
export function MemberPicture({
  entry,
  groupId,
  ratio,
  tier,
}: {
  entry: Entry;
  groupId: string;
  ratio: number;
  tier: 128 | 384;
}) {
  const { member, status } = entry;
  const { state } = status;
  const look = state.kind !== "available" ? " is-missing" : state.sealed ? " is-sealed" : "";
  return (
    <span className={`desk-picture${look}`}>
      {state.kind !== "available" ? (
        <WarnIcon size={14} />
      ) : state.sealed ? (
        <SealLock />
      ) : (
        <img
          src={
            "libraryId" in status
              ? thumbnailUrl(`${status.libraryId}/${status.imageId}/${member.crop ? 384 : tier}`)
              : captureUrl(`group/${groupId}/${status.memberId}`)
          }
          style={pictureStyle(member, ratio)}
          alt=""
          decoding="async"
          draggable={false}
        />
      )}
    </span>
  );
}
