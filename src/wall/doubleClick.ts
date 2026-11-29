import { doubleClick } from "../ipc";
import { registerDoubleClickLoader } from "./core/doubleClick";

registerDoubleClickLoader(doubleClick);

export * from "./core/doubleClick";
