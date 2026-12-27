import { useMobileTokens, useResolvedAppearance } from "../native/native";

const light = {
  accent: "#1368E8",
  accentTint: "#DEEBFF",
  skyTop: "#EFF8FF",
  skyGlow: "#B9D9FF",
  skyBlush: "#EAE7FF",
  soft: "#F3F5F8",
  track: "#EBEFF3",
  raised: "#FFFFFF",
  glass: "rgba(255, 255, 255, 0.72)",
  glassEdge: "rgba(255, 255, 255, 0.9)",
  text: "#15191F",
  muted: "#687281",
  line: "rgba(16, 24, 40, 0.08)",
  ink: "#14161A",
  onInk: "#FFFFFF",
  adviceFrom: "#EDF6FF",
  adviceTo: "#F1F0FF",
  waiting: "#986012",
  waitingTint: "#FFF0D4",
  positive: "#00805F",
  positiveTint: "#E1F6ED",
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
  track: "#23272E",
  raised: "#2A313C",
  glass: "rgba(38, 47, 61, 0.72)",
  glassEdge: "rgba(255, 255, 255, 0.08)",
  text: "#F3F4F8",
  muted: "#B1B7C1",
  line: "rgba(255, 255, 255, 0.1)",
  ink: "#F3F4F8",
  onInk: "#16191F",
  adviceFrom: "#192E48",
  adviceTo: "#302D49",
  waiting: "#FFC984",
  waitingTint: "#46351C",
  positive: "#67D9AB",
  positiveTint: "#17392E",
  scrim: "rgba(0, 0, 0, 0.5)",
  planetDisc: "#456281",
};

export function useHomePalette() {
  const tokens = useMobileTokens();
  const colors = useResolvedAppearance() === "dark" ? dark : light;
  return { ...colors, tokens };
}

export type HomePalette = ReturnType<typeof useHomePalette>;

const PEOPLE = [
  { fill: "#DEEBFF", ink: "#29578E" },
  { fill: "#EEE7DA", ink: "#805F35" },
  { fill: "#DBF0E8", ink: "#1F6B54" },
  { fill: "#EEE6FF", ink: "#6B4F96" },
  { fill: "#F5E2DA", ink: "#9C5843" },
];

export function personColors(id: string) {
  let hash = 0;
  for (const letter of id) hash = (hash * 31 + letter.charCodeAt(0)) >>> 0;
  return PEOPLE[hash % PEOPLE.length]!;
}
