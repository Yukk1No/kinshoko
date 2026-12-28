/** 主窗口几处共用的文案：参考图的操作与结果、内容分级、按图库报告的失败。 */
export default {
  shareTransfer: {
    cancelling: "正在取消…",
    cancelFailed: "无法取消：{{error}}",
  },
  image: {
    pinWhole: "钉住整图",
    pinPart: "钉住局部",
    copy: "复制图片",
    reveal: "在资源管理器中显示",
    trash: "移到回收站",
    copied: "已复制图片",
    pinFailed: "无法钉住：{{error}}",
    copyFailed: "无法复制图片：{{error}}",
    revealFailed: "无法在资源管理器中显示：{{error}}",
  },
  /** 内容分级的四档，键是 `ContentRating`。 */
  rating: {
    general: "全年龄",
    sensitive: "轻度",
    questionable: "敏感",
    explicit: "成人",
  },
  /** 按图库报告没完成的部分：“「图库」：原因；「图库」：原因”。 */
  libraryFailure: "「{{name}}」：{{error}}",
  libraryFailureSeparator: "；",
  /** 选保存位置（`library/SaveDestination.tsx`）：收藏截图、导入参考组包与导入。 */
  saveDestination: {
    chooseBoth: "请选择图库和文件夹",
    unassigned: "未归类",
    folderGone: "这个文件夹不在了",
    libraryClosed: "未打开的图库",
    label: "{{library}} / {{folder}}",
    legend: "保存位置",
    library: "图库",
    putInLibrary: "放到图库",
    chooseLibrary: "选择图库…",
    libraryOffline: "未连接",
    detailJoin: "，",
    findLibrary: "查找图库",
    libraryNotFound: "没有这个图库",
    folder: "文件夹",
    findFolder: "查找文件夹",
    folderNotFound: "没有这个文件夹",
    noLibraries: "还没有图库。请先取消，去「图片与文件夹」新建或打开图库。",
    allOffline: "所有图库均未连接。请先重新连接图库。",
    loading: "正在读取图库…",
    unavailable: "这个位置暂时无法使用。请接上原图库，或换一个位置。",
    save: "保存",
    cancel: "取消",
    saving: "正在保存…",
  },
};
