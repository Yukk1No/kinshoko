// 左边那一栏：开场、放在哪、放图进来、常驻、画完、目录。
import { type ComponentType, type DragEvent, type ReactNode, useEffect, useRef, useState } from "react";
import {
  ArrowRight, BookOpen, Check, ChevronRight, Crop, Folder, FolderOpen, FolderSearch, HardDrive, Image as ImageIcon, ImagePlus, Images,
  Keyboard, Monitor, Pin, Power, RotateCcw, Search, Tags, TriangleAlert, Usb, PanelBottomClose,
} from "kubai-icons-react/line";
import { Keys } from "../../../src/ui/Keys";
import { Switch } from "../../../src/ui/Switch";
import { AppIcon } from "./Desk";
import { artUrl, type Guide, type Place, type Sample, type Settings, type Step } from "./state";
import { T } from "./text";

type Change = (next: Partial<Guide>) => void;
type Icon = ComponentType<{ size?: number; strokeWidth?: number; trigger?: "none" }>;

function Foot({ onBack, children }: { onBack?: () => void; children: ReactNode }) {
  return (
    <footer className="g-foot">
      {children}
      {onBack && (
        <button type="button" className="k-btn is-quiet is-lg" onClick={onBack}>
          <span className="k-label">{T.back}</span>
        </button>
      )}
    </footer>
  );
}
function Next({ label = T.next, disabled, onClick, auto }: { label?: string; disabled?: boolean; onClick: () => void; auto?: boolean }) {
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (auto && !disabled) button.current?.focus({ preventScroll: true });
  }, [auto, disabled]);
  return (
    <button ref={button} type="button" className="k-btn is-primary is-lg g-next" disabled={disabled} onClick={onClick}>
      <span className="k-label">{label}</span>
      <ArrowRight size={16} strokeWidth={1.75} trigger="none" aria-hidden="true" />
    </button>
  );
}

export function OpenPanel({ onStart, onSkip, onOther }: { onStart: () => void; onSkip: () => void; onOther: () => void }) {
  return (
    <>
      <h1 className="g-display">
        {T.open.title.map((line) => (
          <span key={line}>{line}</span>
        ))}
      </h1>
      <p className="g-lead">
        {T.open.lead}
        <br />
        {T.open.lead2}
      </p>
      <div className="g-acts">
        <Next label={T.open.start} onClick={onStart} auto />
        <button type="button" className="k-btn is-quiet is-lg" onClick={onSkip}>
          <span className="k-label">{T.skip}</span>
        </button>
      </div>
      <p className="g-moving">
        {T.open.moving}
        <button type="button" onClick={onOther}>
          {T.open.openLibrary}
        </button>
        <button type="button" onClick={onOther}>
          {T.open.restore}
        </button>
      </p>
    </>
  );
}

const DRIVE: Record<Place, Icon> = { data: HardDrive, pictures: Images, usb: Usb };
export function PlacePanel({ guide, change, onNext, onBack }: { guide: Guide; change: Change; onNext: () => void; onBack: () => void }) {
  const text = T.place;
  const places: Place[] = guide.place === "usb" ? ["data", "pictures", "usb"] : ["data", "pictures"];
  const Drive = DRIVE[guide.place];
  return (
    <>
      <h1>{text.title}</h1>
      <p className="g-lead">{text.lead}</p>
      <div className="k-tray g-choices" role="radiogroup" aria-label={text.list}>
        {places.map((place) => {
          const Icon = DRIVE[place];
          const [name, room] = text.drives[place];
          return (
            <label key={place} className="g-choice">
              <input type="radio" name="place" checked={guide.place === place} onChange={() => change({ place })} />
              <span className="g-choice-icon">
                <Icon size={20} strokeWidth={1.75} trigger="none" />
              </span>
              <span className="g-choice-text">
                <b>
                  {name}
                  {place === "data" && <em className="k-token is-24">{text.best}</em>}
                </b>
                <small>{room}</small>
              </span>
              <i className="g-radio" />
            </label>
          );
        })}
        <button type="button" className="g-choice is-more" onClick={() => change({ place: "usb" })}>
          <span className="g-choice-icon">
            <FolderOpen size={20} strokeWidth={1.75} trigger="none" />
          </span>
          <b>{guide.place === "usb" ? text.change : text.other}</b>
          <ChevronRight size={14} strokeWidth={2} trigger="none" aria-hidden="true" />
        </button>
      </div>
      <label className="g-field">
        <span>{text.name}</span>
        <input className="k-input" value={guide.name} maxLength={40} onChange={(event) => change({ name: event.target.value })} />
      </label>
      <div className="g-path">
        <span>{text.result}</span>
        <ol>
          <li>
            <Monitor size={18} strokeWidth={1.75} trigger="none" aria-hidden="true" />
            {text.computer}
          </li>
          <li>
            <Drive size={18} strokeWidth={1.75} trigger="none" />
            {text.crumbs[guide.place]}
          </li>
          <li data-now>
            <AppIcon size={20} />
            <span className="k-name">{guide.name.trim() || text.defaultName}</span>
          </li>
        </ol>
        {guide.place === "usb" ? (
          <p className="g-warn">
            <TriangleAlert size={14} strokeWidth={2} trigger="none" aria-hidden="true" />
            {text.removable}
          </p>
        ) : (
          <p>{text.later}</p>
        )}
      </div>
      <Foot onBack={onBack}>
        <Next onClick={onNext} disabled={!guide.name.trim()} />
      </Foot>
    </>
  );
}

const readImages = async (files: Iterable<File>): Promise<Sample[]> => {
  const images = [...files].filter(({ type }) => /^image\/(jpeg|png|webp|gif)$/.test(type)).slice(0, 60);
  const read = images.map(async (file, index): Promise<Sample | null> => {
    const url = URL.createObjectURL(file);
    const size = await createImageBitmap(file).catch(() => null);
    return size && { id: `own-${index}`, url, w: size.width, h: size.height, name: file.name, file: file.name, tags: [], found: [] };
  });
  return (await Promise.all(read)).filter((one) => one !== null);
};

export function GatherPanel({
  guide,
  change,
  arrived,
  total,
  onTake,
  onNext,
  onBack,
}: {
  guide: Guide;
  change: Change;
  arrived: number;
  total: number;
  onTake: (from: "sample" | "folder" | "eagle" | Sample[]) => void;
  onNext: () => void;
  onBack: () => void;
}) {
  const text = T.gather;
  const [over, setOver] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  const { phase, settings } = guide;
  const accept = async (files: Iterable<File>) => {
    const images = await readImages(files);
    if (images.length) onTake(images);
  };
  const drag = {
    onDragOver: (event: DragEvent) => {
      event.preventDefault();
      setOver(true);
    },
    onDragLeave: () => setOver(false),
    onDrop: (event: DragEvent) => {
      event.preventDefault();
      setOver(false);
      // 拖的是文件夹或别的东西时，原型里当作导入了一个文件夹。
      const files = [...event.dataTransfer.files];
      void (files.some(({ type }) => type.startsWith("image/")) ? accept(files) : onTake("folder"));
    },
  };
  return (
    <>
      <h1>{text.title}</h1>
      {phase === "todo" ? (
        <>
          <div className="g-drop" data-over={over || undefined} {...drag}>
            <div className="g-fan" aria-hidden="true">
              {["a03", "a12", "a38"].map((id) => (
                <img key={id} src={artUrl(id)} alt="" />
              ))}
            </div>
            <b>{over ? text.dropping : text.drop}</b>
            <span>
              <button type="button" className="k-btn" onClick={() => onTake("folder")}>
                <Folder size={16} strokeWidth={1.75} trigger="none" aria-hidden="true" />
                <span className="k-label">{text.folder}</span>
              </button>
              <button type="button" className="k-btn" onClick={() => picker.current!.click()}>
                <ImagePlus size={16} strokeWidth={1.75} trigger="none" aria-hidden="true" />
                <span className="k-label">{text.files}</span>
              </button>
            </span>
            <input
              ref={picker}
              type="file"
              hidden
              multiple
              accept="image/jpeg,image/png,image/webp,image/gif"
              onChange={(event) => void accept(event.target.files ?? [])}
            />
          </div>
          <div className="k-tray g-choices">
            <button type="button" className="g-choice" onClick={() => onTake("eagle")}>
              <span className="g-choice-icon">
                <FolderOpen size={20} strokeWidth={1.75} trigger="none" />
              </span>
              <span className="g-choice-text">
                <b>{text.eagle}</b>
                <small>{text.eagleFound}</small>
              </span>
              <ChevronRight size={14} strokeWidth={2} trigger="none" aria-hidden="true" />
            </button>
            <button type="button" className="g-choice" data-target="sample" onClick={() => onTake("sample")}>
              <span className="g-choice-icon">
                <Images size={20} strokeWidth={1.75} trigger="none" />
              </span>
              <span className="g-choice-text">
                <b>{text.sample}</b>
                <small>{text.sampleHint}</small>
              </span>
              <ChevronRight size={14} strokeWidth={2} trigger="none" aria-hidden="true" />
            </button>
          </div>
        </>
      ) : (
        <div className="g-take" data-done={phase === "done" || undefined} role="status">
          <div className="g-take-line">
            <b>
              {phase === "done" && (
                <span className="g-tick">
                  <Check size={15} strokeWidth={2.5} trigger="none" />
                </span>
              )}
              {phase !== "done" ? text.busy : guide.imported ? text.done : text.sampleDone}
            </b>
            <span>{phase === "done" ? `${total} 张` : `${arrived} / ${total}`}</span>
          </div>
          <i className="g-bar">
            <i style={{ transform: `scaleX(${arrived / total})` }} />
          </i>
          {phase === "done" && <p>{guide.imported ? text.next : text.sampleNext}</p>}
        </div>
      )}
      <div className="k-tray g-settings">
        <SettingLine icon={Tags} title={text.tags} hint={text.tagsHint} note={settings.tags ? text.tagsSize : text.tagsOff}>
          <Switch checked={settings.tags} label={text.tags} onCheckedChange={(tags) => change({ settings: { ...settings, tags } })} />
        </SettingLine>
      </div>
      <Foot onBack={onBack}>
        {phase === "todo" ? (
          <button type="button" className="k-btn is-quiet is-lg" onClick={onNext}>
            <span className="k-label">{text.later}</span>
          </button>
        ) : (
          <Next onClick={onNext} disabled={phase !== "done"} auto />
        )}
      </Foot>
    </>
  );
}

function SettingLine({ icon: Icon, title, hint, note, children }: { icon: Icon; title: string; hint: string; note?: string; children: ReactNode }) {
  return (
    <div className="g-setting">
      <span className="g-choice-icon">
        <Icon size={20} strokeWidth={1.75} trigger="none" />
      </span>
      <span className="g-choice-text">
        <b>{title}</b>
        <small>{hint}</small>
        {note && <small>{note}</small>}
      </span>
      {children}
    </div>
  );
}

export function StayPanel({
  guide,
  onChange,
  onNext,
  onBack,
}: {
  guide: Guide;
  onChange: (settings: Settings, which?: "close" | "boot") => void;
  onNext: () => void;
  onBack: () => void;
}) {
  const text = T.stay;
  const { settings } = guide;
  const [recording, setRecording] = useState(new URLSearchParams(location.search).get("at") === "stay-mid");
  useEffect(() => {
    if (!recording) return;
    const press = (event: KeyboardEvent) => {
      event.preventDefault();
      event.stopPropagation();
      if (event.key === "Escape") return setRecording(false);
      if (["Control", "Shift", "Alt", "Meta"].includes(event.key)) return;
      const held = [event.ctrlKey && "Ctrl", event.altKey && "Alt", event.shiftKey && "Shift"].filter(Boolean);
      const name = event.code.replace(/^Key|^Digit/, "");
      // 单个字母会挡住打字，要配 Ctrl、Alt；功能键可以单用。
      if (!held.length && !/^F\d+$/.test(name)) return;
      onChange({ ...settings, key: [...held, name].join("+") });
      setRecording(false);
    };
    addEventListener("keydown", press, true);
    return () => removeEventListener("keydown", press, true);
  }, [recording, settings, onChange]);
  return (
    <>
      <h1>{text.title}</h1>
      <p className="g-lead">{text.lead}</p>
      <div className="k-tray g-settings">
        <SettingLine icon={PanelBottomClose} title={text.close} hint={settings.stay ? text.closeOn.replace("F1", settings.key) : text.closeOff}>
          <Switch checked={settings.stay} label={text.close} onCheckedChange={(stay) => onChange({ ...settings, stay }, "close")} />
        </SettingLine>
        <SettingLine icon={Power} title={text.boot} hint={settings.boot ? text.bootOn : text.bootOff}>
          <Switch checked={settings.boot} label={text.boot} onCheckedChange={(boot) => onChange({ ...settings, boot }, "boot")} />
        </SettingLine>
        <SettingLine icon={Keyboard} title={text.key} hint={text.keyHint}>
          {recording ? (
            <button type="button" className="k-btn is-sm g-record" onClick={() => setRecording(false)}>
              <span className="k-label">{text.record}</span>
            </button>
          ) : (
            <span className="g-keyset">
              <Keys accelerator={settings.key} />
              <button type="button" className="k-btn is-sm" onClick={() => setRecording(true)}>
                <span className="k-label">{text.change}</span>
              </button>
            </span>
          )}
        </SettingLine>
      </div>
      <p className="g-note">
        {text.later}
        <button type="button" onClick={() => onChange(settings, "close")}>
          <RotateCcw size={13} strokeWidth={1.75} trigger="none" aria-hidden="true" />
          {text.replay}
        </button>
      </p>
      <Foot onBack={onBack}>
        <Next onClick={onNext} label={guide.single ? T.index.backToIndex : text.ok} />
      </Foot>
    </>
  );
}

export function DonePanel({ guide, onEnter, onIndex }: { guide: Guide; onEnter: () => void; onIndex: () => void }) {
  return (
    <>
      <h1 className="g-display">{T.done.title}</h1>
      <p className="g-lead">{T.done.lead}</p>
      <dl className="g-recap">
        {T.done.keys.map(([key, name]) => (
          <div key={key}>
            <dt>
              <Keys accelerator={key === "F1" ? guide.settings.key : key} />
            </dt>
            <dd>{name}</dd>
          </div>
        ))}
      </dl>
      <div className="g-acts">
        <Next label={T.done.enter} onClick={onEnter} auto />
        <button type="button" className="k-btn is-quiet is-lg" onClick={onIndex}>
          <span className="k-label">{T.done.index}</span>
        </button>
      </div>
      <p className="g-credit">{T.credit}</p>
    </>
  );
}

const CHAPTERS: [Step & keyof typeof T.index.rows, Icon][] = [
  ["gather", ImageIcon],
  ["find", Search],
  ["save", FolderSearch],
  ["pin", Pin],
  ["snap", Crop],
  ["stay", PanelBottomClose],
];
export function IndexPanel({ onPick, onAll, onClose }: { onPick: (step: Step) => void; onAll: () => void; onClose: () => void }) {
  return (
    <>
      <h1>{T.index.title}</h1>
      <p className="g-lead">{T.index.lead}</p>
      <div className="k-tray g-choices">
        {CHAPTERS.map(([step, Icon]) => (
          <button key={step} type="button" className="g-choice" onClick={() => onPick(step)}>
            <span className="g-choice-icon">
              <Icon size={20} strokeWidth={1.75} trigger="none" />
            </span>
            <span className="g-choice-text">
              <b>{T.index.rows[step][0]}</b>
              <small>{T.index.rows[step][1]}</small>
            </span>
            <ChevronRight size={14} strokeWidth={2} trigger="none" aria-hidden="true" />
          </button>
        ))}
      </div>
      <Foot>
        <button type="button" className="k-btn is-lg" onClick={onAll}>
          <BookOpen size={16} strokeWidth={1.75} trigger="none" aria-hidden="true" />
          <span className="k-label">{T.index.all}</span>
        </button>
        <button type="button" className="k-btn is-quiet is-lg" onClick={onClose}>
          <span className="k-label">{T.index.close}</span>
        </button>
      </Foot>
    </>
  );
}

