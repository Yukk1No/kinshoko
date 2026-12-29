import type { TFunction } from "i18next";
import { useCallback } from "react";
import { useTranslation } from "react-i18next";
import { colorName } from "./naming";

/** 一种颜色在界面上叫什么。 */
export function useColorName(): (hex: string) => string {
  const { t } = useTranslation("colors");
  return useCallback((hex: string) => t(`names.${colorName(hex)}`), [t]);
}

/** “任选其一”的一组连起来念：“樱粉 或 暖黄”。 */
export const anyOf = (t: TFunction<"colors">, names: readonly string[]) =>
  names.reduce((all, name) => t("orNames", { names: all, name }));
