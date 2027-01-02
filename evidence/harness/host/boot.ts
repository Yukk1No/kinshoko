// 地址参数：平时不需要。给截图脚本和看某一幕的人用，用过就从地址里去掉，刷新不会再来一次。
import { clearKept } from "../world/files";
import { change, freshWorld, type Picture, reset, sampleDisk, STEPS, type StepId, uid, USER, type World, world } from "../world/store";

/** 直接到某一步：前面的步骤当作做完了，图库里已经有图。 */
function seedLibrary(draft: World, tagged = false) {
  const id = "L1";
  draft.libraries = [{ id, name: "Kinshoko", root: `${USER}\\Pictures\\Kinshoko` }];
  const files = sampleDisk.filter((file) => file.path.includes("参考图"));
  draft.pictures = files.map(
    (file, index): Picture => ({
      id: `${uid()}-${file.blob}`, libraryId: id, name: file.name, w: file.w, h: file.h, found: file.found, tags: file.tags, tagged,
      folders: [], addedAt: Date.now() - index * 1000, deletedAt: null, note: null, from: file.path,
    }),
  );
  if (tagged) draft.tagging = { state: "idle", downloaded: 0 };
}
export async function boot() {
  const url = new URL(location.href);
  const at = url.searchParams.get("at");
  const theme = url.searchParams.get("theme");
  const fresh = url.searchParams.has("fresh");
  if (fresh) {
    await clearKept();
    reset();
  }
  // at=old：升级上来的老用户；at=used：还没有图库，但旧电脑的图库在；at=<步骤>：前面几步当作做完了。
  if (at === "old")
    reset((draft) => {
      seedLibrary(draft, true);
      draft.guide = { ...draft.guide, offer: false };
    });
  else if (at && (STEPS as readonly string[]).includes(at))
    reset((draft) => {
      const step = at as StepId;
      if (step === "add") draft.libraries = [{ id: "L1", name: "Kinshoko", root: `${USER}\\Pictures\\Kinshoko` }];
      else seedLibrary(draft);
      const steps = { ...freshWorld().guide.steps };
      for (const one of STEPS.slice(0, STEPS.indexOf(step))) steps[one] = "Completed";
      draft.guide = { ...draft.guide, steps };
    });
  const lang = url.searchParams.get("lang");
  if (lang) change((draft) => void (draft.lang = lang as World["lang"]));
  // 重新载入页面等于退出后再打开：自己叫出来的那次不留。
  change((draft) => {
    draft.guide = { ...draft.guide, manual: false };
    if (draft.window !== "open") draft.window = "open";
    draft.running = true;
  });
  if (theme === "dark" || theme === "light") change((draft) => void Object.assign(draft, { theme, themePicked: true }));
  const night = matchMedia("(prefers-color-scheme: dark)");
  const follow = () => world.themePicked || change((draft) => void (draft.theme = night.matches ? "dark" : "light"));
  follow();
  night.addEventListener("change", follow);
  if (at || theme || fresh || lang) {
    for (const key of ["at", "theme", "fresh", "lang"]) url.searchParams.delete(key);
    history.replaceState(null, "", url.pathname + url.search);
  }
}
