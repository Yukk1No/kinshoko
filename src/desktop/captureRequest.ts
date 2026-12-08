/**
 * 别的窗口请主窗口在截图侧栏里做的事（#149）：`reveal` 只把那张截图找出来给画师看（钉图菜单“在 Kinshoko 中打开”），
 * `collect` 打开选图库与文件夹的收藏对话框（钉图上的收藏）。`seq` 是窗口内单调递增的序号：
 * 同一张截图连着请求两次也是两次；处理完只清掉序号仍对得上的那一次，后到的请求不会被前一次的完成清掉。
 */
export type CaptureRequest = { kind: "reveal" | "collect"; id: string; seq: number };

/** 处理完一次请求：带上它的 `seq`。 */
export type CaptureRequestHandled = (seq: number) => void;

/** 主窗口打开参考图的查看器（截图侧栏的“在图库里查看”）。 */
export type OpenReference = (libraryId: string, imageId: string) => void;
