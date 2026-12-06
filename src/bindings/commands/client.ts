// Generated from the Rust IPC contract. Do not edit.
import type { InvokeArgs, InvokeOptions } from "@tauri-apps/api/core";
import { invoke } from "../../ipc/invoke";

export type JsonValue = null | boolean | number | string | JsonValue[] | { [key: string]: JsonValue };
export type NoArgs = Record<string, never>;
export type Command<Plugin extends string, Args extends InvokeArgs, Reply> = { plugin: Plugin; args: Args; reply: Reply };

type ParametersFor<A> = [A] extends [ArrayBuffer | Uint8Array]
  ? [body: A, options?: InvokeOptions]
  : {} extends A ? [args?: A] : [args: A];

export function bind<Map extends Record<keyof Map, Command<string, InvokeArgs, unknown>>>(plugin: Map[keyof Map]["plugin"]) {
  return <K extends keyof Map & string>(name: K) =>
    (...params: ParametersFor<Map[K]["args"]>): Promise<Map[K]["reply"]> =>
      invoke(plugin === "app" ? name : `plugin:${plugin}|${name}`, params[0], params[1]);
}
