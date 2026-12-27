/**
 * The app's colors: the web's tokens (`swatchwatch-shared`, generated from its `globals.css`) plus
 * what only this app draws. No React here, so `colors.test.ts` can check every text on its fill.
 */
import { BRAND_COLOR_TOKENS, THEME_COLORS, type ThemeColorScheme, type ThemeColorTokens } from "swatchwatch-shared";

export type ThemeColors = ThemeColorTokens & {
  brand: typeof BRAND_COLOR_TOKENS;
  /** Verdict / status tones (Tailwind amber/emerald/violet families on the web). */
  success: string;
  successSurface: string;
  warning: string;
  warningSurface: string;
  info: string;
  infoSurface: string;
  destructiveSurface: string;
};

export function buildColors(scheme: ThemeColorScheme): ThemeColors {
  const dark = scheme === "dark";
  return {
    ...THEME_COLORS[scheme],
    brand: BRAND_COLOR_TOKENS,
    success: dark ? "#34d399" : "#047857",
    successSurface: dark ? "#064e3b66" : "#ecfdf5",
    warning: dark ? "#fbbf24" : "#b45309",
    warningSurface: dark ? "#78350f66" : "#fffbeb",
    info: dark ? BRAND_COLOR_TOKENS.lilac : BRAND_COLOR_TOKENS.purple,
    infoSurface: dark ? "#42107e4d" : "#ffd7f033",
    destructiveSurface: dark ? "#7f1d1d55" : "#fff8f8",
  };
}

export type ButtonVariant = "primary" | "brand" | "outline" | "ghost" | "destructive";

/** The brand pink carries dark ink: white on it is 3.0:1, and text needs 4.5:1 (#1013). */
export function buttonColors(scheme: ThemeColorScheme, colors: ThemeColors): Record<ButtonVariant, { bg: string; fg: string; border: string }> {
  return {
    primary: { bg: colors.primary, fg: colors.primaryForeground, border: colors.primary },
    brand: { bg: colors.brand.pink, fg: colors.brand.ink, border: colors.brand.pink },
    outline: { bg: "transparent", fg: colors.foreground, border: colors.border },
    ghost: { bg: "transparent", fg: colors.primary, border: "transparent" },
    destructive: { bg: colors.destructive, fg: scheme === "dark" ? colors.background : "#ffffff", border: colors.destructive },
  };
}

export type ChipTone = "default" | "brand" | "success" | "warning";

/** A chip that is not selected. The brand one keeps its pink as the fill or the edge, not as the text. */
export function chipColors(scheme: ThemeColorScheme, colors: ThemeColors): Record<ChipTone, { bg: string; fg: string; border: string }> {
  const { brand, secondary } = colors;
  return {
    default: { bg: secondary, fg: colors.secondaryForeground, border: colors.border },
    brand: scheme === "dark" ? { bg: secondary, fg: brand.pinkSoft, border: brand.pink } : { bg: brand.pinkLight, fg: brand.purpleDeep, border: brand.pink },
    success: { bg: secondary, fg: colors.success, border: colors.success },
    warning: { bg: secondary, fg: colors.warning, border: colors.warning },
  };
}
