// 先装好假后端，再加载正式程序的模块（有的模块一加载就读后端）。
import { installBackend } from "./backend";
installBackend();
