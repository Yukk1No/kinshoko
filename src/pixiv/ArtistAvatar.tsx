import { useState } from "react";
import { pixivImageSrc } from "../ipc/pixivBrowse";

/** 画师的 pixiv 头像；没有或读不出来时是名字的第一个字。名字总在旁边写着，头像只是装饰。大小由 `className` 定。 */
export function ArtistAvatar({
  name,
  avatar,
  className,
  userId,
}: {
  name: string;
  avatar: string | null;
  className: string;
  userId?: string;
}) {
  const src = avatar ? pixivImageSrc(avatar) : null;
  const [failed, setFailed] = useState<string | null>(null);
  const tone = userId ? ["rose", "gold", "green"][Number(userId.slice(-2)) % 3] : undefined;
  return (
    <span className={className} data-tone={tone} aria-hidden="true">
      {src && failed !== src ? (
        <img src={src} alt="" draggable={false} onError={() => setFailed(src)} />
      ) : (
        Array.from(name.trim())[0]?.toUpperCase()
      )}
    </span>
  );
}
