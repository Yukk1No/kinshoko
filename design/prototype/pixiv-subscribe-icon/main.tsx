// “订阅”用文字还是图标：画师页样本（../pixiv-artists）原样借用，只换未订阅卡片上的按钮。只用来看界面，不进正式程序。
import { ARTISTS } from "../pixiv-artists/artists";
import "./subscribe.css";
import { VARIANTS } from "./SubscribeButton";

/** `compare`：每行一个方案，四列是同样的四位画师；行里的方案由画师号的首位决定。 */
const COLUMNS = ["蓮見ゆう", "白塔", "青井ミナト", "A. Watanabe (commissions open)"];
if (new URLSearchParams(location.search).has("compare")) {
  const picked = COLUMNS.map((name) => ARTISTS.find((artist) => artist.name === name)!);
  const rows = VARIANTS.flatMap((_, line) =>
    picked.map((artist, column) => {
      const userId = `${line + 1}000${column}`;
      return {
        ...artist,
        userId,
        subscription: artist.subscription && {
          ...artist.subscription,
          id: `s-${userId}`,
          target: { kind: "pixivArtist" as const, userId },
        },
      };
    }),
  );
  ARTISTS.splice(0, ARTISTS.length, ...rows);
}
await import("../pixiv-artists/main");
