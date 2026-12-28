import { useCallback, useState } from "react";
import { useFoldPresence } from "../ui/useFoldPresence";

const EMPTY: ReadonlySet<string> = new Set();

const key = (libraryId: string) => `kinshoko.sidebar.folded.${libraryId}`;

function load(libraryId: string): Set<string> {
  try {
    const raw = localStorage.getItem(key(libraryId));
    return new Set(raw ? (JSON.parse(raw) as string[]) : []);
  } catch {
    // 忽略失败：本机记录不可用时默认全部展开。
    return new Set();
  }
}

/**
 * 左栏里折起了哪些文件夹（#608）：每个图库各记一份，记在本机，重开程序还在。
 * 第三项是正在收起的文件夹：子文件夹先留着放完收起动画再拿掉；减少动态效果时没有。
 */
export function useFolded(libraryId: string) {
  const [folded, setFolded] = useState(() => load(libraryId));
  const [toggled, setToggled] = useState<string>();
  const [closing, setClosing] = useFoldPresence(EMPTY);
  const toggle = useCallback(
    (id: string) => {
      setToggled(id);
      const folding = !folded.has(id);
      setFolded((was) => {
        const next = new Set(was);
        if (!next.delete(id)) next.add(id);
        try {
          localStorage.setItem(key(libraryId), JSON.stringify([...next]));
        } catch {
          // 忽略失败：存不下也照样折起，只是重开后不记得。
        }
        return next;
      });
      setClosing((was) => {
        const next = new Set(was);
        if (folding) next.add(id);
        else next.delete(id);
        return next.size ? next : EMPTY;
      });
    },
    [libraryId, folded, setClosing],
  );
  return [folded, toggle, closing, toggled] as const;
}
