import { isTrashScope } from "../library/trashScope";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  Checkbox,
  ClipboardPaste,
  Copy,
  Crop,
  Download,
  FileImage,
  FolderInput,
  FolderMinus,
  FolderOpen,
  FolderSearch,
  Images,
  Layers,
  LayoutDashboard,
  Maximize,
  PanelRight,
  Pin,
  Plus,
  RotateCcw,
  ShieldCheck,
  Trash,
} from "kubai-icons-react/line";
import { Menu, MenuCheckboxItem, MenuItem, MenuRadioItem, MenuSeparator, MenuSubmenu, MenuTip } from "../ui/Menu";
import { PICKER_SEARCH_FROM, PickerPopover } from "../ui/PickerPopover";
import type { BrowseScope } from "../bindings/BrowseScope";
import type { ContentRating } from "../bindings/ContentRating";
import type { GroupSummary } from "../bindings/GroupSummary";
import type { ImageEdit } from "../bindings/ImageEdit";
import { PointPicker } from "./PointPicker";
import { type FolderPut, folderLibraryOf } from "./putInFolder";
import type { BrowserCard } from "./Wall";
import { type FolderPick, WallFolderPicker } from "./WallFolderPicker";
import { pagesOf } from "./imageSets";
import { pinSummary, selectionPinLabel } from "./selectionPin";
import { groupLabel } from "../desktop/groupLabel";
import { errorText } from "../ipc/commandError";

/** 右键菜单作用的对象：一组卡片（右键的那张，或它所在的整组选择），或图片墙的空白处。point 为指针位置（CSS 像素，窗口客户区）。 */
export type WallMenuTarget =
  | { kind: "cards"; count?: number; cards: BrowserCard[]; point: { x: number; y: number } }
  | { kind: "blank"; point: { x: number; y: number } };

export type ImportSource = "files" | "folder" | "eagle";

/** 菜单项调用的动作。每一项另有入口：快捷键、选择操作条、详情面板、导入按钮或拖放。 */
export type WallMenuActions = {
  open: (card: BrowserCard) => void;
  pin: (cards: BrowserCard[], point: { x: number; y: number }) => void;
  /** 打开查看器并进入框选。 */
  crop: (card: BrowserCard) => void;
  /** clear：整理后这些图会离开当前范围（移出、删除、还原），随之取消选择。 */
  edit: (cards: BrowserCard[], edits: ImageEdit[], clear: boolean) => void;
  /** 移到或加入文件夹；轻提示里能撤销。 */
  putInFolder: (cards: BrowserCard[], put: FolderPut) => void;
  /** `point`：右键处；加进的正是桌面上的参考组时图钉在这里。 */
  addToGroup: (cards: BrowserCard[], groupId: string, point?: { x: number; y: number }) => void;
  /** 新参考组：换成空桌面，把这些图钉上去；原来桌面上那一组留着。 */
  newGroup: (cards: BrowserCard[], point: { x: number; y: number }) => void;
  inspectSources: (card: BrowserCard) => void;
  /** 彻底删除（先确认受影响的参考组）。 */
  purge: (cards: BrowserCard[]) => void;
  importFrom: (source: ImportSource) => void;
  /** 复制图片：原图像素放进剪贴板（#105）。 */
  copy: (card: BrowserCard) => void;
  /** 在资源管理器中显示原文件（#105）。 */
  reveal: (card: BrowserCard) => void;
  /** 从剪贴板导入，走普通导入与保存位置选择（#105）。 */
  importClipboard: () => void;
  /** 剪贴板里有没有图片；菜单打开时读一次，没有时“从剪贴板导入”禁用。 */
  clipboardHasImage: () => Promise<boolean>;
  selectAll: () => void;
  setDensity: (value: number) => void;
  /** 这张图是否直接放在这个文件夹里（不算子文件夹）；“含子文件夹”的范围里据此决定能否“从此文件夹移出”。 */
  inFolder: (card: BrowserCard, folderId: string) => Promise<boolean>;
  groups: () => Promise<GroupSummary[]>;
};

/** 图片大小的几档预设（目标列宽，与密度滑条同一个值）。 */
export const DENSITY_PRESETS: { value: number; label: "small" | "medium" | "large" | "huge" }[] = [
  { value: 160, label: "small" },
  { value: 240, label: "medium" },
  { value: 320, label: "large" },
  { value: 400, label: "huge" },
];

const RATINGS: ContentRating[] = ["general", "sensitive", "questionable", "explicit"];

const icon = (Icon: typeof Pin) => <Icon size={14} strokeWidth={1.75} trigger="parent" />;

/** 菜单打开时读一次剪贴板：读到之前与读不到时不禁用（真去导入时再报告原因）。 */
function ClipboardImport({ actions, disabled }: { actions: WallMenuActions; disabled: boolean }) {
  const { t } = useTranslation(["wall", "common"]);
  const [hasImage, setHasImage] = useState<boolean | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies(actions.clipboardHasImage): 每次打开菜单只读一次
  useEffect(() => {
    let alive = true;
    actions.clipboardHasImage().then(
      (value) => alive && setHasImage(value),
      () => {},
    );
    return () => {
      alive = false;
    };
  }, []);
  return (
    <MenuItem
      icon={icon(ClipboardPaste)}
      kbd="Ctrl V"
      disabled={disabled || hasImage === false}
      onClick={actions.importClipboard}
    >
      {t("menu.importClipboard")}
    </MenuItem>
  );
}

/** 子菜单打开时才读的列表；读不到时显示原因。 */
function useList<T>(load: () => Promise<T[]>) {
  const [state, setState] = useState<{ items: T[] | null; problem: string | null }>({ items: null, problem: null });
  // biome-ignore lint/correctness/useExhaustiveDependencies(load): 每次打开子菜单只读一次；load 每次渲染都是新函数
  useEffect(() => {
    let alive = true;
    load().then(
      (items) => alive && setState({ items, problem: null }),
      (e) => alive && setState({ items: [], problem: errorText(e) }),
    );
    return () => {
      alive = false;
    };
  }, []);
  return state;
}

/** 参考组多得菜单里放不下：关掉菜单，在指针处打开选择浮层去挑。 */
export type GroupPick = {
  groups: GroupSummary[];
  point: { x: number; y: number };
  choose: (groupId: string) => void;
  /** 名单第一行的“新参考组”。 */
  create: () => void;
};

/** “新参考组”在选择浮层里的行号；参考组自己的编号是 UUID，不会相同。 */
const NEW_GROUP = "new";

type GroupTarget = {
  actions: Pick<WallMenuActions, "addToGroup" | "newGroup" | "groups">;
  cards: BrowserCard[];
  /** 图钉钉在哪里。 */
  point: { x: number; y: number };
};

/** 能加入的参考组与“新参考组”。名单在菜单打开时读一次；`pick` 只在多得菜单里放不下时给出。 */
function useGroups({ actions, cards, point }: GroupTarget) {
  const { items, problem } = useList(actions.groups);
  const groups = items?.filter((g) => !g.problem) ?? [];
  const choose = (groupId: string) => actions.addToGroup(cards, groupId, point);
  const create = () => actions.newGroup(cards, point);
  const pick: GroupPick | null = groups.length >= PICKER_SEARCH_FROM ? { groups, point, choose, create } : null;
  return { loading: !items, problem, groups, choose, create, pick };
}

/** “新参考组”与各个参考组的菜单行。 */
function GroupRows({ loading, problem, groups, choose, create }: ReturnType<typeof useGroups>) {
  const { t } = useTranslation(["wall", "desktop"]);
  return (
    <>
      <MenuItem icon={icon(Plus)} onClick={create}>
        {t("desktop:deskPanel.newGroup")}
      </MenuItem>
      {(loading || problem || groups.length > 0) && <MenuSeparator />}
      {loading && <MenuTip>{t("menu.loadingGroups")}</MenuTip>}
      {problem && <MenuTip>{problem}</MenuTip>}
      {groups.map((g) => (
        <MenuItem key={g.id} icon={icon(LayoutDashboard)} onClick={() => choose(g.id)}>
          {groupLabel(g)}
        </MenuItem>
      ))}
    </>
  );
}

/**
 * “加入参考组”：几个组时是子菜单；多了菜单会超出窗口又不能滚，改成一项，交给 `onPickGroup` 打开选择浮层。
 * 读到名单之前先是子菜单，里面写读取中。
 */
function AddToGroup({ onPickGroup, ...target }: GroupTarget & { onPickGroup?: (pick: GroupPick) => void }) {
  const { t } = useTranslation("wall");
  const groups = useGroups(target);
  const { pick } = groups;
  const label = t("menu.addToGroup");
  if (onPickGroup && pick)
    return (
      <MenuItem icon={icon(LayoutDashboard)} onClick={() => onPickGroup(pick)}>
        {t("menu.addToGroupItem")}
      </MenuItem>
    );
  return (
    <MenuSubmenu icon={icon(LayoutDashboard)} label={label} popupLabel={label} width={220}>
      <GroupRows {...groups} />
    </MenuSubmenu>
  );
}

/** 详情面板“加入参考组”按钮的菜单内容，和右键菜单同一份名单；组多时交给 `onPickGroup`，由调用方收起菜单。 */
export function GroupList({ onPickGroup, ...target }: GroupTarget & { onPickGroup: (pick: GroupPick) => void }) {
  const groups = useGroups(target);
  const many = groups.pick !== null;
  // biome-ignore lint/correctness/useExhaustiveDependencies: 名单读到后只交一次
  useEffect(() => {
    if (groups.pick) onPickGroup(groups.pick);
  }, [many]);
  return many ? null : <GroupRows {...groups} />;
}

/**
 * 右键菜单关掉后在原来的指针处打开的参考组名单。菜单先把焦点还给图片墙，浮层再拿走；关掉浮层时交回同一处。
 */
function GroupPicker({ pick, onClose }: { pick: GroupPick; onClose: () => void }) {
  const { t } = useTranslation(["wall", "desktop"]);
  return (
    <PointPicker point={pick.point} onClose={onClose}>
      {({ ready, anchor, close }) => (
        <PickerPopover
          open={ready}
          destination
          anchor={anchor}
          offset={0}
          label={t("menu.addToGroup")}
          searchLabel={t("menu.findGroup")}
          empty={t("menu.groupNotFound")}
          items={[
            {
              id: NEW_GROUP,
              label: t("desktop:deskPanel.newGroup"),
              icon: <Plus size={16} strokeWidth={1.75} trigger="none" />,
              divider: true,
            },
            ...pick.groups.map((g) => ({
              id: g.id,
              label: groupLabel(g),
              count: g.memberCount,
              icon: <LayoutDashboard size={16} strokeWidth={1.75} trigger="none" />,
            })),
          ]}
          value={null}
          onChoose={(groupId) => {
            close(true);
            if (groupId === NEW_GROUP) pick.create();
            else pick.choose(groupId);
          }}
          onClose={close}
        />
      )}
    </PointPicker>
  );
}

/** 名单是在哪个画面上打开的：安全模式、浏览范围与条件、选中的图。 */
type PickerOrigin = { safe: boolean; view: string; selected: ReadonlySet<string> };
const sameOrigin = (a: PickerOrigin, b: PickerOrigin) =>
  a.safe === b.safe &&
  a.view === b.view &&
  (a.selected === b.selected ||
    (a.selected.size === b.selected.size && [...a.selected].every((id) => b.selected.has(id))));

/**
 * 参考组名单与文件夹名单的开合，由放图片墙的页面持有：右键菜单一关就卸载，浮层不能放在它里面。
 * 换了画面（`view`）、选择或安全模式就收起，还在读文件夹的那一个也不再打开。
 */
export function useWallPickers(
  safe: boolean,
  view: string,
  selected: ReadonlySet<string>,
  onError: (error: unknown) => void,
) {
  const origin: PickerOrigin = { safe, view, selected };
  const [group, setGroup] = useState<{ pick: GroupPick; origin: PickerOrigin } | null>(null);
  const [folder, setFolder] = useState<{ pick: FolderPick; origin: PickerOrigin } | null>(null);
  if (group && !sameOrigin(group.origin, origin)) setGroup(null);
  if (folder && !sameOrigin(folder.origin, origin)) setFolder(null);
  return {
    onPickGroup: (pick: GroupPick) => setGroup({ pick, origin }),
    onPickFolder: (pick: FolderPick) => setFolder({ pick, origin }),
    view: (
      <>
        {group && <GroupPicker pick={group.pick} onClose={() => setGroup(null)} />}
        {folder && (
          <WallFolderPicker pick={folder.pick} safe={safe} onClose={() => setFolder(null)} onError={onError} />
        )}
      </>
    ),
  };
}

/**
 * “从此文件夹移出”：只看这个文件夹（scope folder）时范围里的图都直接在里面；含子文件夹（folderTree，
 * 默认）时范围里也有子文件夹里的图，菜单打开时问一次这张图是否直接在这个文件夹里，是才显示。
 */
function RemoveFromFolder({
  card,
  folderId,
  direct,
  actions,
}: {
  card: BrowserCard;
  folderId: string;
  direct: boolean;
  actions: WallMenuActions;
}) {
  const { t } = useTranslation(["wall", "common"]);
  const [member, setMember] = useState(direct);
  // biome-ignore lint/correctness/useExhaustiveDependencies: 每次打开菜单只问一次
  useEffect(() => {
    if (direct) return;
    let alive = true;
    actions.inFolder(card, folderId).then(
      (value) => alive && setMember(value),
      () => {},
    );
    return () => {
      alive = false;
    };
  }, []);
  if (!member) return null;
  return (
    <MenuItem
      icon={icon(FolderMinus)}
      onClick={() => actions.edit([card], [{ kind: "removeFromFolder", folderId }], true)}
    >
      {t("menu.removeFromFolder")}
    </MenuItem>
  );
}

function Organize({
  cards,
  actions,
  scope,
  single,
  point,
  onPickGroup,
  onPickFolder,
}: {
  cards: BrowserCard[];
  actions: WallMenuActions;
  scope: BrowseScope;
  single: boolean;
  point: { x: number; y: number };
  onPickGroup?: (pick: GroupPick) => void;
  onPickFolder?: (pick: FolderPick) => void;
}) {
  const { t } = useTranslation(["wall", "common"]);
  const viewed = scope.kind === "folder" || scope.kind === "folderTree" ? scope.id : null;
  const libraryId = cards[0]?.libraryId;
  // 一摞里的每一页都要在这个图库里有一份，不能只移走一部分。
  const oneLibrary = single && folderLibraryOf(pagesOf(cards)) === libraryId;
  return (
    <>
      {single && onPickFolder && libraryId && (
        <MenuItem
          icon={icon(FolderInput)}
          disabled={!oneLibrary}
          reason={oneLibrary ? undefined : t("menu.mixedLibraries")}
          onClick={() =>
            onPickFolder({ libraryId, from: viewed, point, choose: (put) => actions.putInFolder(cards, put) })
          }
        >
          {t(viewed === null ? "menu.addToFolder" : "menu.moveToFolder")}
        </MenuItem>
      )}
      {single && viewed !== null && (
        <RemoveFromFolder card={cards[0]} folderId={viewed} direct={scope.kind === "folder"} actions={actions} />
      )}
      <AddToGroup actions={actions} cards={cards} point={point} onPickGroup={onPickGroup} />
      <MenuSubmenu icon={icon(ShieldCheck)} label={t("menu.rating")} popupLabel={t("menu.rating")}>
        {RATINGS.map((rating) => (
          <MenuItem key={rating} onClick={() => actions.edit(cards, [{ kind: "setRating", rating }], false)}>
            {t(`common:rating.${rating}`)}
          </MenuItem>
        ))}
        <MenuSeparator />
        <MenuItem onClick={() => actions.edit(cards, [{ kind: "revertRating" }], false)}>
          {t("menu.revertRating")}
        </MenuItem>
      </MenuSubmenu>
    </>
  );
}

/**
 * 图片墙的右键菜单内容（#102 “右键菜单”表的瀑布流各行）：单张、多张、回收站范围与空白处。
 * 复制图片、在资源管理器中显示与从剪贴板导入是 #105 的新能力。
 * 整摞（#418）按格子算单张、多张；移到回收站写明一共几张，钉住的张数只算封面。
 */
export function WallMenu({
  target,
  scope,
  density,
  actions,
  inspectorOpen = false,
  onToggleInspector,
  stackSets,
  onPickGroup,
  onPickFolder,
}: {
  target: WallMenuTarget;
  scope: BrowseScope;
  density: number;
  actions: WallMenuActions;
  inspectorOpen?: boolean;
  onToggleInspector?: () => void;
  /** 「叠放图集」开关（#418）；不给出时没有这一项。 */
  stackSets?: { on: boolean; toggle: () => void };
  /** 参考组多时打开选择浮层（`useWallPickers`）；不给出时照旧全列在子菜单里。 */
  onPickGroup?: (pick: GroupPick) => void;
  /** 单张的“移到文件夹…”打开文件夹名单；不给出时没有这一项。 */
  onPickFolder?: (pick: FolderPick) => void;
}) {
  const { t } = useTranslation(["wall", "common", "viewer"]);
  // 详情面板一项不另起一组：跟在“查看管理”那组的末尾，免得一条线夹着它成孤岛。
  const inspector = onToggleInspector && (
    <MenuCheckboxItem icon={icon(PanelRight)} checked={inspectorOpen} onCheckedChange={onToggleInspector} kbd="I">
      {t("viewer:menu.inspector")}
    </MenuCheckboxItem>
  );
  if (target.kind === "blank") {
    // 回收站里不能发起新的导入（ADR-0016）。
    const inTrash = isTrashScope(scope);
    return (
      <>
        <MenuSubmenu icon={icon(Download)} label={t("menu.import")} popupLabel={t("menu.import")} disabled={inTrash}>
          <MenuItem icon={icon(FileImage)} kbd="Ctrl O" onClick={() => actions.importFrom("files")}>
            {t("menu.importFiles")}
          </MenuItem>
          <MenuItem icon={icon(FolderOpen)} onClick={() => actions.importFrom("folder")}>
            {t("menu.importFolder")}
          </MenuItem>
          <MenuItem icon={icon(Images)} onClick={() => actions.importFrom("eagle")}>
            {t("menu.importEagle")}
          </MenuItem>
        </MenuSubmenu>
        <ClipboardImport actions={actions} disabled={inTrash} />
        <MenuItem icon={icon(Checkbox)} kbd="Ctrl A" onClick={actions.selectAll}>
          {t("menu.selectAll")}
        </MenuItem>
        <MenuSubmenu icon={icon(Maximize)} label={t("density.label")} popupLabel={t("density.label")}>
          <Menu.RadioGroup
            value={DENSITY_PRESETS.some((p) => p.value === density) ? density : null}
            onValueChange={(value) => actions.setDensity(value as number)}
          >
            {DENSITY_PRESETS.map((p) => (
              <MenuRadioItem key={p.value} value={p.value}>
                {t(`density.${p.label}`)}
              </MenuRadioItem>
            ))}
          </Menu.RadioGroup>
        </MenuSubmenu>
        {stackSets && (
          <MenuCheckboxItem icon={icon(Layers)} checked={stackSets.on} onCheckedChange={stackSets.toggle}>
            {t("menu.stackSets")}
          </MenuCheckboxItem>
        )}
        {inspector && (
          <>
            <MenuSeparator />
            {inspector}
          </>
        )}
      </>
    );
  }
  const { cards, point } = target;
  const pin = pinSummary(cards, target.count);
  /** 移到回收站作用的张数：整摞算上它的全部页。 */
  const pages = target.count ?? pagesOf(cards).length;
  if (isTrashScope(scope)) {
    return (
      <>
        <MenuItem icon={icon(RotateCcw)} onClick={() => actions.edit(cards, [{ kind: "restore" }], true)}>
          {t("menu.restore")}
        </MenuItem>
        <MenuSeparator />
        <MenuItem icon={icon(Trash)} danger onClick={() => actions.purge(cards)}>
          {t("menu.purge")}
        </MenuItem>
      </>
    );
  }
  if (pin.count === 1) {
    const [card] = cards;
    const sources = card.sources ?? [];
    const pinWhole = t("common:image.pinWhole");
    return (
      <>
        <MenuItem icon={icon(Maximize)} kbd={card.set ? undefined : "Enter"} onClick={() => actions.open(card)}>
          {t("menu.open")}
        </MenuItem>
        <MenuItem icon={icon(Pin)} kbd="P" onClick={() => actions.pin(cards, point)}>
          {pin.covers ? t("menu.pinCovers", { action: pinWhole }) : pinWhole}
        </MenuItem>
        <MenuItem icon={icon(Crop)} onClick={() => actions.crop(card)}>
          {t("menu.cropPin")}
        </MenuItem>
        <MenuItem icon={icon(Copy)} kbd="Ctrl C" onClick={() => actions.copy(card)}>
          {t("common:image.copy")}
        </MenuItem>
        <MenuSeparator />
        <Organize
          cards={cards}
          actions={actions}
          scope={scope}
          single
          point={point}
          onPickGroup={onPickGroup}
          onPickFolder={onPickFolder}
        />
        {sources.length >= 2 && (
          <MenuItem icon={icon(Layers)} onClick={() => actions.inspectSources(card)}>
            {t("menu.inspectSources")}
          </MenuItem>
        )}
        <MenuSeparator />
        <MenuItem icon={icon(FolderSearch)} onClick={() => actions.reveal(card)}>
          {t("common:image.reveal")}
        </MenuItem>
        {inspector}
        <MenuSeparator />
        <MenuItem icon={icon(Trash)} kbd="Del" danger onClick={() => actions.edit(cards, [{ kind: "delete" }], true)}>
          {pages > 1 ? t("menu.trashCount", { count: pages }) : t("common:image.trash")}
        </MenuItem>
      </>
    );
  }
  return (
    <>
      <MenuItem icon={icon(Pin)} kbd="P" onClick={() => actions.pin(cards, point)}>
        {selectionPinLabel(t, pin)}
      </MenuItem>
      <MenuItem icon={icon(Copy)} disabled reason={t("menu.copyOneOnly")}>
        {t("menu.copyMany")}
      </MenuItem>
      <MenuSeparator />
      <Organize cards={cards} actions={actions} scope={scope} single={false} point={point} onPickGroup={onPickGroup} />
      {inspector}
      <MenuSeparator />
      <MenuItem icon={icon(Trash)} kbd="Del" danger onClick={() => actions.edit(cards, [{ kind: "delete" }], true)}>
        {t("menu.trashCount", { count: pages })}
      </MenuItem>
    </>
  );
}
