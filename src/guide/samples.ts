// “用示例图”：几张可以自由使用的画，放进画师的图库，跟着做教程时有图可找、可钉。
// 图名用画师看得懂的话写，找图那一步打一个词就能找到几张。
// 走的是和拖入图片一样的路：先交给核心落成临时文件，再按普通导入开始。作者和出处见 ./credits.ts。
import { commands } from "../bindings/commands";
import { i18n } from "../i18n/instance";
import { startImport } from "../ipc";
import { SAMPLES } from "./credits";

const files = import.meta.glob<string>("./samples/*.webp", { query: "?url", import: "default", eager: true });

export async function importSamples(libraryId: string): Promise<void> {
  const paths = await Promise.all(
    SAMPLES.map(async ({ file }) => {
      const response = await fetch(files[`./samples/${file}.webp`]);
      const bytes = new Uint8Array(await response.arrayBuffer());
      return commands.desktop.stageDroppedImage(bytes, {
        headers: { "x-file-name": encodeURIComponent(`${i18n.t(`guide:sample.${file}`)}.webp`) },
      });
    }),
  );
  await startImport(libraryId, paths, { eagleDeletedContent: "skipDeleted" }, { libraryId, folderId: null });
}
