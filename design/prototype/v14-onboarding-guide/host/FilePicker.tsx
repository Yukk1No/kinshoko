// Windows 选择文件窗口的替身。选图时先到“这台电脑”：一个大按钮，打开浏览器真正的选择窗口。原型自带的图放在左下面，写明是自带的。
import { ArrowUp, ChevronRight, Download, Folder, FolderOpen, Image as Picture, Monitor, XSmall } from "kubai-icons-react/line";
import { type ChangeEvent, type MouseEvent, useEffect, useRef, useState } from "react";
import { filesUnder } from "../world/backend";
import { putOnDisk } from "../world/files";
import { OLD_LIBRARY, PLACES, USER, useWorld } from "../world/store";
import { barShown } from "../guide/flow";
import { focusApp } from "./desk";
import { type Picker, setUi } from "./ui";

const PICTURES = `${USER}\\Pictures`;
const places = [
  { path: PICTURES, name: "图片", Icon: Picture },
  { path: PLACES.down, name: "下载", Icon: Download },
  { path: PLACES.desk, name: "桌面", Icon: Folder },
];
/** 真正的这台电脑：内容由浏览器的选择窗口给。 */
const MINE = "这台电脑";
const nameOf = (path: string) => places.find((one) => one.path === path)?.name ?? path.slice(path.lastIndexOf("\\") + 1);
const foldersIn = (path: string, picking: boolean) => (path === PICTURES ? [PLACES.ref, ...(picking ? [OLD_LIBRARY] : [])] : []);

export function FilePicker({ picker }: { picker: Picker }) {
  useWorld();
  const folder = picker.mode === "folder";
  const [place, setPlace] = useState<string>(folder ? PICTURES : MINE);
  const [chosen, setChosen] = useState<string[]>([]);
  const [anchor, setAnchor] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [refused, setRefused] = useState(false);
  const [band, setBand] = useState<{ x: number; y: number; w: number; h: number } | null>(null);
  const grid = useRef<HTMLDivElement>(null);
  const real = useRef<HTMLInputElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const mine = place === MINE;
  const files = mine ? [] : filesUnder(place);
  const folders = foldersIn(place, folder);
  const close = (paths: string[] | null) => {
    setUi({ picker: null });
    picker.done(paths);
    setTimeout(focusApp, 0);
  };
  useEffect(() => root.current?.focus(), []);
  const go = (path: string) => {
    setPlace(path);
    setChosen([]);
  };
  const pick = (event: MouseEvent, path: string) => {
    const all = files.map((file) => file.path);
    if (event.shiftKey && anchor) {
      const [from, to] = [all.indexOf(anchor), all.indexOf(path)].sort((a, b) => a - b);
      return setChosen(all.slice(Math.max(0, from), to + 1));
    }
    setAnchor(path);
    if (event.ctrlKey || event.metaKey || (event.target as Element).closest(".d-file-check"))
      return setChosen((now) => (now.includes(path) ? now.filter((one) => one !== path) : [...now, path]));
    setChosen([path]);
  };
  const accept = () => {
    if (folder) close([chosen[0] ?? place]);
    else if (chosen.length === 1 && (folders as string[]).includes(chosen[0])) go(chosen[0]);
    else if (chosen.length) close(chosen);
  };
  const fromHere = async (event: ChangeEvent<HTMLInputElement>) => {
    const given = event.target.files?.length ?? 0;
    const list = [...(event.target.files ?? [])].filter((file) => file.type.startsWith("image/"));
    event.target.value = "";
    setRefused(given > 0 && !list.length);
    if (!list.length) return;
    setBusy(true);
    const to = folder ? `${USER}\\${list[0].webkitRelativePath.split("/")[0] || "我的图"}` : `${USER}\\我的图`;
    const rows = await Promise.all(list.map((file) => putOnDisk(file, to)));
    const paths = rows.flatMap((row) => (row ? [row.path] : []));
    setBusy(false);
    if (paths.length) close(folder ? [to] : paths);
    else setRefused(true);
  };
  /** 在空白处按住拖动，框住几张。 */
  const startBand = (event: MouseEvent) => {
    if (folder || event.button !== 0 || (event.target as Element).closest("button")) return;
    const box = grid.current!.getBoundingClientRect();
    const from = { x: event.clientX, y: event.clientY };
    setChosen([]);
    const move = (next: globalThis.MouseEvent) => {
      const area = {
        x: Math.min(from.x, next.clientX), y: Math.min(from.y, next.clientY),
        w: Math.abs(next.clientX - from.x), h: Math.abs(next.clientY - from.y),
      };
      setBand({ ...area, x: area.x - box.left + grid.current!.scrollLeft, y: area.y - box.top + grid.current!.scrollTop });
      setChosen(
        [...grid.current!.querySelectorAll<HTMLElement>("[data-file]")].flatMap((node) => {
          const at = node.getBoundingClientRect();
          const hit = at.left < area.x + area.w && at.right > area.x && at.top < area.y + area.h && at.bottom > area.y;
          return hit ? [node.dataset.file!] : [];
        }),
      );
    };
    const up = () => {
      setBand(null);
      removeEventListener("mousemove", move);
      removeEventListener("mouseup", up);
    };
    addEventListener("mousemove", move);
    addEventListener("mouseup", up);
  };
  const shown = chosen.map(nameOf);
  return (
    <div className="d-picker-back" data-nosnap="" data-bar={barShown() || undefined}>
      <div
        ref={root}
        className="d-picker"
        role="dialog"
        aria-modal="true"
        aria-label={folder ? "选择文件夹" : "打开"}
        tabIndex={-1}
        onKeyDown={(event) => {
          if (event.key === "Escape") close(null);
          else if (event.key === "Enter" && !(event.target instanceof HTMLButtonElement)) accept();
          else if (event.key === "a" && (event.ctrlKey || event.metaKey) && !folder) {
            event.preventDefault();
            setChosen(files.map((file) => file.path));
          }
        }}
      >
        <header>
          <span>{folder ? "选择文件夹" : "打开"}</span>
          <button type="button" aria-label="关闭" onClick={() => close(null)}>
            <XSmall size={16} strokeWidth={1.5} trigger="none" />
          </button>
        </header>
        <div className="d-picker-path">
          <button type="button" aria-label="上一级" disabled={place !== PLACES.ref} onClick={() => go(PICTURES)}>
            <ArrowUp size={15} strokeWidth={1.75} trigger="none" />
          </button>
          <p>
            {place === PLACES.ref && (
              <>
                图片 <ChevronRight size={12} strokeWidth={1.75} trigger="none" />
              </>
            )}{" "}
            {nameOf(place)}
          </p>
        </div>
        <nav aria-label="位置">
          <button type="button" data-on={mine || undefined} onClick={() => (folder ? real.current?.click() : go(MINE))}>
            <Monitor size={16} strokeWidth={1.75} trigger="none" />
            {folder ? "这台电脑里的文件夹" : MINE}
          </button>
          <p>原型自带的图</p>
          {places.map(({ path, name, Icon }) => (
            <button key={path} type="button" data-on={place === path || (place === PLACES.ref && path === PICTURES) || undefined} onClick={() => go(path === PICTURES && !folder ? PLACES.ref : path)}>
              <Icon size={16} strokeWidth={1.75} trigger="none" />
              {name}
            </button>
          ))}
          <input
            ref={real}
            type="file"
            accept="image/*"
            multiple
            hidden
            {...(folder && ({ webkitdirectory: "" } as object))}
            onChange={(event) => void fromHere(event)}
          />
        </nav>
        {/* biome-ignore lint: 空白处拖框只是选文件的快捷方式，键盘用 Ctrl+A */}
        <div className="d-picker-grid" ref={grid} onMouseDown={startBand}>
          {mine && (
            <div className="d-mine" data-refused={refused || undefined}>
              <FolderOpen size={44} strokeWidth={1.25} trigger="none" aria-hidden="true" />
              <button type="button" disabled={busy} onClick={() => real.current?.click()}>
                {busy ? "正在读取" : "选这台电脑里的图"}
              </button>
              <p>{refused ? "刚才选的不是图片，换几张试试" : "按住 Ctrl 可以选好几张"}</p>
            </div>
          )}
          {folders.map((path) => (
            <button
              key={path}
              type="button"
              className="d-file"
              data-folder={path}
              data-on={chosen.includes(path) || undefined}
              onClick={() => setChosen([path])}
              onDoubleClick={() => go(path)}
            >
              <span className="d-file-folder">
                <Folder size={58} strokeWidth={1} trigger="none" />
              </span>
              {nameOf(path)}
            </button>
          ))}
          {files.map((file) => (
            <button
              key={file.path}
              type="button"
              className="d-file"
              data-file={file.path}
              data-on={chosen.includes(file.path) || undefined}
              disabled={folder}
              onClick={(event) => pick(event, file.path)}
              onDoubleClick={() => close([file.path])}
            >
              <span className="d-file-look">
                <img src={`/__thumb/disk/x-${file.blob}/160`} alt="" draggable={false} />
                <i className="d-file-check" aria-hidden="true" />
              </span>
              {file.name}
            </button>
          ))}
          {band && <i className="d-band" style={{ left: band.x, top: band.y, width: band.w, height: band.h }} />}
        </div>
        <footer>
          <label>
            {folder ? "文件夹" : "文件名"}
            <input readOnly value={busy ? "正在读取…" : folder ? nameOf(chosen[0] ?? place) : shown.length > 1 ? `选了 ${shown.length} 个文件` : (shown[0] ?? "")} />
          </label>
          <button type="button" className="is-main" disabled={busy || (!folder && !chosen.length)} onClick={accept}>
            {folder ? "选择文件夹" : "打开"}
          </button>
          <button type="button" onClick={() => close(null)}>
            取消
          </button>
        </footer>
      </div>
    </div>
  );
}
