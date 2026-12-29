import { memo } from "react";
import { SvgXml } from "react-native-svg";

import { riderStickers, type RiderSticker } from "@/constants/riderStickers";
import { colors as palette } from "@/constants/theme";
import { useThemeColors } from "@/hooks/useTheme";

// Only bundled paths are parsed. The parent control owns its accessible name.
export const Sticker = memo(function Sticker({
  name, size = 34, selected = false,
}: { name: RiderSticker; size?: number; selected?: boolean }) {
  const colors = useThemeColors();
  const [edge, body] = riderStickers[name];
  const dark = colors.canvas === palette.dark.canvas;
  const svg = body
    .replaceAll("var(--tf)", selected ? colors.actionYellow : dark ? colors.textPrimary : colors.surface)
    .replaceAll("var(--ts)", selected ? colors.actionYellow : dark ? colors.textSecondary : colors.outline)
    .replaceAll("var(--te)", selected || dark ? colors.actionYellowOn : colors.textSecondary)
    .replaceAll("var(--ink)", colors.textPrimary);
  return (
    <SvgXml
      testID={`sticker-${name}`}
      accessible={false}
      width={size}
      height={size}
      xml={`<svg viewBox="0 0 ${edge} ${edge}">${svg}</svg>`}
    />
  );
});
