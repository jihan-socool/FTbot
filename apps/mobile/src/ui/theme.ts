// Colors and type for light and dark mode. Navigation chrome stays native (headers, tabs, sheets); these are for content.
import { useColorScheme } from "react-native";

export interface Theme {
  dark: boolean;
  background: string;
  surface: string;
  surfaceRaised: string;
  text: string;
  muted: string;
  border: string;
  accent: string;
  accentText: string;
  userBubble: string;
  userText: string;
  botBubble: string;
  working: string;
  needs: string;
  danger: string;
  ok: string;
}

const light: Theme = {
  dark: false,
  background: "#f6f6f4",
  surface: "#ffffff",
  surfaceRaised: "#efefec",
  text: "#18181b",
  muted: "#6b6b73",
  border: "#e2e2de",
  accent: "#2f6fed",
  accentText: "#ffffff",
  userBubble: "#2f6fed",
  userText: "#ffffff",
  botBubble: "#ffffff",
  working: "#2f6fed",
  needs: "#d97706",
  danger: "#dc2626",
  ok: "#16a34a",
};

const dark: Theme = {
  dark: true,
  background: "#0f0f11",
  surface: "#1a1a1d",
  surfaceRaised: "#242428",
  text: "#f4f4f5",
  muted: "#a1a1aa",
  border: "#2e2e33",
  accent: "#5b8def",
  accentText: "#ffffff",
  userBubble: "#3b6fd9",
  userText: "#ffffff",
  botBubble: "#1f1f23",
  working: "#5b8def",
  needs: "#f59e0b",
  danger: "#f87171",
  ok: "#4ade80",
};

export function useTheme(): Theme {
  return useColorScheme() === "dark" ? dark : light;
}

/** Chat text is 16 on a 22-point line, as in the composer; everything else follows the iOS type ramp. */
export const type = {
  title: { fontSize: 22, lineHeight: 28, fontWeight: "700" as const },
  headline: { fontSize: 17, lineHeight: 22, fontWeight: "600" as const },
  body: { fontSize: 16, lineHeight: 22 },
  subhead: { fontSize: 15, lineHeight: 20 },
  footnote: { fontSize: 13, lineHeight: 18 },
  caption: { fontSize: 12, lineHeight: 16 },
};

/** Bot colors from the desktop's palette names (MausColor), with a neutral fallback. */
const BOT_COLORS: Record<string, string> = {
  red: "#ef4444", orange: "#f97316", amber: "#f59e0b", yellow: "#eab308", lime: "#84cc16", green: "#22c55e",
  emerald: "#10b981", teal: "#14b8a6", cyan: "#06b6d4", sky: "#0ea5e9", blue: "#3b82f6", indigo: "#6366f1",
  violet: "#8b5cf6", purple: "#a855f7", fuchsia: "#d946ef", pink: "#ec4899", rose: "#f43f5e", gray: "#71717a",
};

export const botColor = (name: string | undefined): string => (name && BOT_COLORS[name]) || "#71717a";
