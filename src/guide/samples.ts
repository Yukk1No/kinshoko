import { commands } from "../bindings/commands";
import { createFolder, startImport } from "../ipc";
import { SAMPLES } from "./credits";

/** 把示例图放进图库的“示例图”文件夹，走正常的导入；文件名写着作者，离开软件也认得出是谁画的。 */
export async function importSamples(libraryId: string, folderName: string): Promise<void> {
  const paths: string[] = [];
  for (const { url, title, author } of SAMPLES) {
    const bytes = new Uint8Array(await (await fetch(url)).arrayBuffer());
    const name = `${title} - ${author}.webp`;
    paths.push(
      await commands.desktop.stageDroppedImage(bytes, { headers: { "x-file-name": encodeURIComponent(name) } }),
    );
  }
  // 忽略失败：同名文件夹已经在了（以前借过一次又删了图），这次就放进“未归类”。
  const folderId = await createFolder(libraryId, folderName, null).catch(() => null);
  await startImport(libraryId, paths, { eagleDeletedContent: "skipDeleted" }, { libraryId, folderId });
}
