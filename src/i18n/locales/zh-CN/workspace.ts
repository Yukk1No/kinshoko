/** 主窗口的工作区（`src/workspace/`）：顶栏、侧栏与详情侧栏的框架、查找结果。 */
export default {
  openFailed: "无法打开这张参考图：{{error}}",
  searchCleared: "已清掉查找条件",
  backToSearch: "返回查找",
  /** 详情面板点作者、角色、作品后的轻提示：到了全部图片，“返回”回到原来的范围和查找。 */
  movedToAll: "已转到全部图片",
  goBack: "返回",
  folderMissing: "无法定位这张图：它已不在这个文件夹里",
  expandPane: "展开侧栏",
  collapsePane: "收起侧栏",
  results: "查找结果",
  resultCount_other: "{{count, number}} 张",
  copyOneOnly: "一次只能复制一张",
  sort: {
    label: "排序方式",
    field: "排序依据",
    direction: "排序方向",
    importedAt: "导入时间",
    deletedAt: "删除时间",
    filename: "文件名",
    fileSize: "文件大小",
    resolution: "分辨率",
    desc: "降序",
    asc: "升序",
  },
  /** 查找框里的智能文件夹（docs/design/smart-folders.md 第 5 节）。 */
  smartFolders: {
    saveAs: "存为智能文件夹",
    /** 菜单项：先打开对话框。 */
    saveAsItem: "存为智能文件夹…",
    editing: "编辑{{name}}的条件",
  },
  empty: {
    container: "这里还没有图片",
    expandSmart: "展开后可打开智能文件夹",
    importFiles: "导入图片",
    importFolder: "导入文件夹",
    clearConditions: "清除条件",
  },
  pane: {
    folders: "文件夹",
    groups: "参考组",
    captures: "截图",
    capturesLabel: "截图",
  },
  inspector: {
    label: "详情",
    collapse: "收起详情",
    title: "详情",
    empty: "选中图片后，这里显示它的详情",
    /** 选中的图不在同一个图库。 */
    across: {
      title_other: "这 {{count, number}} 张不在同一个图库",
      reason: "标签和文件夹分图库保存，一次只能整理一个图库里的图。",
      choose: "选一个图库，只留它的图：",
      keep_other: "只留这 {{count, number}} 张",
      several_other: "有 {{count, number}} 张在几个图库里都有，请单独选中整理。",
    },
    /** 没有选中图片时。 */
    idle: {
      all: "全部图片",
      trash: "回收站",
      unassigned: "未归类",
      tags: "常用标签",
      recent: "最近收进",
      open: "打开这张图",
    },
  },
  organizeWaiting: {
    title: "导入完成后再整理",
    description: "{{names}}的导入完成后自动执行",
    name: "「{{name}}」",
    separator: "、",
  },
};
