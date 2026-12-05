// Colors and type for light and dark mode. Navigation chrome stays native (headers, tabs, sheets); these are for content.
import { useColorScheme } from "react-native";

export interface Theme {
  dark: boolean;
  background: string;
  surface: string;
  surfaceRaised: string;
  text: string;
  muted: string;
  faint: string;
  border: string;
  accent: string;
  accentText: string;
  userBubble: string;
  userText: string;
  botBubble: string;
  working: string;
  needs: string;
  unread: string;
  danger: string;
  ok: string;
}

// Palettes copied from Rakazo's @rakazo/ui-tokens (https://github.com/elie222/rakazo, Apache-2.0).
const light: Theme = {
  dark: false,
  background: "#FCFCFC",
  surface: "#EFEFEF",
  surfaceRaised: "#E4E4E3",
  text: "#000000",
  muted: "#3C3C43B3",
  faint: "#3C3C4394",
  border: "#14141414",
  accent: "#000000",
  accentText: "#FFFFFF",
  userBubble: "#0B0B0B",
  userText: "#FFFFFF",
  botBubble: "#F2F2F1",
  working: "#0C64C1",
  needs: "#885A07",
  unread: "#006CEB",
  danger: "#CE2C31",
  ok: "#3FA266",
};

const dark: Theme = {
  dark: true,
  background: "#141414",
  surface: "#202020",
  surfaceRaised: "#2C2C2E",
  text: "#FFFFFF",
  muted: "#EBEBF599",
  faint: "#EBEBF573",
  border: "#FCFCFC14",
  accent: "#FFFFFF",
  accentText: "#000000",
  userBubble: "#5C5C5C",
  userText: "#FFFFFF",
  botBubble: "#202020",
  working: "#459FFE",
  needs: "#DB941E",
  unread: "#006CEB",
  danger: "#FF9592",
  ok: "#3FA266",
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
