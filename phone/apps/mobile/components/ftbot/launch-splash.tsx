import { useLingui } from "@lingui/react/macro";
import { useEffect, useState } from "react";
import { StyleSheet, Text, useWindowDimensions, View } from "react-native";
import Animated, {
  type SharedValue,
  useAnimatedProps,
  useAnimatedStyle,
  useDerivedValue,
  useFrameCallback,
  useReducedMotion,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import Svg, { Circle, Ellipse, Path } from "react-native-svg";
import { scheduleOnRN } from "react-native-worklets";
import {
  LAUNCH_MAX_MS,
  LAUNCH_MIN_MS,
  LAUNCH_START_DELAY_MS,
  type LaunchFrame,
  launchDotOpacity,
  launchFrame,
} from "../../lib/ftbot/launch";
import { useMobileTokens } from "../../lib/native/native";

const AnimatedCircle = Animated.createAnimatedComponent(Circle);
const AnimatedEllipse = Animated.createAnimatedComponent(Ellipse);
const AnimatedPath = Animated.createAnimatedComponent(Path);

const RIPPLE = "rgb(180, 178, 172)";
const BALL = "#0B0B0C";
const MAX_FRAME_STEP_MS = 34;
const FADE_MS = 280;
const RING_INDEXES = [0, 1, 2, 3, 4, 5];
const DOT_INDEXES = [0, 1, 2];

function Ring({ frame, index }: { frame: SharedValue<LaunchFrame>; index: number }) {
  const props = useAnimatedProps(() => {
    const ring = index < 0 ? frame.value.wave : frame.value.rings[index]!;
    return { cy: frame.value.cy, r: Math.max(0, ring.radius), fillOpacity: ring.alpha };
  });
  return <AnimatedCircle animatedProps={props} cx="50%" fill={RIPPLE} />;
}

function Dot({ seconds, index, color }: { seconds: SharedValue<number>; index: number; color: string }) {
  const style = useAnimatedStyle(() => {
    const opacity = launchDotOpacity(seconds.value, index);
    return { opacity, transform: [{ scale: 0.85 + 0.15 * ((opacity - 0.22) / 0.5) }] };
  });
  return <Animated.View style={[styles.dot, { backgroundColor: color }, style]} />;
}

export function LaunchSplash({
  running,
  settled,
  caption,
  onDone,
}: {
  running: boolean;
  settled: boolean;
  caption?: string;
  onDone: () => void;
}) {
  const { t } = useLingui();
  const { width, height } = useWindowDimensions();
  const tokens = useMobileTokens();
  const reduced = useReducedMotion();
  const seconds = useSharedValue(0);
  const opacity = useSharedValue(1);
  const [shownLongEnough, setShownLongEnough] = useState(false);
  const [timedOut, setTimedOut] = useState(false);
  const minShown = useSharedValue(false);
  const clock = useFrameCallback((frame) => {
    seconds.value += Math.min(frame.timeSincePreviousFrame ?? 0, MAX_FRAME_STEP_MS) / 1000;
    if (!minShown.value && seconds.value >= LAUNCH_MIN_MS / 1000) {
      minShown.value = true;
      scheduleOnRN(setShownLongEnough, true);
    }
  }, false);

  useEffect(() => {
    if (!running) return;
    const start = setTimeout(
      () => {
        if (!reduced) {
          clock.setActive(true);
          return;
        }
        seconds.value = LAUNCH_MIN_MS / 1000;
        setShownLongEnough(true);
      },
      reduced ? 0 : LAUNCH_START_DELAY_MS,
    );
    const late = setTimeout(() => setTimedOut(true), LAUNCH_MAX_MS);
    return () => {
      clearTimeout(start);
      clearTimeout(late);
      clock.setActive(false);
    };
  }, [running, reduced, seconds, clock]);

  const leaving = running && ((settled && shownLongEnough) || timedOut);
  useEffect(() => {
    if (!leaving) return;
    opacity.value = withTiming(0, { duration: FADE_MS });
    const done = setTimeout(onDone, FADE_MS + 20);
    return () => clearTimeout(done);
  }, [leaving, opacity, onDone]);

  const frame = useDerivedValue(() => launchFrame(seconds.value, width, height));
  const ball = useAnimatedProps(() => ({ cy: frame.value.cy, rx: frame.value.rx, ry: frame.value.ry }));
  const leftEye = useAnimatedProps(() => ({ d: frame.value.leftEye }));
  const rightEye = useAnimatedProps(() => ({ d: frame.value.rightEye }));
  const fade = useAnimatedStyle(() => ({ opacity: opacity.value }));

  return (
    <Animated.View
      accessible
      accessibilityLabel={caption ?? t`FTbot is starting`}
      pointerEvents={leaving ? "none" : "auto"}
      style={[StyleSheet.absoluteFill, { backgroundColor: tokens.background }, fade]}
    >
      <Svg width={width} height={height}>
        {RING_INDEXES.map((index) => (
          <Ring key={index} frame={frame} index={index} />
        ))}
        <Ring frame={frame} index={-1} />
        <AnimatedEllipse animatedProps={ball} cx={width / 2} fill={BALL} />
        <AnimatedPath animatedProps={leftEye} fill="#FFFFFF" />
        <AnimatedPath animatedProps={rightEye} fill="#FFFFFF" />
      </Svg>
      {running ? (
        <View style={styles.footer} pointerEvents="none">
          <View style={styles.dots}>
            {DOT_INDEXES.map((index) => (
              <Dot key={index} seconds={seconds} index={index} color={tokens.foreground} />
            ))}
          </View>
          {caption ? (
            <Text numberOfLines={1} style={[styles.caption, { color: tokens.mutedForeground }]}>
              {caption}
            </Text>
          ) : null}
        </View>
      ) : null}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  footer: { position: "absolute", left: 24, right: 24, bottom: "8%", alignItems: "center", gap: 10 },
  dots: { flexDirection: "row", gap: 6 },
  dot: { width: 5, height: 5, borderRadius: 3 },
  caption: { fontSize: 13 },
});
