// 地址参数：平时不需要。给截图脚本和看某一幕的人用，用过就从地址里去掉，刷新不会再来一次。
import { clearKept } from "../world/files";
import { change, freshWorld, type GuideState, type Picture, reset, sampleDisk, STEPS, type StepId, uid, USER, type World, world } from "../world/store";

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
  if (at === "upgraded") {
    reset((draft) => {
      seedLibrary(draft, true);
      draft.guide = { ...draft.guide, status: "off" };
      draft.toldStay = true;
    });
  } else if (at === "done") {
    reset((draft) => {
      seedLibrary(draft);
      draft.guide = { ...draft.guide, status: "off", done: [...STEPS] };
      draft.toldStay = true;
    });
  } else if (at && (STEPS as readonly string[]).includes(at)) {
    reset((draft) => {
      const step = at as StepId;
      if (step === "add") draft.libraries = [{ id: "L1", name: "Kinshoko", root: `${USER}\\Pictures\\Kinshoko` }];
      else seedLibrary(draft);
      const guide: GuideState = { ...freshWorld().guide, status: "on", step, done: STEPS.slice(0, STEPS.indexOf(step)) };
      draft.guide = guide;
    });
  }
  if (theme === "dark" || theme === "light") change((draft) => void Object.assign(draft, { theme, themePicked: true }));
  const night = matchMedia("(prefers-color-scheme: dark)");
  const follow = () => world.themePicked || change((draft) => void (draft.theme = night.matches ? "dark" : "light"));
  follow();
  night.addEventListener("change", follow);
  if (at || theme || fresh) {
    for (const key of ["at", "theme", "fresh"]) url.searchParams.delete(key);
    history.replaceState(null, "", url.pathname + url.search);
  }
}
