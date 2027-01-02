// 原型的根页面：一张能操作的 Windows 桌面，里面跑真实的 Kinshoko 界面。
import { createRoot } from "react-dom/client";
import { restoreUploads } from "../world/files";
import { world } from "../world/store";
import { boot } from "./boot";
import "./host.css";

await boot();
document.documentElement.dataset.theme = world.theme;
await restoreUploads().catch(() => {});
// 桥要在 iframe 之前就位。
const [{ Desktop }] = await Promise.all([import("./Desktop"), import("./desk")]);
createRoot(document.getElementById("root")!).render(<Desktop />);
