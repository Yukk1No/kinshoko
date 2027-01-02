// 教找图时给一个一打就有结果的词：从画师自己的图名里挑，不拿固定的词去碰运气。
import { workspaceImage } from "../ipc/workspace";
import { logFailure } from "../runLog";

/** 相机、截图软件和下载时自动起的名字，不像画师记得住的词。 */
const MACHINE =
  /^(img|dsc|dscn|pxl|image|images|photo|picture|screenshot|screen|shot|capture|snapshot|wechat|weixin|mmexport|pixiv|illust|twitter|tumblr|download|untitled|copy|scan|webp|jpg|jpeg|png|gif|the|and|with|for|from|final)$/i;

function wordsIn(name: string): Set<string> {
  const stem = name.replace(/\.[a-z0-9]{2,5}$/i, "");
  const words = new Set<string>();
  // 不上界面：只用来切词，开头或结尾是这些字的一段不拿来教。
  const loose = /^[的了在和与是一]|[的了在和与是]$/;
  for (const [run] of stem.matchAll(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}ー]{2,}/gu))
    for (let size = 2; size <= 4; size++)
      for (let from = 0; from + size <= run.length; from++) {
        const word = run.slice(from, from + size);
        if (!loose.test(word)) words.add(word);
      }
  // 一串里夹着数字的多半是编号。
  for (const [run] of stem.matchAll(/(?<![\p{L}\p{N}])\p{Script=Latin}{3,14}(?![\p{L}\p{N}])/gu))
    if (!MACHINE.test(run)) words.add(run);
  return words;
}

/** 图名里反复出现、又不是每张都有的词最好：一找就剩下几张。没有合适的给 null。 */
export function wordFrom(names: readonly string[]): string | null {
  const counts = new Map<string, { word: string; count: number }>();
  for (const name of names)
    for (const word of wordsIn(name)) {
      const key = word.toLowerCase();
      const seen = counts.get(key);
      if (seen) seen.count++;
      else counts.set(key, { word, count: 1 });
    }
  const all = [...counts.values()];
  const some = all.filter((one) => one.count < names.length);
  const pool = some.length > 0 ? some : all;
  const most = Math.max(0, ...pool.map((one) => one.count));
  if (most === 0) return null;
  const best = pool.filter((one) => one.count === most);
  // 反复出现的取最长的一段；只出现一次的，取第一张图名里开头的词。
  return most > 1
    ? best.reduce((a, b) => (b.word.length > a.word.length ? b : a)).word
    : (best.findLast((one) => one.word.length <= 4 && best[0].word.startsWith(one.word.slice(0, 2))) ?? best[0]).word;
}

/** 读几张图的名字，挑一个词；读不到就算了，教程照样能说“打几个字”。 */
export async function findableWord(libraryId: string, imageIds: readonly string[]): Promise<string | null> {
  try {
    const details = await Promise.all(imageIds.map((id) => workspaceImage(libraryId, id)));
    return wordFrom(details.map((one) => one.originalName ?? ""));
  } catch (error) {
    logFailure("guide word", error);
    return null;
  }
}
