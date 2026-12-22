// 设置页是动态导入的（src/shell/MainSettingsDialog.tsx）。测试里第一次打开设置，要先转换并载入整个设置页，
// 几个测试文件并行时要好几秒，全算在那条用例的 5 秒等待里，偶尔超时。
// 打开真实设置页的 App 测试引入这个文件：模块在用例开始前载入，等待里只剩渲染。
import "../settings/SettingsPanel";
