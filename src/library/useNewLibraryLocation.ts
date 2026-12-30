import { commands } from "../bindings/commands";
import { useEffect, useState } from "react";
import { errorText, pickFolder } from "../ipc";
import { useSaveDestination } from "./SaveDestination";
import { createLibraryParentPrefill } from "./savePrefill";

/**
 * 新图库放在哪个文件夹下：按 ADR-0016 预填（和已有的图库放在一起 → 系统的「图片」文件夹），画师可以另选。
 * 图库建好后调 `remember`：只记亲手选的位置，预填的不写进记忆，免得盖掉暂时读不到的那条。
 */
export function useNewLibraryLocation(onError: (message: string) => void) {
  const { providers, memory, rememberNewLibraryParent } = useSaveDestination();
  const [chosen, setChosen] = useState<string | null>(null);
  const [pictures, setPictures] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
  useEffect(() => {
    // 忽略失败：读不到「图片」文件夹时只是没有预填。
    commands.library.picturesFolder().then(setPictures, () => {});
  }, []);
  const choose = async () => {
    setPicking(true);
    try {
      const picked = await pickFolder();
      if (picked) setChosen(picked);
    } catch (e) {
      onError(errorText(e));
    } finally {
      setPicking(false);
    }
  };
  return {
    parent: chosen ?? createLibraryParentPrefill(memory.newLibraryParent, providers, pictures),
    picking,
    choose,
    remember: () => {
      if (chosen) rememberNewLibraryParent(chosen);
    },
  };
}
