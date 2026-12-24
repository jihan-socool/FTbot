import { StyleSheet, View } from "react-native";
import Svg, { Defs, Ellipse, LinearGradient, RadialGradient, Rect, Stop } from "react-native-svg";
import { useHomePalette } from "../../lib/home/palette";

export function Sky() {
  const { skyTop, skyGlow, skyBlush, tokens } = useHomePalette();
  return (
    <View pointerEvents="none" style={StyleSheet.absoluteFill}>
      <Svg width="100%" height={620} viewBox="0 0 400 620" preserveAspectRatio="none">
        <Defs>
          <LinearGradient id="sky" x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0" stopColor={skyTop} />
            <Stop offset="1" stopColor={tokens.background} />
          </LinearGradient>
          <RadialGradient id="sky-glow">
            <Stop offset="0" stopColor={skyGlow} stopOpacity={0.62} />
            <Stop offset="1" stopColor={skyGlow} stopOpacity={0} />
          </RadialGradient>
          <RadialGradient id="sky-blush">
            <Stop offset="0" stopColor={skyBlush} stopOpacity={0.55} />
            <Stop offset="1" stopColor={skyBlush} stopOpacity={0} />
          </RadialGradient>
        </Defs>
        <Rect width={400} height={620} fill="url(#sky)" />
        <Ellipse cx={400} cy={130} rx={320} ry={250} fill="url(#sky-glow)" />
        <Ellipse cx={80} cy={120} rx={330} ry={230} fill="url(#sky-blush)" />
      </Svg>
    </View>
  );
}

export function Orb({ size }: { size: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 100 100" accessible={false}>
      <Defs>
        <LinearGradient id="orb" x1="0.1" y1="0" x2="0.9" y2="1">
          <Stop offset="0" stopColor="#ADF1FF" />
          <Stop offset="0.54" stopColor="#1565FB" />
          <Stop offset="0.8" stopColor="#7B6FF6" />
          <Stop offset="1" stopColor="#E7D9FF" />
        </LinearGradient>
        <RadialGradient id="orb-light" cx="0.62" cy="0.26" r="0.6">
          <Stop offset="0" stopColor="#FFFFFF" stopOpacity={0.98} />
          <Stop offset="0.5" stopColor="#D7F5FF" stopOpacity={0.8} />
          <Stop offset="1" stopColor="#D7F5FF" stopOpacity={0} />
        </RadialGradient>
        <RadialGradient id="orb-wave" cx="0.35" cy="0.8" r="0.5">
          <Stop offset="0" stopColor="#FFFFFF" stopOpacity={0.75} />
          <Stop offset="1" stopColor="#88EAFF" stopOpacity={0} />
        </RadialGradient>
      </Defs>
      <Ellipse cx={50} cy={50} rx={49} ry={49} fill="url(#orb)" />
      <Ellipse cx={50} cy={50} rx={49} ry={49} fill="url(#orb-wave)" />
      <Ellipse cx={50} cy={50} rx={49} ry={49} fill="url(#orb-light)" />
    </Svg>
  );
}
