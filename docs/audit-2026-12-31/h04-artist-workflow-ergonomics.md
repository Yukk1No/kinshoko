# H04 · 画师高频工作流的 13 个断点

**先修 01。** 勾着 B、取消 A 的勾，接着按 Delete，发往回收站的目标是 A。相同手势接 Ctrl+C 或 P，也会带走刚排除的图。其次建议修 02 和 03，分别减少找图时重做查找和跳过图库的次数。

基线为 [Yukk1No/kinshoko@f088d0fc](https://github.com/Yukk1No/kinshoko/tree/f088d0fc5fd9ca96c9d828d56f672f4d61aceeca)，已同步本次审计期间的 `origin/main`。文件位置均从仓库根目录起算，行号含首尾。**这份 PR 只增加审计文档**。下文“替换”是可独立取用的修复建议，同文件按原行号从下往上改。每个折叠区都能直接展开查看代码。

| 任务 | 高危 · 命令指向错误对象 | 中危 · 丢状态、漏报失败或结果有误 | 低危 · 额外操作即可恢复 |
| --- | --- | --- | --- |
| 找图、返回 | [01](#h04-01) 取消勾选后仍作用于它 | [02](#h04-02) 两种查找的返回分叉，[03](#h04-03) 目录刷新跳站 | |
| 拖图、钉图 | | [04](#h04-04) 拖动取消仍换掉整批选择，[05](#h04-05) 按住 P 重复钉住 | |
| 截图 | | [06](#h04-06) 重框误用中途的区域，[08](#h04-08) 删除回执清空新勾选 | [07](#h04-07) 框外双击钉住旧选区 |
| 批量整理 | | [09](#h04-09) 补标签抹掉草稿，[10](#h04-10) 旧批次写入失败无提示 | [11](#h04-11) 文件夹读取失败只剩灰按钮 |
| pixiv 收图 | | [12](#h04-12) 已收页计作新增，[13](#h04-13) 离页后保留失效的重试按钮 | |

## 如何判断

- 先把手势追加到仓库已有的 Vitest 用例，以期望行为作断言。原版 **23 个失败、4 个对照通过**。再在 Vite 转换阶段替换下列片段，**27 个全部通过**。附录给出同一命令的前后两种跑法及完整断言。
- 证据来自真实 React 组件、查找与导航状态、模拟事件和 IPC 请求参数。异步故障由可控的 Promise 和仓库假后端产生。Rust 路径逐行核对。没有调用真实 pixiv、操作真实图库或在 Windows 上向绘画软件投放图片。不能从这些数字推算发生率、实际窗口数或某款绘画软件的兼容性。
- 误移到回收站仍可撤销。中、低危分级按一次操作造成的损失评估，重做筛选、漏报实际写入失败高于多点一次。

<a id="h04-01"></a>

## 01 · 高危 · 取消 A 的勾，Delete 却把 A 移到回收站

**复现**　在普通图片墙用空格选 A，Ctrl 点 B，再点 A 角上的勾。此时 A 的 `aria-selected=false`，B 为 `true`。不再点卡片，按 Delete。应用级用例截得 `workspace_edit_sources` 的 `targets[0]={libraryId:"L1",imageId:"a",…}`、`edits=[{kind:"delete"}]`。独立重放 Delete、P、Ctrl+C 三次，命令收到的都是刚去勾的卡片。画师得先发现删错，再撤销。

**定位**　[`src/ui/CardMarks.tsx:89-103`](https://github.com/Yukk1No/kinshoko/blob/f088d0fc5fd9ca96c9d828d56f672f4d61aceeca/src/ui/CardMarks.tsx#L89-L103) 的勾不占 Tab 位。[`src/wall/core/useWallInteractions.ts:428-432`](https://github.com/Yukk1No/kinshoko/blob/f088d0fc5fd9ca96c9d828d56f672f4d61aceeca/src/wall/core/useWallInteractions.ts#L428-L432) 取消时也把焦点交给 A，[`src/wall/core/useWallInteractions.ts:305-315`](https://github.com/Yukk1No/kinshoko/blob/f088d0fc5fd9ca96c9d828d56f672f4d61aceeca/src/wall/core/useWallInteractions.ts#L305-L315) 遇到焦点卡片未选就改选它。三条键路见 [`src/wall/wallInteractions.ts:47-62`](https://github.com/Yukk1No/kinshoko/blob/f088d0fc5fd9ca96c9d828d56f672f4d61aceeca/src/wall/wallInteractions.ts#L47-L62)、[`src/wall/wallInteractions.ts:73-80`](https://github.com/Yukk1No/kinshoko/blob/f088d0fc5fd9ca96c9d828d56f672f4d61aceeca/src/wall/wallInteractions.ts#L73-L80)，命令分发在 [`src/workspace/LibraryWorkspace.tsx:534-542`](https://github.com/Yukk1No/kinshoko/blob/f088d0fc5fd9ca96c9d828d56f672f4d61aceeca/src/workspace/LibraryWorkspace.tsx#L534-L542)，写入和撤销在 [`src/wall/useWallActions.tsx:214-234`](https://github.com/Yukk1No/kinshoko/blob/f088d0fc5fd9ca96c9d828d56f672f4d61aceeca/src/wall/useWallActions.tsx#L214-L234)、[`src/wall/useWallActions.tsx:252-266`](https://github.com/Yukk1No/kinshoko/blob/f088d0fc5fd9ca96c9d828d56f672f4d61aceeca/src/wall/useWallActions.tsx#L252-L266)。

**改法**　只改角勾交还焦点的方式。去勾后选一个仍挂载且仍选中的卡片，跳过将收起的页托盘。没有合适的卡片就聚焦墙本身（[`src/wall/core/MasonryWall.tsx:542-549`](https://github.com/Yukk1No/kinshoko/blob/f088d0fc5fd9ca96c9d828d56f672f4d61aceeca/src/wall/core/MasonryWall.tsx#L542-L549)）。保留主动把焦点移到未选卡片再按键时的单卡语义，见 [`src/wall/Wall.contextmenu.test.tsx:106-130`](https://github.com/Yukk1No/kinshoko/blob/f088d0fc5fd9ca96c9d828d56f672f4d61aceeca/src/wall/Wall.contextmenu.test.tsx#L106-L130)。截图列表的 Delete 已优先用勾选集合（[`src/desktop/CaptureHistoryPanel.tsx:302`](https://github.com/Yukk1No/kinshoko/blob/f088d0fc5fd9ca96c9d828d56f672f4d61aceeca/src/desktop/CaptureHistoryPanel.tsx#L302)）。

<details>
<summary>展开 01 的替换代码</summary>

替换 `src/wall/core/useWallInteractions.ts:429-432`

```ts
      const { selection, trayIds } = liveRef.current;
      const removing = selection?.selected.has(id);
      const keys = { ctrlKey: true, shiftKey: false, metaKey: false };
      const closing = selectOutsideTray(id, keys);
      if (!closing) selectById(id, keys);
      const wall = scrollerRef.current;
      if (!wall) return;
      const target = removing
        ? Array.from(wall.querySelectorAll<HTMLElement>("[data-wall-item]")).find((node) => {
            const other = node.dataset.wallItem;
            return other !== undefined && other !== id && !(closing && trayIds.has(other))
              && selection?.selected.has(other);
          })
        : findWallItem(wall, id);
      (target ?? wall).focus({ preventScroll: true });
```

</details>

<a id="h04-02"></a>

## 02 · 中危 · 同一次跳转，点“返回”能找回现场，侧键和 Alt+← 却丢了

| 复现，焦点均已离开输入框 | 点画面里的返回按钮 | 鼠标后退键或 Alt+←，各独立跑一次 |
| --- | --- | --- |
| 本地精确查找“手”或“脚”、排除“帽”，选图，从详情进入“参考 / 发型”。等“返回查找”出现，聚焦定位到的卡片 | 回到原范围，查找框和已解析条件与跳转前一致 | 范围正确，`workspace_browse` 的 `conditions.conditions` 却是 `[]`。要重新拼查找条件 |
| pixiv 按画师搜 `name`，200 位结果，`scrollTop=4000`，点当前挂载的第 8 个结果，等“返回搜索”出现 | 原结果容器在文档内重新可见，焦点回到同一按钮，滚动值仍为 4000 | 原容器 `isConnected=false`，焦点也丢了。旧节点读数仍是 4000，已经无法接着浏览 |

**定位**　[`src/shell/navigationHistory.ts:6-15`](https://github.com/Yukk1No/kinshoko/blob/f088d0fc5fd9ca96c9d828d56f672f4d61aceeca/src/shell/navigationHistory.ts#L6-L15) 的历史目的地只含范围或订阅位置和画师。[`src/shell/useNavigationHistory.ts:131-180`](https://github.com/Yukk1No/kinshoko/blob/f088d0fc5fd9ca96c9d828d56f672f4d61aceeca/src/shell/useNavigationHistory.ts#L131-L180) 在浮层、输入框、查看器检查后走普通回放。本地 [`src/workspace/useFolderJump.ts:169-185`](https://github.com/Yukk1No/kinshoko/blob/f088d0fc5fd9ca96c9d828d56f672f4d61aceeca/src/workspace/useFolderJump.ts#L169-L185)、[`src/workspace/useFolderJump.ts:194-213`](https://github.com/Yukk1No/kinshoko/blob/f088d0fc5fd9ca96c9d828d56f672f4d61aceeca/src/workspace/useFolderJump.ts#L194-L213)、[`src/workspace/useFolderJump.ts:224-237`](https://github.com/Yukk1No/kinshoko/blob/f088d0fc5fd9ca96c9d828d56f672f4d61aceeca/src/workspace/useFolderJump.ts#L224-L237) 保存条件树、颜色和卡片锚点，[`src/workspace/useSearchReturn.ts:49-56`](https://github.com/Yukk1No/kinshoko/blob/f088d0fc5fd9ca96c9d828d56f672f4d61aceeca/src/workspace/useSearchReturn.ts#L49-L56)、[`src/workspace/useSearchReturn.ts:75-95`](https://github.com/Yukk1No/kinshoko/blob/f088d0fc5fd9ca96c9d828d56f672f4d61aceeca/src/workspace/useSearchReturn.ts#L75-L95) 只在提示按钮里恢复，换范围便作废。操作复用 [`src/App.folder-directory.return.test.tsx:63-102`](https://github.com/Yukk1No/kinshoko/blob/f088d0fc5fd9ca96c9d828d56f672f4d61aceeca/src/App.folder-directory.return.test.tsx#L63-L102)，假后端返回的是固定条件树，断言比较跳转前后的树。pixiv 在 [`src/pixiv/PixivHome.tsx:225-233`](https://github.com/Yukk1No/kinshoko/blob/f088d0fc5fd9ca96c9d828d56f672f4d61aceeca/src/pixiv/PixivHome.tsx#L225-L233)、[`src/pixiv/PixivHome.tsx:266-273`](https://github.com/Yukk1No/kinshoko/blob/f088d0fc5fd9ca96c9d828d56f672f4d61aceeca/src/pixiv/PixivHome.tsx#L266-L273) 留住来源，[`src/pixiv/PixivHome.tsx:294-305`](https://github.com/Yukk1No/kinshoko/blob/f088d0fc5fd9ca96c9d828d56f672f4d61aceeca/src/pixiv/PixivHome.tsx#L294-L305) 的普通回放清掉它，按钮则走 [`src/pixiv/PixivHome.tsx:365-373`](https://github.com/Yukk1No/kinshoko/blob/f088d0fc5fd9ca96c9d828d56f672f4d61aceeca/src/pixiv/PixivHome.tsx#L365-L373)，结果容器依赖 [`src/pixiv/PixivHome.tsx:383-400`](https://github.com/Yukk1No/kinshoko/blob/f088d0fc5fd9ca96c9d828d56f672f4d61aceeca/src/pixiv/PixivHome.tsx#L383-L400) 的 `query`。

**改法**　两个入口共用一次性恢复。先由历史检查目的地可见并移动游标，只有同页后退、来源匹配、快照仍有效才交给原按钮的恢复函数。前进、切账号、安全模式变化、提示过期都沿用原规则。不要在全局历史中保存图库查询或额外挂鼠标监听。

<details>
<summary>展开 02 的替换代码</summary>

替换 `src/shell/useNavigationHistory.ts:45-45`

```ts
  readonly viewers = new Map<HTMLElement, () => void>();
  searchBack?: (target: Destination) => boolean;
```

替换 `src/shell/useNavigationHistory.ts:48-48`

```ts

export function useSearchBack(section: Section, restore: (target: Destination) => boolean) {
  const nav = useContext(NavigationContext);
  useLayoutEffect(() => {
    if (!nav || nav.section !== section) return;
    const { session } = nav;
    session.searchBack = restore;
    return () => {
      if (session.searchBack === restore) session.searchBack = undefined;
    };
  }, [nav, section, restore]);
}

```

替换 `src/shell/useNavigationHistory.ts:159-159`

```ts
    if (!target) return;
    if (step === -1 && target.section === section && session.searchBack?.(target)) return;
```

替换 `src/workspace/useSearchReturn.ts:3-3`

```ts
import { useToast } from "../ui/Toast";
import { useSearchBack } from "../shell/useNavigationHistory";
```

替换 `src/workspace/useSearchReturn.ts:49-49`

```ts
  type Claim = { id: string; key: string; snapshot: SearchSnapshot };
  const shown = useRef<Claim | null>(null);
  const consume = (claim: Claim) => {
    if (shown.current !== claim || latest.current.current !== claim.key) return false;
    shown.current = null;
    setOffered(null);
    latest.current.restore(claim.snapshot);
    return true;
  };
  useSearchBack("browse", (target) => {
    const claim = shown.current;
    if (!claim || target.section !== "browse") return false;
    if (JSON.stringify(target.scope) !== JSON.stringify(claim.snapshot.scope)) return false;
    if (!consume(claim)) return false;
    toast.close(claim.id);
    return true;
  });
```

替换 `src/workspace/useSearchReturn.ts:75-75`

```ts
    const claim = { id: "", key: viewKey(destination), snapshot };
```

替换 `src/workspace/useSearchReturn.ts:86-91`

```ts
        onClick: () => consume(claim),
```

替换 `src/pixiv/PixivHome.tsx:1-1`

```ts
import { useInitialSubscription, useSearchBack, useSubscriptionHistory } from "../shell/useNavigationHistory";
```

替换 `src/pixiv/PixivHome.tsx:382-382`

```ts
  useSearchBack("subscriptions", (target) => {
    if (!source || source.scope !== scope || target.section !== "subscriptions") return false;
    const priorArtist = source.place === "artists" ? source.artist?.userId : undefined;
    if (source.place !== target.place || priorArtist !== target.artist?.userId) return false;
    artistControls.onBackToSearch?.();
    return true;
  });

```

</details>

<a id="h04-03"></a>

## 03 · 中危 · 目录刷新那一刻按一次侧键，会越过在线图库

**复现**　依次进入全部图片、一个在线图库、回收站。保持目录镜像订阅，让 `workspace_directories` 重读暂不返回，按一次后退，随后原样返回含该图库的目录。观察“等待期间 → 回执后”，实测为 `all → all`，漏过了图库。反向从全部图片前进一次，实测为 `trash → trash`。用户以为多按了一次。

**定位**　[`src/state/library.ts:126-139`](https://github.com/Yukk1No/kinshoko/blob/f088d0fc5fd9ca96c9d828d56f672f4d61aceeca/src/state/library.ts#L126-L139) 因工作区变动重读目录。[`src/shell/useNavigationHistory.ts:26-38`](https://github.com/Yukk1No/kinshoko/blob/f088d0fc5fd9ca96c9d828d56f672f4d61aceeca/src/shell/useNavigationHistory.ts#L26-L38) 将整个目录的 `refreshing` 当成不可达，只有智能文件夹明细未到时才等。[`src/shell/navigationHistory.ts:31-41`](https://github.com/Yukk1No/kinshoko/blob/f088d0fc5fd9ca96c9d828d56f672f4d61aceeca/src/shell/navigationHistory.ts#L31-L41) 遇到 `false` 继续找下一站，遇到 `"pending"` 才停。

**改法**　只在重读时暂挂这一步，订阅当前安全模式的镜像，落定后按原方向复核。原来的来源校验（[`src/shell/useNavigationHistory.ts:131-144`](https://github.com/Yukk1No/kinshoko/blob/f088d0fc5fd9ca96c9d828d56f672f4d61aceeca/src/shell/useNavigationHistory.ts#L131-L144)）防止迟到的回执把人带走。真正缺失的图库仍跳过，保留 [`src/shell/useNavigationHistory.test.tsx:51-70`](https://github.com/Yukk1No/kinshoko/blob/f088d0fc5fd9ca96c9d828d56f672f4d61aceeca/src/shell/useNavigationHistory.test.tsx#L51-L70)。验收为后退 `trash → library`、前进 `all → library`。

<details>
<summary>展开 03 的替换代码</summary>

替换 `src/shell/useNavigationHistory.ts:20-20`

```ts
import { useBackendMirror, useBackendMirrors } from "../ipc/useBackendMirror";
```

替换 `src/shell/useNavigationHistory.ts:29-29`

```ts
  if (dirs.refreshing) return "directories";
  if (dirs.error) return false;
```

替换 `src/shell/useNavigationHistory.ts:128-128`

```ts
  const dirs = useBackendMirror(workspaceDirectoriesMirror, workspaceDirectoriesKey(safe), !!pending);
  const lists = useBackendMirrors(smartFolders.smartFoldersMirror, pending?.libraries ?? []);
```

替换 `src/shell/useNavigationHistory.ts:148-148`

```ts
      const result = visible(d.scope, safe, smartFolders);
      if (result === "directories") {
        setPending({ source, step, libraries: retry?.libraries ?? [] });
        return "pending";
      }
```

替换 `src/shell/useNavigationHistory.ts:165-167`

```ts
    if (!pending || dirs.refreshing || (!dirs.value && !dirs.error)) return;
    if (lists.every((list) => !list.refreshing && (list.value !== null || list.error !== null)))
      navigate(pending.step);
  }, [pending, lists, dirs]);
```

</details>

<a id="h04-04"></a>

## 04 · 中危 · 试着把另一张拖去画画，没放下，原先选的一批也散了

**复现**　普通图片墙已选 1、2。从未选的 4 开始拖，松手时没有接收方（`dragend.dropEffect="none"`）。拖包正确地只有 `["4"]`，墙上却也只剩 4。仅仅试了一次跨窗口拖动，就得重新挑图。

**定位**　[`src/wall/WallCard.tsx:79-82`](https://github.com/Yukk1No/kinshoko/blob/f088d0fc5fd9ca96c9d828d56f672f4d61aceeca/src/wall/WallCard.tsx#L79-L82)、[`src/wall/WallCard.tsx:231-234`](https://github.com/Yukk1No/kinshoko/blob/f088d0fc5fd9ca96c9d828d56f672f4d61aceeca/src/wall/WallCard.tsx#L231-L234) 让卡片承接拖动。[`src/wall/core/useWallInteractions.ts:410-427`](https://github.com/Yukk1No/kinshoko/blob/f088d0fc5fd9ca96c9d828d56f672f4d61aceeca/src/wall/core/useWallInteractions.ts#L410-L427) 在 `dragstart` 就走无修饰键的 `clickSelection`，既覆盖选择又改 Shift 锚点（[`src/ui/selectionModel.ts:41-47`](https://github.com/Yukk1No/kinshoko/blob/f088d0fc5fd9ca96c9d828d56f672f4d61aceeca/src/ui/selectionModel.ts#L41-L47)）。拖已有选区则保留整批，见 [`src/wall/Wall.scroll.test.tsx:193-208`](https://github.com/Yukk1No/kinshoko/blob/f088d0fc5fd9ca96c9d828d56f672f4d61aceeca/src/wall/Wall.scroll.test.tsx#L193-L208)。

**核对拖出的内容**　对照用例截得普通单图仅两项 `setData`，分别为 `application/x-kinshoko-images` 的 `["1"]` 和 `application/x-kinshoko-image-sources` 的 `{"L1":["1"]}`。[`src/wall/Wall.tsx:494-504`](https://github.com/Yukk1No/kinshoko/blob/f088d0fc5fd9ca96c9d828d56f672f4d61aceeca/src/wall/Wall.tsx#L494-L504)、[`src/wall/wallInteractions.ts:13-29`](https://github.com/Yukk1No/kinshoko/blob/f088d0fc5fd9ca96c9d828d56f672f4d61aceeca/src/wall/wallInteractions.ts#L13-L29) 和 [`src/workspace/frozenConsumers.ts:10-17`](https://github.com/Yukk1No/kinshoko/blob/f088d0fc5fd9ca96c9d828d56f672f4d61aceeca/src/workspace/frozenConsumers.ts#L10-L17) 分别构造内部 ID 或冻结选择修订号，[`src/library/SidebarPane.tsx:298-314`](https://github.com/Yukk1No/kinshoko/blob/f088d0fc5fd9ca96c9d828d56f672f4d61aceeca/src/library/SidebarPane.tsx#L298-L314) 消费这些信息。此处没有交付文件或原图像素。单图送去绘画软件已有 Ctrl+C 路径，[`src/wall/useWallActions.tsx:177-184`](https://github.com/Yukk1No/kinshoko/blob/f088d0fc5fd9ca96c9d828d56f672f4d61aceeca/src/wall/useWallActions.tsx#L177-L184) 经 [`src-tauri/src/desktop/image_actions.rs:17-38`](https://github.com/Yukk1No/kinshoko/blob/f088d0fc5fd9ca96c9d828d56f672f4d61aceeca/src-tauri/src/desktop/image_actions.rs#L17-L38) 核验后向剪贴板交付 PNG 和 DIBV5。

**改法**　把“这次拖哪几张”限定在拖包里。拖已有选择仍带整批，拖未选卡只带它。这个最小方案也会让成功拖入侧栏后保留原勾选，这是明确的取舍。沿用现有安全检查和内部拖放格式，不把缩略图或本地路径塞进拖包。

<details>
<summary>展开 04 的替换代码</summary>

替换 `src/wall/core/useWallInteractions.ts:411-411`

```ts
      const { selection: sel, items: curItems } = liveRef.current;
```

替换 `src/wall/core/useWallInteractions.ts:417-426`

```ts
      const ids = sel.selected.has(id) ? sel.selected : new Set([id]);
      sel.onDragItems(curItems.filter((item) => ids.has(item.id)), e);
```

</details>

<a id="h04-05"></a>

## 05 · 中危 · 按住 P 片刻，同一批图连续钉了三遍

**复现**　图片墙选 A、B，焦点在 B。同一次按住 P，送一次 `repeat=false` 和两次 `repeat=true`。`pin_reference` 的图片序列为 `[a,b,a,b,a,b]`。两张参考图发出六次钉图请求，重复的钉图还需要逐个清理。

**定位**　比对 [`src/keymap/registry.ts:123-128`](https://github.com/Yukk1No/kinshoko/blob/f088d0fc5fd9ca96c9d828d56f672f4d61aceeca/src/keymap/registry.ts#L123-L128) 与 [`src/keymap/registry.ts:219-225`](https://github.com/Yukk1No/kinshoko/blob/f088d0fc5fd9ca96c9d828d56f672f4d61aceeca/src/keymap/registry.ts#L219-L225)，查看器已有 `ignoreRepeat`，墙上漏了。[`src/keymap/KeymapRegistry.ts:194-196`](https://github.com/Yukk1No/kinshoko/blob/f088d0fc5fd9ca96c9d828d56f672f4d61aceeca/src/keymap/KeymapRegistry.ts#L194-L196) 才是过滤按键连发的位置。[`src/wall/useWallActions.tsx:112-125`](https://github.com/Yukk1No/kinshoko/blob/f088d0fc5fd9ca96c9d828d56f672f4d61aceeca/src/wall/useWallActions.tsx#L112-L125)、[`src/wall/useWallActions.tsx:198-212`](https://github.com/Yukk1No/kinshoko/blob/f088d0fc5fd9ca96c9d828d56f672f4d61aceeca/src/wall/useWallActions.tsx#L198-L212) 每次重新套用张数上限。[`src-tauri/src/desktop/pins/commands.rs:267-283`](https://github.com/Yukk1No/kinshoko/blob/f088d0fc5fd9ca96c9d828d56f672f4d61aceeca/src-tauri/src/desktop/pins/commands.rs#L267-L283) 到 [`src-tauri/src/desktop/pins/opening.rs:69-81`](https://github.com/Yukk1No/kinshoko/blob/f088d0fc5fd9ca96c9d828d56f672f4d61aceeca/src-tauri/src/desktop/pins/opening.rs#L69-L81)、[`src-tauri/src/desktop/pins/opening.rs:108-114`](https://github.com/Yukk1No/kinshoko/blob/f088d0fc5fd9ca96c9d828d56f672f4d61aceeca/src-tauri/src/desktop/pins/opening.rs#L108-L114)、[`src-tauri/src/desktop/pins/opening.rs:148-150`](https://github.com/Yukk1No/kinshoko/blob/f088d0fc5fd9ca96c9d828d56f672f4d61aceeca/src-tauri/src/desktop/pins/opening.rs#L148-L150) 是为每次创建新 ID 再添加的路径。

**改法**　让注册表忽略连发。验收为一次按住只发 `[a,b]`，松手后再按仍能再钉。

<details>
<summary>展开 05 的替换代码</summary>

替换 `src/keymap/registry.ts:127-127`

```ts
    bindings: [key("p")],
    ignoreRepeat: true,
```

</details>

<a id="h04-06"></a>

## 06 · 中危 · 重框时收回鼠标，Enter 却提交半路画过的区域

**复现**　缩放 125%，用 CSS 像素从 `(100,80)` 框到 `(200,160)`。有效选区以物理像素记作 `(x,y,宽,高)=(125,100,125,100)`。下面三条分别从头跑。

| 手势 | 实际结果 |
| --- | --- |
| 在框外 `(400,400)` 按下，移到 `(480,440)`，最后直接在起点松开，按 Enter | `finish_capture.region` 是中途的 `(500,500,100,50)` |
| 已有选区，框外从 `(400,400)` 轻抖到 `(401,401)` 松手 | 原选区丢失，工具栏消失 |
| 从空白起步，只框 `(100,80) → (101,81)` 再右击 | 第一次右击只清掉无效框，`cancel_capture` 调用 0 次 |

**定位**　[`src/desktop/CaptureOverlay.tsx:25`](https://github.com/Yukk1No/kinshoko/blob/f088d0fc5fd9ca96c9d828d56f672f4d61aceeca/src/desktop/CaptureOverlay.tsx#L25)、[`src/desktop/CaptureOverlay.tsx:105`](https://github.com/Yukk1No/kinshoko/blob/f088d0fc5fd9ca96c9d828d56f672f4d61aceeca/src/desktop/CaptureOverlay.tsx#L105) 要求两边至少 4 个物理像素，[`src/desktop/CaptureOverlay.tsx:126-132`](https://github.com/Yukk1No/kinshoko/blob/f088d0fc5fd9ca96c9d828d56f672f4d61aceeca/src/desktop/CaptureOverlay.tsx#L126-L132) 和 [`src/desktop/CaptureOverlay.tsx:232-245`](https://github.com/Yukk1No/kinshoko/blob/f088d0fc5fd9ca96c9d828d56f672f4d61aceeca/src/desktop/CaptureOverlay.tsx#L232-L245) 用此判断能否提交或显示工具栏。[`src/desktop/CaptureOverlay.tsx:158-168`](https://github.com/Yukk1No/kinshoko/blob/f088d0fc5fd9ca96c9d828d56f672f4d61aceeca/src/desktop/CaptureOverlay.tsx#L158-L168)、[`src/desktop/CaptureOverlay.tsx:171-199`](https://github.com/Yukk1No/kinshoko/blob/f088d0fc5fd9ca96c9d828d56f672f4d61aceeca/src/desktop/CaptureOverlay.tsx#L171-L199) 却把每帧的 `previous` 送给 [`src/desktop/pixels.ts:30-36`](https://github.com/Yukk1No/kinshoko/blob/f088d0fc5fd9ca96c9d828d56f672f4d61aceeca/src/desktop/pixels.ts#L30-L36)，回到起点就沿用上一帧。右击只看 `rect` 是否为空。

**改法**　每次从按下时的 `before` 计算。松手时尺寸不够，回到先前有效框或空选区。拖动中仍能显示预览，继续使用原来的物理像素阈值。

<details>
<summary>展开 06 的替换代码</summary>

替换 `src/desktop/CaptureOverlay.tsx:158-158`

```ts
  const follow = (to: Point, final = false) => {
```

替换 `src/desktop/CaptureOverlay.tsx:165-166`

```ts
          ? dragSelection(before, from, to, screen)
          : editSelection(before, part, to.x - from.x, to.y - from.y, screen);
      if (final && (!next || next.width < MIN_SIZE || next.height < MIN_SIZE)) return before;
```

替换 `src/desktop/CaptureOverlay.tsx:196-196`

```ts
    follow(at(e), true);
```

</details>

<a id="h04-07"></a>

## 07 · 低危 · 双击框外的暗区也会钉住旧图

**复现**　沿用 06 的有效框，在远处 `(400,400)` 两次原地按下松开，再派发同一坐标的双击。实测 `finish_capture` 收到 `action="pin"` 和旧框 `(125,100,125,100)`。画师没有点到图也会结束截图。

**定位**　[`src/desktop/CaptureOverlay.tsx:218-220`](https://github.com/Yukk1No/kinshoko/blob/f088d0fc5fd9ca96c9d828d56f672f4d61aceeca/src/desktop/CaptureOverlay.tsx#L218-L220) 只排除工具栏。原地按下松开由 [`src/desktop/pixels.ts:33-36`](https://github.com/Yukk1No/kinshoko/blob/f088d0fc5fd9ca96c9d828d56f672f4d61aceeca/src/desktop/pixels.ts#L33-L36) 保留旧框。已覆盖的正例是 [`src/desktop/CaptureOverlay.test.tsx:277-286`](https://github.com/Yukk1No/kinshoko/blob/f088d0fc5fd9ca96c9d828d56f672f4d61aceeca/src/desktop/CaptureOverlay.test.tsx#L277-L286) 的框内双击。

**改法**　建议把双击确认范围收窄到选区本身。用 [`src/desktop/pixels.ts:3-6`](https://github.com/Yukk1No/kinshoko/blob/f088d0fc5fd9ca96c9d828d56f672f4d61aceeca/src/desktop/pixels.ts#L3-L6) 的换算统一坐标，保留框内双击和 Enter。这是针对误触的交互取舍，独立于 06。

<details>
<summary>展开 07 的替换代码</summary>

替换 `src/desktop/CaptureOverlay.tsx:219-219`

```ts
        if (!rect || (e.target as Element).closest(".capture-tools")) return;
        const x = toDevicePx(e.clientX, dpr);
        const y = toDevicePx(e.clientY, dpr);
        if (x >= rect.x && x < rect.x + rect.width && y >= rect.y && y < rect.y + rect.height) finish("pin");
```

</details>

<a id="h04-08"></a>

## 08 · 中危 · 删完上一张截图，新勾上的下一张也被取消了

**复现**　截图列表有 s1、s2、s3。勾 s1 按 Delete，延迟删除响应，确认命令只含 s1。此时勾 s3，`data-selected="true"`。放行只删 s1 的回执并刷新成 s2、s3，s3 仍在，选中标记却变成 `undefined`。损失的是新勾选，未误删 s3。

**定位**　[`src/desktop/CaptureHistoryPanel.tsx:222-225`](https://github.com/Yukk1No/kinshoko/blob/f088d0fc5fd9ca96c9d828d56f672f4d61aceeca/src/desktop/CaptureHistoryPanel.tsx#L222-L225)、[`src/desktop/CaptureHistoryPanel.tsx:302`](https://github.com/Yukk1No/kinshoko/blob/f088d0fc5fd9ca96c9d828d56f672f4d61aceeca/src/desktop/CaptureHistoryPanel.tsx#L302)、[`src/desktop/CaptureHistoryPanel.tsx:413-418`](https://github.com/Yukk1No/kinshoko/blob/f088d0fc5fd9ca96c9d828d56f672f4d61aceeca/src/desktop/CaptureHistoryPanel.tsx#L413-L418) 的勾选、Delete 和悬浮栏共用这份状态。[`src-tauri/src/desktop/history_commands.rs:25-37`](https://github.com/Yukk1No/kinshoko/blob/f088d0fc5fd9ca96c9d828d56f672f4d61aceeca/src-tauri/src/desktop/history_commands.rs#L25-L37) 已返回 `DeleteReceipt`，[`src/desktop/useCaptureActions.ts:108-122`](https://github.com/Yukk1No/kinshoko/blob/f088d0fc5fd9ca96c9d828d56f672f4d61aceeca/src/desktop/useCaptureActions.ts#L108-L122) 将其压成布尔值。[`src/desktop/CaptureHistoryPanel.tsx:188-193`](https://github.com/Yukk1No/kinshoko/blob/f088d0fc5fd9ca96c9d828d56f672f4d61aceeca/src/desktop/CaptureHistoryPanel.tsx#L188-L193) 用发起时的选区判断，成功后对最新选区执行全清。同面板的收藏已按批次做差集（[`src/desktop/CaptureHistoryPanel.tsx:127-145`](https://github.com/Yukk1No/kinshoko/blob/f088d0fc5fd9ca96c9d828d56f672f4d61aceeca/src/desktop/CaptureHistoryPanel.tsx#L127-L145)）。

**改法**　把实际回执交还面板，用函数式更新只扣掉 `removedIds`。被删的锚点才清除，仍沿用原撤销提示和失败报告。

<details>
<summary>展开 08 的替换代码</summary>

替换 `src/desktop/useCaptureActions.ts:108-109`

```ts
  const remove = async (ids: readonly string[]): Promise<DeleteReceipt | null> => {
```

替换 `src/desktop/useCaptureActions.ts:117-120`

```ts
      return receipt;
    } catch (error) {
      failed(error);
      return null;
```

替换 `src/desktop/CaptureHistoryPanel.tsx:189-193`

```ts
    void actions.remove(list).then((receipt) => {
      if (!receipt?.removedIds.length) return;
      const gone = new Set(receipt.removedIds);
      for (const id of gone) removedIds.current.add(id);
      setSelection((s) => {
        const next = new Set(s.selected);
        for (const id of gone) next.delete(id);
        const model = s.model.anchor && gone.has(s.model.anchor) ? emptySelectionModel : s.model;
        return { model, selected: next };
      });
    });
```

</details>

<a id="h04-09"></a>

## 09 · 中危 · 给每张补上“逆光”，正在写的“作品：月光”一起消失

**复现**　选两张，只有一张带“逆光”。在“标签名”输入“作品：月光”，不提交，转去点“把‘逆光’加到每张”。截得一次 `edit_tags`，目标 `[a,b]`、操作 `add`、标签 ID 为 T2（逆光）。输入框从“作品：月光”变成空串，尚未提交的内容也没有写进图库。

**定位**　[`src/library/SharedTags.tsx:45-74`](https://github.com/Yukk1No/kinshoko/blob/f088d0fc5fd9ca96c9d828d56f672f4d61aceeca/src/library/SharedTags.tsx#L45-L74) 的按钮由 [`src/library/TagPanel.tsx:547`](https://github.com/Yukk1No/kinshoko/blob/f088d0fc5fd9ca96c9d828d56f672f4d61aceeca/src/library/TagPanel.tsx#L547) 传入 `decide`。它和输入框选候选（[`src/library/TagPanel.tsx:528-544`](https://github.com/Yukk1No/kinshoko/blob/f088d0fc5fd9ca96c9d828d56f672f4d61aceeca/src/library/TagPanel.tsx#L528-L544)）走同一段 [`src/library/TagPanel.tsx:143-172`](https://github.com/Yukk1No/kinshoko/blob/f088d0fc5fd9ca96c9d828d56f672f4d61aceeca/src/library/TagPanel.tsx#L143-L172)，无条件清文字、复位类别。共有标签的“改回自动”和“排除”也调用它（[`src/library/TagPanel.tsx:352-379`](https://github.com/Yukk1No/kinshoko/blob/f088d0fc5fd9ca96c9d828d56f672f4d61aceeca/src/library/TagPanel.tsx#L352-L379)）。

**改法**　已有标签的按钮只提交它自己的 ID，复用选区有效性检查与 `edit`。保留候选和新建标签提交后清空输入的逻辑。

<details>
<summary>展开 09 的替换代码</summary>

替换 `src/library/TagPanel.tsx:166-166`

```ts
  const applyExisting = (kind: TagEdit["kind"], tags: TagRef[]) => {
    if (canActOnSelection()) void edit(tags.map((tag) => ({ kind, tag })));
  };
  const decide = (kind: TagEdit["kind"], tag: TagRef | TagRef[] | null = typed()) => {
```

替换 `src/library/TagPanel.tsx:368-368`

```ts
              onClick={() => applyExisting("clear", refs)}
```

替换 `src/library/TagPanel.tsx:378-378`

```ts
              onClick={() => applyExisting("reject", refs)}
```

替换 `src/library/TagPanel.tsx:547-547`

```ts
        {tallies && <PartialTags tallies={tallies} total={count} onAdd={(tag) => applyExisting("add", [byId(tag)])} />}
```

</details>

<a id="h04-10"></a>

## 10 · 中危 · 上一批移到回收站失败，换选后听不到任何报错

**复现**　同一图库普通多选 A、B，在悬浮栏点“移到回收站”。让 `edit` 保持未决，换选 C、D，再让写入以 `libraryMoveBusy` 失败。调用参数仍是 A、B，`onError` 实际 0 次，`onClear` 也是 0 次。画师已处理下一批，却不知道上一批没有完成。

**定位**　[`src/workspace/wallFloatBar.ts:55-86`](https://github.com/Yukk1No/kinshoko/blob/f088d0fc5fd9ca96c9d828d56f672f4d61aceeca/src/workspace/wallFloatBar.ts#L55-L86) 将冻结选择、同库、跨库分流。这里命中 [`src/library/SelectionBar.tsx:138-168`](https://github.com/Yukk1No/kinshoko/blob/f088d0fc5fd9ca96c9d828d56f672f4d61aceeca/src/library/SelectionBar.tsx#L138-L168) 的同库写入。失败虽调用 `settle` 回滚，却用 [`src/library/SelectionBar.tsx:95-99`](https://github.com/Yukk1No/kinshoko/blob/f088d0fc5fd9ca96c9d828d56f672f4d61aceeca/src/library/SelectionBar.tsx#L95-L99) 的 `stillSelected()` 屏蔽报错。对照 [`src/wall/useWallActions.tsx:230-238`](https://github.com/Yukk1No/kinshoko/blob/f088d0fc5fd9ca96c9d828d56f672f4d61aceeca/src/wall/useWallActions.tsx#L230-L238) 的卡片命令，写入失败会回滚并报告。

**改法**　仅移除已发出写请求的报错条件，让 [`src/workspace/useWorkspaceError.ts:11-22`](https://github.com/Yukk1No/kinshoko/blob/f088d0fc5fd9ca96c9d828d56f672f4d61aceeca/src/workspace/useWorkspaceError.ts#L11-L22) 统一处理。保留成功时清选的条件，保留 [`src/library/SelectionBar.tsx:175-184`](https://github.com/Yukk1No/kinshoko/blob/f088d0fc5fd9ca96c9d828d56f672f4d61aceeca/src/library/SelectionBar.tsx#L175-L184) 的过期预读保护。验收为报告一次，C、D 不被清空。

<details>
<summary>展开 10 的替换代码</summary>

替换 `src/library/SelectionBar.tsx:166-166`

```ts
        onError(e);
```

</details>

<a id="h04-11"></a>

## 11 · 低危 · 文件夹首次没读出来，悬浮栏只留一个不能点的“加入文件夹”

**复现**　同库多选，非回收站，没有可复用的文件夹快照，详情收起。让首次 `workspace_sidebar` 拒绝。悬停悬浮栏的文件夹项，实测 `[disabled,aria-label]=[true,"加入文件夹"]`。这一项既无失败说明也不能重试，很难区分没建文件夹与稍后能恢复的读取失败。

**定位**　[`src/library/SelectionBar.tsx:104-117`](https://github.com/Yukk1No/kinshoko/blob/f088d0fc5fd9ca96c9d828d56f672f4d61aceeca/src/library/SelectionBar.tsx#L104-L117)、[`src/library/SelectionBar.tsx:188-210`](https://github.com/Yukk1No/kinshoko/blob/f088d0fc5fd9ca96c9d828d56f672f4d61aceeca/src/library/SelectionBar.tsx#L188-L210) 只看 `folders`，只给跨库和空数组写原因。[`src/ui/Dock.tsx:135`](https://github.com/Yukk1No/kinshoko/blob/f088d0fc5fd9ca96c9d828d56f672f4d61aceeca/src/ui/Dock.tsx#L135)、[`src/ui/Dock.tsx:199-204`](https://github.com/Yukk1No/kinshoko/blob/f088d0fc5fd9ca96c9d828d56f672f4d61aceeca/src/ui/Dock.tsx#L199-L204)、[`src/ui/Dock.tsx:304`](https://github.com/Yukk1No/kinshoko/blob/f088d0fc5fd9ca96c9d828d56f672f4d61aceeca/src/ui/Dock.tsx#L304) 决定禁用和提示。右键打开的 [`src/wall/WallFolderPicker.tsx:27-33`](https://github.com/Yukk1No/kinshoko/blob/f088d0fc5fd9ca96c9d828d56f672f4d61aceeca/src/wall/WallFolderPicker.tsx#L27-L33) 会报告失败。[`src/library/SharedDetails.tsx:102-108`](https://github.com/Yukk1No/kinshoko/blob/f088d0fc5fd9ca96c9d828d56f672f4d61aceeca/src/library/SharedDetails.tsx#L102-L108) 要有已归属的文件夹才订阅，不能指望此处总能补报。

**改法**　无旧数据且读失败时，在原按钮上复用“重试”和已有错误文案。只让当前键失效，正在读取时禁用，读成功后恢复原动作。测试中第二次读取成功，`workspace_sidebar` 共 2 次，放入文件夹 0 次。

<details>
<summary>展开 11 的替换代码</summary>

替换 `src/library/SelectionBar.tsx:9-9`

```ts
import { editImages, errorText, workspaceImage } from "../ipc";
```

替换 `src/library/SelectionBar.tsx:85-85`

```ts
  const { t } = useTranslation(["inspector", "wall"]);
```

替换 `src/library/SelectionBar.tsx:188-188`

```ts
  const hasFolders = !!folders?.length;
  const retryFolders = folderLibrary !== null && !folders && sidebar.error !== null && !sidebar.refreshing;
```

替换 `src/library/SelectionBar.tsx:199-209`

```ts
      label: retryFolders ? t("wall:retry") : t(viewed === null ? "selection.addToFolder" : "selection.moveToFolder"),
      icon: <FolderInput {...icon} />,
      disabled: !hasFolders && !retryFolders,
      note: retryFolders
        ? t("folders.readFailed", { error: errorText(sidebar.error) })
        : folderLibrary === null
          ? t("selection.mixedLibraries")
          : folders && !hasFolders ? t("selection.noFolders") : undefined,
      popup: retryFolders ? undefined : "dialog",
      expanded: retryFolders ? undefined : !!currentPicker,
```

替换 `src/library/SelectionBar.tsx:225-225`

```ts
    if (id === "put") {
      if (retryFolders) return workspaceSidebarMirror.invalidate(sidebarKey);
```

</details>

<a id="h04-12"></a>

## 12 · 中危 · 只挑已收过的一页，也被算成这次新收的一件

**复现**　作品 5 共三页，图库已有第 1、3 页。先选未收的作品 1，展开作品 5，按 Ctrl 只补选第 3 页，在“已选 2 件”悬浮栏点“收进图库”。第二个请求确实是 `{kind:"pages",pages:[2],again:false}`。作品 1 新收一页，作品 5 返回 `{collected:0,already:1,failed:0,skipped:false}`。提示却说“已收进图库 2 件”。没有重复下载的证据，错在汇总数。

**定位**　[`src/pixiv/PixivTray.test.tsx:44-53`](https://github.com/Yukk1No/kinshoko/blob/f088d0fc5fd9ca96c9d828d56f672f4d61aceeca/src/pixiv/PixivTray.test.tsx#L44-L53)、[`src/pixiv/PixivTray.test.tsx:380-413`](https://github.com/Yukk1No/kinshoko/blob/f088d0fc5fd9ca96c9d828d56f672f4d61aceeca/src/pixiv/PixivTray.test.tsx#L380-L413) 提供页选择和多入口夹具。[`src/pixiv/workState.ts:136-143`](https://github.com/Yukk1No/kinshoko/blob/f088d0fc5fd9ca96c9d828d56f672f4d61aceeca/src/pixiv/workState.ts#L136-L143) 预判整件是否收齐，[`crates/kinshoko-core/src/subscription/by_hand.rs:128-143`](https://github.com/Yukk1No/kinshoko/blob/f088d0fc5fd9ca96c9d828d56f672f4d61aceeca/crates/kinshoko-core/src/subscription/by_hand.rs#L128-L143) 按指定页累加 `already` 并跳过。[`src/pixiv/useCollect.ts:224-231`](https://github.com/Yukk1No/kinshoko/blob/f088d0fc5fd9ca96c9d828d56f672f4d61aceeca/src/pixiv/useCollect.ts#L224-L231) 忽略这个字段，[`src/pixiv/useCollect.ts:293-308`](https://github.com/Yukk1No/kinshoko/blob/f088d0fc5fd9ca96c9d828d56f672f4d61aceeca/src/pixiv/useCollect.ts#L293-L308) 就给 `done` 加一。整件已收的对照见 [`src/pixiv/PixivCollect.batch.test.tsx:83-90`](https://github.com/Yukk1No/kinshoko/blob/f088d0fc5fd9ca96c9d828d56f672f4d61aceeca/src/pixiv/PixivCollect.batch.test.tsx#L83-L90)。

**改法**　先处理动图和失败。确实全部已收、没新增、也没有收藏结果要记时，走既有的 `null → skipped` 分支。仍在 `finally` 刷新账本，不吞掉同件作品的收藏成功或失败。验收为“已收进图库 1 件，跳过 1 件”。

<details>
<summary>展开 12 的替换代码</summary>

替换 `src/pixiv/useCollect.ts:230-230`

```ts
          } else if (!report.collected && report.already > 0 && !result.bookmark) {
            return null;
          } else result.collect = { kind: "done" };
```

</details>

<a id="h04-13"></a>

## 13 · 中危 · 离开订阅后，“重试收图”只能让错误提示消失

**复现**　单件“收藏 + 收图”，确认目标，等收藏成功、收图请求已发出。分别在网络失败回执到来前、错误提示已显示后切回图库。两种顺序都还看得到“重试收图”。同一场景留在订阅页，点击能再次打开确认。离页后，原组件已卸载，动作直接返回，提示随即被关闭。

**定位**　[`src/subscriptions/SubscriptionSection.tsx:133-137`](https://github.com/Yukk1No/kinshoko/blob/f088d0fc5fd9ca96c9d828d56f672f4d61aceeca/src/subscriptions/SubscriptionSection.tsx#L133-L137) 在退场结束后卸载页面，[`src/pixiv/PixivHome.tsx:91-94`](https://github.com/Yukk1No/kinshoko/blob/f088d0fc5fd9ca96c9d828d56f672f4d61aceeca/src/pixiv/PixivHome.tsx#L91-L94) 的 `useCollect` 随之卸载。[`src/pixiv/useCollect.ts:156-167`](https://github.com/Yukk1No/kinshoko/blob/f088d0fc5fd9ca96c9d828d56f672f4d61aceeca/src/pixiv/useCollect.ts#L156-L167)、[`src/pixiv/useCollect.ts:247-274`](https://github.com/Yukk1No/kinshoko/blob/f088d0fc5fd9ca96c9d828d56f672f4d61aceeca/src/pixiv/useCollect.ts#L247-L274) 的全局提示仍存活，`onClick` 遇到 `!mounted.current || !current()` 直接返回。[`src/ui/Toast.tsx:155-160`](https://github.com/Yukk1No/kinshoko/blob/f088d0fc5fd9ca96c9d828d56f672f4d61aceeca/src/ui/Toast.tsx#L155-L160)、[`src/ui/Toast.tsx:192-194`](https://github.com/Yukk1No/kinshoko/blob/f088d0fc5fd9ca96c9d828d56f672f4d61aceeca/src/ui/Toast.tsx#L192-L194) 仍执行关闭。批量操作有自己的跨页写入会话（[`src/subscriptions/bookmarkMemory.ts:38-61`](https://github.com/Yukk1No/kinshoko/blob/f088d0fc5fd9ca96c9d828d56f672f4d61aceeca/src/subscriptions/bookmarkMemory.ts#L38-L61)），本条只涉及单件。

**改法**　单件失败迟到时只报告已完成的部分和失败原因。已经展示的单件提示，在离开或会话失效时用 `ToastApi.update` 原位去掉按钮，保留错误（[`src/ui/Toast.tsx:52-59`](https://github.com/Yukk1No/kinshoko/blob/f088d0fc5fd9ca96c9d828d56f672f4d61aceeca/src/ui/Toast.tsx#L52-L59)、[`src/ui/Toast.tsx:122-125`](https://github.com/Yukk1No/kinshoko/blob/f088d0fc5fd9ca96c9d828d56f672f4d61aceeca/src/ui/Toast.tsx#L122-L125)）。仍在页内则照常确认重试，保持原页范围和账号检查。

<details>
<summary>展开 13 的替换代码</summary>

替换 `src/pixiv/useCollect.ts:123-123`

```ts
    () => ({ session, shared, onInvalidate: shared?.onInvalidate ?? new Set<() => void>(),
      singleRetries: new Set<() => void>() }),
```

替换 `src/pixiv/useCollect.ts:162-162`

```ts
  const { singleRetries } = scope;
  useLayoutEffect(() => () => {
    for (const disable of singleRetries) disable();
    singleRetries.clear();
  }, [singleRetries]);
  useLayoutEffect(() => {
```

替换 `src/pixiv/useCollect.ts:260-262`

```ts
        const api = toastRef.current;
        if (!api) return;
        const title = t(bookmarkError ? "browse.localSucceeded" : "browse.bookmarkSucceeded");
        const summary = { title, description: reasons, tone: "error" as const };
        if (!mounted.current || !current()) {
          api.show(summary);
          return;
        }
        const disable = () => api.update(id, summary);
        const id = api.show({
          ...summary,
          onClose: () => singleRetries.delete(disable),
          action: {
```

替换 `src/pixiv/useCollect.ts:271-271`

```ts
        });
        singleRetries.add(disable);
```

替换 `src/pixiv/useCollect.ts:274-274`

```ts
    [execute, session, t, current, scope, singleRetries],
```

</details>

## 复核附录

在上述基线、已按锁文件安装依赖的仓库根目录运行。以下 Bash 命令读取本文的“追加”和“替换”代码块，前者借用同名测试文件的夹具，后者按原始行号逆序覆盖。仅对本次 Vitest 进程生效，不改动源码和测试文件。使用 Node 24 和项目锁定的 Vitest 5。测试块是经 Vite 转译的实验用例，可直接由下方命令运行。

| 将首行的 `before` 换为 | 实际运行内容 | 结果 |
| --- | --- | --- |
| `before` | 原版加 27 个审计场景 | 23 失败、4 通过，预期非零退出 |
| `after` | 启用建议代码，同一批场景 | 27 通过 |
| `all` | 启用建议代码，包括 12 个文件的既有测试 | 277 通过 |
| `types` | TypeScript 7 虚拟文件系统加载 11 个生产文件和 12 个测试文件的修改，检查整个项目 | 语法、语义诊断均为 0 |

四个对照分别是拖包内容、本地“返回查找”、pixiv“返回搜索”和未离页的单件重试。生产代码和追加的实验用例也一并做了类型检查。代码块按上面的基线定位，如果相关文件已经变化，命令会在替换前停止。

<details>
<summary>展开运行命令</summary>

```bash
node --input-type=module - before <<'H04'
import { readFileSync } from "node:fs"
import { execFileSync } from "node:child_process"
import { relative, sep } from "node:path"
import { startVitest } from "vitest/node"
const mode = process.argv[2]
if (!["before", "after", "all", "types"].includes(mode)) throw Error(mode)
const base = "f088d0fc5fd9ca96c9d828d56f672f4d61aceeca"
const md = readFileSync("docs/audit-2026-12-31/h04-artist-workflow-ergonomics.md", "utf8").replaceAll("\r\n", "\n")
const tests = new Map([...md.matchAll(/^追加 `(src\/[^`]+\.test\.tsx)`\n\n```tsx\n([\s\S]*?)\n```/gm)]
  .map(([, path, body]) => [path, body]))
const edits = [...md.matchAll(/^替换 `(src\/[^`]+):(\d+)-(\d+)`\n\n```ts\n([\s\S]*?)\n```/gm)]
  .map(([, path, a, b, body]) => ({ path, a: +a, b: +b, body }))
  .sort((a, b) => b.a - a.a)
if (tests.size !== 12 || edits.length !== 41) throw Error("Incomplete H04 blocks")
const files = new Set([...tests.keys(), ...edits.map(e => e.path)])
execFileSync("git", ["diff", "--quiet", base, "--", ...files])
function transform(code, id) {
  if (id.includes("?")) return
  const p = relative(process.cwd(), id).split(sep).join("/")
  const rows = mode === "before" ? [] : edits.filter(e => e.path === p)
  if (!tests.has(p) && rows.length === 0) return
  const lines = code.split("\n")
  for (const { a, b, body } of rows) lines.splice(a - 1, b - a + 1, body)
  return lines.join("\n") + "\n" + (tests.get(p) ?? "")
}
if (mode === "types") {
  const { API } = await import("typescript/unstable/sync")
  const api = new API({ cwd: process.cwd(), fs: { readFile(id) {
    if (files.has(relative(process.cwd(), id).split(sep).join("/")))
      return transform(readFileSync(id, "utf8"), id)
  } } })
  try {
    const snapshot = api.updateSnapshot({ openProjects: [process.cwd() + "/tsconfig.json"] })
    const { program } = snapshot.getProjects()[0]
    const ds = [...program.getSyntacticDiagnostics(), ...program.getSemanticDiagnostics()]
    console.log(ds.length, ds.slice(0, 5))
    if (ds.length) process.exitCode = 1
    snapshot.dispose()
  } finally { api.close() }
} else {
  const ctx = await startVitest("test", [...tests.keys()], {
    watch: false, maxWorkers: 3, hideSkippedTests: true, silent: "passed-only",
    reporters: [mode === "all" ? "dot" : "verbose"],
    testNamePattern: mode === "all" ? undefined : "H04",
  }, { plugins: [{ name: "h04", enforce: "pre", transform }] })
  await ctx.close()
}
H04
```

</details>

<details>
<summary>展开 12 组复现代码和对照断言</summary>

追加 `src/App.organize.test.tsx`

```tsx
it("H04 checkbox → Delete", async () => {
  backend(library);
  render(<App />);
  await screen.findAllByRole("img");
  const img = (id: string) => document.querySelector<HTMLElement>('.card[data-id="' + id + '"]')!;
  fireEvent.keyDown(img("a"), { key: " " });
  fireEvent.click(img("b"), { ctrlKey: true });
  fireEvent.click(img("a").nextElementSibling!.querySelector("[aria-checked]")!);
  expect(img("b").getAttribute("aria-selected")).toBe("true");
  expect(img("a").getAttribute("aria-selected")).toBe("false");
  fireEvent.keyDown(document.activeElement!, { key: "Delete" });
  await waitFor(() => expect(sent("workspace_edit_sources").length).toBe(1));
  expect(sent("workspace_edit_sources")[0]).toMatchObject({
    targets: [{ libraryId: "L1", imageId: "b" }],
    edits: [{ kind: "delete" }],
  });
});
```

追加 `src/wall/Wall.contextmenu.test.tsx`

```tsx
it.each(["Delete", "p", "c"])("H04 deselect %s", async (key) => {
  const cmd = vi.fn();
  render(<Harness initial={["1", "2"]} onCommand={cmd} />);
  await screen.findAllByRole("img");
  fireEvent.click(card("1").nextElementSibling!.querySelector("[aria-checked]")!);
  expect(card("1").getAttribute("aria-selected")).toBe("false");
  expect(card("2").getAttribute("aria-selected")).toBe("true");
  fireEvent.keyDown(document.activeElement!, { key, ctrlKey: key === "c" });
  expect(cmd.mock.lastCall?.[1]?.map((c: { id: string }) => c.id)).toEqual(["2"]);
});
it("H04 drag data", async () => {
  render(<Harness />);
  await screen.findAllByRole("img");
  const data = new Map<string, string>();
  fireEvent.dragStart(card("1"), { dataTransfer: { setData: (k: string, v: string) => data.set(k, v) } });
  expect(Object.fromEntries(data)).toEqual({
    "application/x-kinshoko-images": '["1"]',
    "application/x-kinshoko-image-sources": '{"L1":["1"]}',
  });
});
it("H04 cancelled drag", async () => {
  render(<Harness initial={["1", "2"]} />);
  await screen.findAllByRole("img");
  const data = new Map<string, string>();
  const dataTransfer = { setData: (k: string, v: string) => data.set(k, v), dropEffect: "none" };
  fireEvent.dragStart(card("4"), { dataTransfer });
  fireEvent.dragEnd(card("4"), { dataTransfer });
  expect(data.get("application/x-kinshoko-images")).toBe('["4"]');
  expect([...document.querySelectorAll<HTMLElement>('.card[aria-selected="true"]')].map((el) => el.dataset.id)).toEqual(
    ["1", "2"],
  );
});
```

追加 `src/App.pin-selection.test.tsx`

```tsx
it("H04 hold P", async () => {
  await show([image("a"), image("b")]);
  for (const repeat of [false, true, true]) {
    await act(async () => {
      fireEvent.keyDown(card("b"), { key: "p", repeat });
    });
  }
  expect(sent("pin_reference").map((x) => x.imageId)).toEqual(["a", "b"]);
});
```

追加 `src/desktop/CaptureOverlay.test.tsx`

```tsx
it("H04 return to start", async () => {
  const { root } = await open();
  select(root, [100, 80], [200, 160]);
  const e = { button: 0, pointerId: 1, clientX: 400, clientY: 400 };
  fireEvent.pointerDown(root, e);
  fireEvent.pointerMove(root, { ...e, clientX: 480, clientY: 440 });
  fireEvent.pointerUp(root, e);
  fireEvent.keyDown(window, { key: "Enter" });
  expect(sent("finish_capture")[0].region).toEqual({ x: 125, y: 100, width: 125, height: 100 });
});
it("H04 short accidental drag", async () => {
  const { root } = await open();
  select(root, [100, 80], [200, 160]);
  select(root, [400, 400], [401, 401]);
  expect(screen.queryByRole("toolbar") !== null).toBe(true);
});
it("H04 outside double click", async () => {
  const { root } = await open();
  select(root, [100, 80], [200, 160]);
  for (let i = 0; i < 2; i++) select(root, [400, 400], [400, 400]);
  fireEvent.doubleClick(root, { clientX: 400, clientY: 400 });
  expect(sent("finish_capture")).toEqual([]);
});
it("H04 no invisible selection", async () => {
  const { root } = await open();
  select(root, [100, 80], [101, 81]);
  fireEvent.pointerDown(root, { button: 2, pointerId: 1 });
  expect(sent("cancel_capture")).toHaveLength(1);
});
```

追加 `src/App.inspector-states.test.tsx`

```tsx
it("H04 partial tag preserves draft", async () => {
  backend(library, clean, {
    workspace_browse: () => wallPage(page),
    selection_overview: () => ({
      tags: [{ tag: general("T2", "逆光"), count: 1, localIds: ["T2"] }],
      folders: [],
      ratings: [],
    }),
    edit_tags: () => null,
    workspace_library_candidates: () => [],
  });
  render(<App />);
  await waitFor(() => expect(!!tile("a")).toBe(true));
  fireEvent.click(tile("a"));
  add("b");
  const partial = await inside().findByRole("button", { name: /把“逆光”加到每张/ });
  const field = inside().getByRole("combobox", { name: "标签名" });
  fireEvent.focus(field);
  fireEvent.change(field, { target: { value: "作品：月光" } });
  fireEvent.blur(field);
  fireEvent.click(partial);
  await waitFor(() => expect(sent("edit_tags")).toHaveLength(1));
  expect(sent("edit_tags")[0]).toMatchObject({ imageIds: ["a", "b"], edits: [{ kind: "add", tag: { id: "T2" } }] });
  expect((field as HTMLInputElement).value).toBe("作品：月光");
});
```

追加 `src/library/SelectionBar.test.tsx`

```tsx
it("H04 rejected edit", async () => {
  backend();
  const gate = Promise.withResolvers<never>();
  fake.on("edit", () => gate.promise);
  const error = vi.fn(),
    clear = vi.fn();
  const ui = (ids: string[]) => (
    <Bar
      libraryId="L1"
      scope={{ kind: "all" }}
      ids={ids}
      onClear={clear}
      reloadKey={0}
      onError={error}
      left={0}
      onWidth={() => {}}
    />
  );
  const view = render(ui(["a", "b"]));
  fireEvent.click(screen.getByRole("button", { name: /移到回收站/ }));
  expect(fake.calls("edit")[0].args).toMatchObject({ ids: ["a", "b"] });
  view.rerender(ui(["c", "d"]));
  await act(async () => gate.reject({ code: "libraryMoveBusy" }));
  expect(clear).not.toHaveBeenCalled();
  expect(error).toHaveBeenCalledOnce();
});
it("H04 folder read fails", async () => {
  backend();
  fake.on("workspace_sidebar", () => Promise.reject({ code: "libraryMoveBusy" }));
  const { bar } = renderBar();
  await act(async () => {});
  const cell = bar.querySelector('[data-dock-id="put"]')!;
  fireEvent.mouseEnter(cell);
  const button = cell.querySelector("button")!;
  expect([button.disabled, button.getAttribute("aria-label")]).toEqual([false, "重试"]);
  fake.on("workspace_sidebar", { all: 2, trash: 0, folders: FOLDERS });
  fireEvent.click(button);
  await waitFor(() =>
    expect((within(bar).getByRole("button", { name: "加入文件夹" }) as HTMLButtonElement).disabled).toBe(false),
  );
  expect(fake.calls("workspace_sidebar")).toHaveLength(2);
  expect(puts).toHaveLength(0);
});
```

追加 `src/App.folder-directory.return.test.tsx`

```tsx
it.each(["button", "mouse", "alt"])("H04 return search %s", async (how) => {
  const { app, before } = await searchedJump();
  await waitFor(() => expect(lastQuery(app).conditions.conditions).toHaveLength(0));
  await waitFor(() => expect(tile("sha-target")?.getAttribute("aria-selected")).toBe("true"));
  tile("sha-target")!.focus();
  if (how === "button") fireEvent.click(offer()!);
  if (how === "mouse") fireEvent.mouseUp(window, { button: 3 });
  if (how === "alt") fireEvent.keyDown(document.body, { key: "ArrowLeft", altKey: true });
  await waitFor(() => expect(lastQuery(app).scope).toEqual(before.query.scope));
  expect(lastQuery(app).conditions).toEqual(before.query.conditions);
  expect(searchBox()).toEqual(before.box);
});
```

追加 `src/pixiv/ArtistIndex.layout.test.tsx`

```tsx
import { NavigationContext, useNavigationHistory } from "../shell/useNavigationHistory";
import * as smartFolders from "../state/smartFolders";
import { status } from "../subscriptions/subscriptions.fixtures";
function H04Nav() {
  const nav = useNavigationHistory(
    "subscriptions",
    () => {},
    false,
    0,
    "explicit",
    status(),
    false,
    smartFolders,
    vi.fn(),
  );
  return <NavigationContext value={nav}>{homeElement()}</NavigationContext>;
}
it.each(["button", "mouse", "alt"])("H04 nav %s", async (how) => {
  const artists = Array.from({ length: 200 }, (_, i) => ({
    userId: String(i),
    name: "name-" + i,
    avatar: null,
    followed: false,
    works: [],
  }));
  fake.on("subscription_search_artists", { artists, next: null });
  render(<H04Nav />);
  fireEvent.click(place("搜索.*"));
  fireEvent.click(within(screen.getByRole("group", { name: "找什么" })).getByRole("button", { name: "画师" }));
  const input = screen.getByRole("searchbox");
  fireEvent.change(input, { target: { value: "name" } });
  fireEvent.keyDown(input, { key: "Enter" });
  const scroller = (await screen.findByText("name-0")).closest<HTMLElement>(".pw-results")!;
  scroller.scrollTop = 4000;
  fireEvent.scroll(scroller);
  const target = within(scroller).getAllByRole("button", { name: /^name-/ })[7];
  target.focus();
  fireEvent.click(target);
  await waitFor(() => expect(!!scroller.closest("[data-away]")).toBe(true));
  expect(!!place("返回搜索")).toBe(true);
  if (how === "button") fireEvent.click(place("返回搜索"));
  if (how === "mouse") fireEvent.mouseUp(window, { button: 3 });
  if (how === "alt") fireEvent.keyDown(document.body, { key: "ArrowLeft", altKey: true });
  expect([
    scroller.isConnected,
    !scroller.closest("[data-away]"),
    document.activeElement === target,
    scroller.scrollTop,
  ]).toEqual([true, true, true, 4000]);
});
```

追加 `src/pixiv/PixivCollect.batch.test.tsx`

```tsx
it.each(["early", "late", "stay"])("H04 single retry %s", async (how) => {
  const dest = { libraryId: "L", folderId: "F" };
  setup(dest);
  const pending = Promise.withResolvers<never>();
  db.fake.on("subscription_collect", () => pending.promise);
  function Item() {
    const c = useCollect(useFeedback(), status());
    return (
      <button onClick={() => (c.asking ? c.confirm(dest) : c.collect(work("2"), { bookmark: true }))}>
        {c.asking ? "confirm" : "collect"}
      </button>
    );
  }
  const page = (visible: boolean) => (
    <ToastProvider>
      <ArtistJump
        section={visible ? "subscriptions" : "browse"}
        generation={0}
        navigate={() => {}}
        onOpenSettings={() => {}}
        safe={false}
        status={status()}
      >
        <SaveDestinationProvider safe={false}>{visible && <Item />}</SaveDestinationProvider>
      </ArtistJump>
    </ToastProvider>
  );
  const view = render(page(true));
  fireEvent.click(screen.getByText("collect"));
  fireEvent.click(screen.getByText("confirm"));
  await waitFor(() => expect(db.fake.calls("subscription_collect")).toHaveLength(1));
  if (how === "early") view.rerender(page(false));
  await act(async () => pending.reject({ code: "subscriptionSource", reason: { code: "network" } }));
  await screen.findByText("已在 pixiv 收藏，未能全部收进图库");
  const retry = () => screen.queryByText("重试收图", { selector: "button.k-toast-action" });
  if (how === "stay") {
    fireEvent.click(retry()!);
    expect(screen.getByText("confirm")).toBeTruthy();
    return;
  }
  if (how === "late") {
    expect(retry()).toBeTruthy();
    view.rerender(page(false));
  }
  expect(retry() !== null).toBe(false);
  expect(screen.getByText("已在 pixiv 收藏，未能全部收进图库")).toBeTruthy();
});
```

追加 `src/pixiv/PixivTray.test.tsx`

```tsx
import { ToastProvider } from "../ui/Toast";
it("H04 real tray mix", async () => {
  fake.on("subscription_collect", ({ work }) => ({
    collected: work.id === "1" ? 1 : 0,
    already: work.id === "5" ? 1 : 0,
    failed: 0,
    skipped: false,
  }));
  render(
    <ToastProvider>
      <SaveDestinationProvider safe={false}>
        <PixivHome safe={false} />
      </SaveDestinationProvider>
    </ToastProvider>,
  );
  fireEvent.click(await screen.findByRole("option", { name: "作品1，画师" }));
  await openTrayOf5();
  fireEvent.click(card("作品5，第 3 页"), { ctrlKey: true });
  const dock = screen.getByRole("toolbar", { name: "已选 2 件" });
  fireEvent.click(within(dock).getByRole("button", { name: "收进图库" }));
  const title = await screen.findByText(/^已收进图库 /);
  expect(fake.calls("subscription_collect")[1].args.selection).toEqual({ kind: "pages", pages: [2], again: false });
  expect(title.textContent).toBe("已收进图库 1 件，跳过 1 件");
});
```

追加 `src/shell/useNavigationHistory.test.tsx`

```tsx
import { act } from "@testing-library/react";
it.each([3, 4])("H04 directories refreshing button %s", async (button) => {
  const fake = backend(),
    key = workspaceDirectoriesKey(false);
  const stop = workspaceDirectoriesMirror.subscribe(key, () => {});
  try {
    await waitFor(() => expect(workspaceDirectoriesMirror.snapshot(key).value).toBeTruthy());
    const before = workspaceDirectoriesMirror.snapshot(key).value;
    render(<Shell />);
    click("library");
    click("trash");
    if (button === 4) {
      fireEvent.mouseUp(window, { button: 3 });
      fireEvent.mouseUp(window, { button: 3 });
      expect(current()).toBe("all");
    }
    const gate = Promise.withResolvers<NonNullable<typeof before>>();
    fake.on("workspace_directories", () => gate.promise);
    act(() => workspaceDirectoriesMirror.invalidate(key));
    expect(workspaceDirectoriesMirror.snapshot(key).refreshing).toBe(true);
    fireEvent.mouseUp(window, { button });
    const during = current();
    await act(async () => gate.resolve(before!));
    expect([during, current()]).toEqual([button === 3 ? "trash" : "all", "library"]);
  } finally {
    stop();
  }
});
```

追加 `src/desktop/CaptureHistoryPanel.actions.test.tsx`

```tsx
it("H04 delete receipt preserves new checks", async () => {
  await show([entry("s1", 1), entry("s2", 2), entry("s3", 3)]);
  const gate = Promise.withResolvers<ReturnType<typeof deleteReceipt>>();
  ipc.remove.mockImplementationOnce(() => gate.promise);
  fireEvent.click(within(tile("s1")).getByRole("checkbox"));
  fireEvent.keyDown(card("s1"), { key: "Delete" });
  expect(ipc.remove).toHaveBeenCalledExactlyOnceWith(["s1"]);
  fireEvent.click(within(tile("s3")).getByRole("checkbox"));
  expect(tile("s3").dataset.selected).toBe("true");
  await act(async () => gate.resolve(deleteReceipt(["s1"])));
  ipc.history.mockResolvedValue([entry("s2", 2), entry("s3", 3)]);
  act(() => retryCaptureHistory());
  await settle();
  expect(tile("s3").dataset.selected).toBe("true");
});
```

</details>
