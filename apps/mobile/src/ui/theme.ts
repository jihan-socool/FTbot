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

/** The desktop's bot colors (MAUS_COLORS in src/lib/mascot.ts), by MausColor name. */
const BOT_COLORS: Record<string, string> = {
  green: "#009957", blue: "#377FE6", red: "#D94B52", orange: "#E78531", purple: "#8057C8", cyan: "#0EA5C6",
  pink: "#D84F8B", yellow: "#D8A729", teal: "#01A492", coral: "#E5634E", silver: "#A8ADB4", chrome: "#B3BAC4",
};

export const botColor = (name: string | undefined): string => (name && BOT_COLORS[name]) || "#71717a";
