const key = "kinshoko.import.noticedTasks";

export function noticedTasks(): Set<string> {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(key) ?? "[]");
    return new Set(Array.isArray(value) ? value.filter((id): id is string => typeof id === "string") : []);
  } catch {
    return new Set();
  }
}

function save(tasks: Set<string>) {
  try {
    if (tasks.size > 0) localStorage.setItem(key, JSON.stringify([...tasks]));
    else localStorage.removeItem(key);
  } catch {
    // 忽略失败：存不下时，本窗口仍用内存去重。
  }
}

export function rememberNotice(taskId: string) {
  save(noticedTasks().add(taskId));
}

/** 只清理发出首轮读取前就已记下、且后端已不再持有的任务。 */
export function forgetMissingNotices(previous: ReadonlySet<string>, retained: ReadonlySet<string>) {
  const current = noticedTasks();
  let changed = false;
  for (const id of previous) {
    if (!retained.has(id) && current.delete(id)) changed = true;
  }
  if (changed) save(current);
}
