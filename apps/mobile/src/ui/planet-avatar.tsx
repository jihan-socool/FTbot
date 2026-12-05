import { useEffect, useId, useMemo, useState } from "react";
import { AccessibilityInfo } from "react-native";
import Svg, { Circle, ClipPath, Defs, Ellipse, G, Path, Rect } from "react-native-svg";

import { PLANET_BODIES, type PlanetBodyId } from "../../../../packages/phone-protocol/src/planet-bodies.ts";
import { INK, THINKING_POSES, VIEW, featureFills, outlineWidth, planetParts, planetStill, restingPose, type PlanetFrame } from "./planet-face.ts";

const TURN_SPEED = 3;
const THINK_FACE_MS = 1350;
const FRAME_MS = 50;

function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    void AccessibilityInfo.isReduceMotionEnabled().then(setReduced);
    const sub = AccessibilityInfo.addEventListener("reduceMotionChanged", setReduced);
    return () => sub.remove();
  }, []);
  return reduced;
}

function useClock(running: boolean): number {
  const [time, setTime] = useState(0);
  useEffect(() => {
    if (!running) return;
    const start = Date.now();
    const timer = setInterval(() => setTime((Date.now() - start) / 1000), FRAME_MS);
    return () => clearInterval(timer);
  }, [running]);
  return running ? time : 0;
}

export function PlanetAvatar({ body: bodyId, size = 44, working = false, label }: { body: PlanetBodyId; size?: number; working?: boolean; label?: string }) {
  const body = PLANET_BODIES[bodyId];
  const uid = useId().replace(/[^\w]/g, "");
  const reduced = useReducedMotion();
  const time = useClock(working && !reduced);
  const still = useMemo(() => planetStill(body), [body]);
  const stroke = outlineWidth(body);
  const eyeStroke = stroke * 0.85;
  const pose = working
    ? THINKING_POSES[Math.floor((time * 1000) / THINK_FACE_MS) % THINKING_POSES.length]!
    : restingPose(body, "idle");
  const frame: PlanetFrame = { pose, spin: time * TURN_SPEED, look: { x: 0, y: 0 }, blinking: false, time, bob: 0 };
  const at = planetParts(body, frame);
  const ring = (half: NonNullable<typeof still.ringBack>) => (
    <G transform={still.ringTransform}>
      <Path d={half.band} fill="#E8D09B" />
      <Path d={half.middle} fill="none" stroke="rgba(166, 130, 68, 0.55)" strokeWidth={still.R * 0.07} />
      <Path d={half.outer} fill="none" stroke={INK} strokeWidth={stroke * 0.85} strokeLinecap="round" />
      <Path d={half.inner} fill="none" stroke={INK} strokeWidth={stroke * 0.85} strokeLinecap="round" />
    </G>
  );
  return (
    <Svg width={size} height={size} viewBox={`0 0 ${VIEW} ${VIEW}`} accessibilityLabel={label} accessible={!!label}>
      <Defs>
        <ClipPath id={`planet-${uid}`}><Path d={still.sphere} /></ClipPath>
        {[0, 1].map((i) => <ClipPath key={i} id={`planet-eye-${uid}-${i}`}><Path {...at[`eyeClip${i}`]} /></ClipPath>)}
      </Defs>
      {still.ringBack ? ring(still.ringBack) : null}
      <G clipPath={`url(#planet-${uid})`}>
        <Path d={still.sphere} fill={body.base} />
        {still.bands.map((band, i) => <Rect key={i} {...band} />)}
        {featureFills(body).map((fill, i) => <Ellipse key={i} {...at[`f${i}`]} fill={fill} />)}
        <Path d={still.shadow} fill={body.shadow} fillRule="evenodd" />
        <Ellipse {...still.highlight} fill={body.highlight} />
      </G>
      <Path d={still.sphere} fill="none" stroke={INK} strokeWidth={stroke} />
      {still.ringFront ? ring(still.ringFront) : null}
      <G fill="none" stroke={INK} strokeWidth={eyeStroke} strokeLinecap="round" strokeLinejoin="round">
        {[0, 1].map((i) => (
          <G key={i} {...at[`eye${i}`]}>
            <Path {...at[`eyeFill${i}`]} fill="#ffffff" stroke="none" />
            {body.pupils ? (
              <G clipPath={`url(#planet-eye-${uid}-${i})`} stroke="none">
                <Circle {...at[`pupil${i}`]} fill={INK} />
                <Circle {...at[`glint${i}`]} fill="#ffffff" />
              </G>
            ) : null}
            <Path {...at[`eyeLine${i}`]} />
          </G>
        ))}
        {[0, 1].map((i) => <Path key={`lid${i}`} {...at[`lid${i}`]} strokeWidth={eyeStroke * 1.1} />)}
        {[0, 1].map((i) => <Path key={`brow${i}`} {...at[`brow${i}`]} strokeWidth={eyeStroke * 0.98} />)}
        <Path {...at.furrow} strokeWidth={eyeStroke * 0.82} />
        {[0, 1, 2].map((i) => <Path key={`drop${i}`} {...at[`drop${i}`]} fill="#63C5FF" strokeWidth={eyeStroke * 0.65} />)}
        <Path {...at.idea} fill="#FFE45E" strokeWidth={eyeStroke * 0.55} />
      </G>
    </Svg>
  );
}
