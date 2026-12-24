import { useMobileTokens, useResolvedAppearance } from "../native/native";

const light = {
  accent: "#0964DE",
  accentTint: "#E7F0FF",
  skyTop: "#EFF8FF",
  skyGlow: "#B9D9FF",
  skyBlush: "#EAE7FF",
  soft: "#F2F4F7",
  raised: "#FFFFFF",
  adviceFrom: "#EDF6FF",
  adviceTo: "#F1F0FF",
  waiting: "#985510",
  positive: "#087458",
  scrim: "rgba(16, 32, 57, 0.3)",
  planetDisc: "#283344",
};

const dark: typeof light = {
  accent: "#93C2FF",
  accentTint: "#1B3658",
  skyTop: "#182536",
  skyGlow: "#194476",
  skyBlush: "#342D53",
  soft: "#27292E",
  raised: "#202835",
  adviceFrom: "#192E48",
  adviceTo: "#302D49",
  waiting: "#FFC984",
  positive: "#67D9AB",
  scrim: "rgba(0, 0, 0, 0.5)",
  planetDisc: "#456281",
};

export function useHomePalette() {
  const tokens = useMobileTokens();
  const colors = useResolvedAppearance() === "dark" ? dark : light;
  return { ...colors, tokens };
}

export type HomePalette = ReturnType<typeof useHomePalette>;
