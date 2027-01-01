import { createRoot } from "react-dom/client";
import "../../../src/styles/tokens.css";
import "../../../src/styles/tokens-materials.css";
import "../../../src/styles/base.css";
import "./base-min.css";
import "./tray-menu.css";
import "./desktop.css";
import { App } from "./App";

createRoot(document.getElementById("root")!).render(<App />);
