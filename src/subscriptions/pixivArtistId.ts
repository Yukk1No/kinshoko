/** 与后端 `Target::pixiv_artist()` 相同的画师 ID 归一：纯数字、最长 20 位、去掉前导零。 */
export function normalizePixivArtistId(userId: string): string | null {
  if (!userId || userId.length > 20 || !/^\d+$/.test(userId)) return null;
  const digits = userId.replace(/^0+/, "") || "0";
  if (digits === "0") return null;
  const max = "18446744073709551615";
  if (digits.length > max.length || (digits.length === max.length && digits > max)) return null;
  return digits;
}

export const artistIdOrRaw = (id: string) => normalizePixivArtistId(id) ?? id;

/** 比较两位 pixiv 画师 ID；任一方不是合法 ID 时退回原样比较。 */
export function samePixivArtistId(left: string, right: string): boolean {
  return artistIdOrRaw(left) === artistIdOrRaw(right);
}

/** 画师订阅写入锁共用的键；同一画师的前导零写法落到同一把锁。 */
export function pixivArtistKey(userId: string): string {
  return `artist:${artistIdOrRaw(userId)}`;
}
