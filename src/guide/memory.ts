// 教到关窗那一步，主窗口真的会关掉，页面跟着没了。走到哪一步由后端记着，这里只留这一程的记忆
// （问过设置没有、练的是哪一步、从哪里数起），图库再打开时接着走；软件重新启动后作废。
import type { Course } from "./flow";

const KEY = "kinshoko.guide.course";

export function rememberCourse(course: Course | null) {
  try {
    if (course) localStorage.setItem(KEY, JSON.stringify(course));
    else localStorage.removeItem(KEY);
  } catch {
    // 忽略失败：存不下只是重开后从进度里没做完的那一步重新说起。
  }
}

export function recallCourse(): Course | null {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? "null") as Course | null;
    return saved?.base && saved.last && saved.pinnedAt ? saved : null;
  } catch {
    return null;
  }
}
