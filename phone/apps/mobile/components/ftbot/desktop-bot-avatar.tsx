import { memo, useEffect, useId, useMemo, useRef, useState } from "react";
import { Image, View } from "react-native";
import { useReducedMotion } from "react-native-reanimated";
import Svg, {
  Circle,
  ClipPath,
  Defs,
  Ellipse,
  FeColorMatrix,
  Filter,
  G,
  Mask,
  Path,
  Rect,
  SvgXml,
} from "react-native-svg";
import { defaultPlanet, isCarvedBody, type BotBodyId } from "../../lib/ftbot/desktop-look/bot-body";
import { CARVED_BODIES, type CarvedBodyId } from "../../lib/ftbot/desktop-look/carved-bodies";
import { carvedFills, carvedGeometry, REST_POSE } from "../../lib/ftbot/desktop-look/carved-face";
import type { MausColor } from "../../lib/ftbot/desktop-look/colors";
import { engineBody } from "../../lib/ftbot/desktop-look/object-bodies";
import type { AvatarDefinition } from "../../lib/ftbot/desktop-look/open-bot-avatar/types";
import { renderAvatarSvg } from "../../lib/ftbot/desktop-look/open-bot-avatar/render";
import { isPlanetBody, PLANET_BODIES, type PlanetBodyId } from "../../lib/ftbot/desktop-look/planet-bodies";
import {
  featureFills,
  INK,
  outlineWidth,
  planetParts,
  planetStill,
  planetTint,
  restingPose,
  THINKING_POSES,
  VIEW,
  type PlanetFrame,
} from "../../lib/ftbot/desktop-look/planet-face";
import { engineFill, type DesktopLook, type DesktopPicture } from "../../lib/ftbot/desktop-looks";
import { useMobileTokens } from "../../lib/native/native";

const avatarPictures = () =>
  require("../../lib/ftbot/avatar-pictures") as typeof import("../../lib/ftbot/avatar-pictures");

const TURN_SPEED = 3;
const THINK_FACE_MS = 1350;
const FRAME_MS = 50;
const ENGINE_CACHE_LIMIT = 300;

/** A bot drawn as the paired computer draws it: its picture, else its body. */
export const DesktopBotAvatar = memo(function DesktopBotAvatar({
  look,
  size,
  working = false,
}: {
  look: DesktopLook;
  size: number;
  working?: boolean;
}) {
  const [failed, setFailed] = useState<string | null>(null);
  const picture = look.picture && failed !== look.picture.url ? look.picture : undefined;
  if (picture) return <PictureAvatar picture={picture} size={size} onFail={() => setFailed(picture.url)} />;
  return <DesktopMascot look={look} size={size} working={working} />;
});

export const DesktopMascot = memo(function DesktopMascot({
  look,
  size,
  working = false,
}: {
  look: Pick<DesktopLook, "color" | "body" | "bodyColor" | "faceInk">;
  size: number;
  working?: boolean;
}) {
  const { body } = look;
  if (isCarvedBody(body)) return <CarvedMascot body={body} color={look.color} faceInk={look.faceInk} size={size} />;
  const definition = isPlanetBody(body) ? undefined : engineBody(body);
  if (definition)
    return <SvgXml xml={engineSvg(body, definition, engineFill(look), look.faceInk)} width={size} height={size} />;
  return (
    <PlanetMascot
      body={isPlanetBody(body) ? body : (defaultPlanet(look.color) as PlanetBodyId)}
      tint={look.bodyColor}
      ink={look.faceInk ?? INK}
      size={size}
      working={working}
    />
  );
});

const engineSvgs = new Map<string, string>();

function engineSvg(body: BotBodyId, definition: AvatarDefinition, fill: string, ink: string | undefined): string {
  const key = `${body}|${fill}|${ink ?? ""}`;
  const known = engineSvgs.get(key);
  if (known) return known;
  if (engineSvgs.size >= ENGINE_CACHE_LIMIT) engineSvgs.clear();
  const svg = renderAvatarSvg(definition, { color: fill, ...(ink ? { eyeColor: ink } : {}), reducedMotion: true }).replace(
    /<title>[^<]*<\/title>/,
    "",
  );
  engineSvgs.set(key, svg);
  return svg;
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

function brightnessMatrix(brightness: number): string {
  const b = String(brightness);
  return `${b} 0 0 0 0 0 ${b} 0 0 0 0 0 ${b} 0 0 0 0 0 1 0`;
}

function PlanetMascot({
  body: bodyId,
  tint,
  ink,
  size,
  working,
}: {
  body: PlanetBodyId;
  tint?: string;
  ink: string;
  size: number;
  working: boolean;
}) {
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
  const shift = tint ? planetTint(body, tint) : null;
  const ring = (half: NonNullable<typeof still.ringBack>) => (
    <G transform={still.ringTransform}>
      <Path d={half.band} fill="#E8D09B" />
      <Path d={half.middle} fill="none" stroke="rgba(166, 130, 68, 0.55)" strokeWidth={still.R * 0.07} />
      <Path d={half.outer} fill="none" stroke={INK} strokeWidth={stroke * 0.85} strokeLinecap="round" />
      <Path d={half.inner} fill="none" stroke={INK} strokeWidth={stroke * 0.85} strokeLinecap="round" />
    </G>
  );
  return (
    <Svg width={size} height={size} viewBox={`0 0 ${VIEW} ${VIEW}`}>
      <Defs>
        <ClipPath id={`planet-${uid}`}>
          <Path d={still.sphere} />
        </ClipPath>
        {[0, 1].map((i) => (
          <ClipPath key={i} id={`planet-eye-${uid}-${i}`}>
            <Path {...at[`eyeClip${i}`]} />
          </ClipPath>
        ))}
        {shift ? (
          <Filter id={`planet-tint-${uid}`}>
            <FeColorMatrix type="hueRotate" values={String(shift.hue)} />
            <FeColorMatrix type="saturate" values={String(shift.saturate)} />
            <FeColorMatrix type="matrix" values={brightnessMatrix(shift.brightness)} />
          </Filter>
        ) : null}
      </Defs>
      <G {...at.bob}>
        <G filter={shift ? `url(#planet-tint-${uid})` : undefined}>
          {still.ringBack ? ring(still.ringBack) : null}
          <G clipPath={`url(#planet-${uid})`}>
            <Path d={still.sphere} fill={body.base} />
            {still.bands.map((band, i) => (
              <Rect key={i} {...band} />
            ))}
            {featureFills(body).map((fill, i) => (
              <Ellipse key={i} {...at[`f${i}`]} fill={fill} />
            ))}
            <Path d={still.shadow} fill={body.shadow} fillRule="evenodd" />
            <Ellipse {...still.highlight} fill={body.highlight} />
          </G>
          <Path d={still.sphere} fill="none" stroke={INK} strokeWidth={stroke} />
          {still.ringFront ? ring(still.ringFront) : null}
        </G>
        <G fill="none" stroke={ink} strokeWidth={eyeStroke} strokeLinecap="round" strokeLinejoin="round">
          {[0, 1].map((i) => (
            <G key={i} {...at[`eye${i}`]}>
              <Path {...at[`eyeFill${i}`]} fill="#ffffff" stroke="none" />
              {body.pupils ? (
                <G clipPath={`url(#planet-eye-${uid}-${i})`} stroke="none">
                  <Circle {...at[`pupil${i}`]} fill={ink} />
                  <Circle {...at[`glint${i}`]} fill="#ffffff" />
                </G>
              ) : null}
              <Path {...at[`eyeLine${i}`]} />
            </G>
          ))}
          {[0, 1].map((i) => (
            <Path key={`lid${i}`} {...at[`lid${i}`]} strokeWidth={eyeStroke * 1.1} />
          ))}
          {[0, 1].map((i) => (
            <Path key={`brow${i}`} {...at[`brow${i}`]} strokeWidth={eyeStroke * 0.98} />
          ))}
          <Path {...at.furrow} strokeWidth={eyeStroke * 0.82} />
          {[0, 1, 2].map((i) => (
            <Path key={`drop${i}`} {...at[`drop${i}`]} fill="#63C5FF" strokeWidth={eyeStroke * 0.65} />
          ))}
          <Path {...at.idea} fill="#FFE45E" strokeWidth={eyeStroke * 0.55} />
        </G>
      </G>
    </Svg>
  );
}

function CarvedMascot({
  body: bodyId,
  color,
  faceInk,
  size,
}: {
  body: CarvedBodyId;
  color: MausColor;
  faceInk?: string;
  size: number;
}) {
  const body = CARVED_BODIES[bodyId];
  const uid = useId().replace(/[^\w]/g, "");
  const shape = carvedGeometry(body, REST_POSE);
  const fills = carvedFills(body, color);
  const paint = (fill: string) => (fill === "body" ? fills.body : fill === "accent" ? fills.accent : fill);
  const cutFace = !faceInk;
  const ink = faceInk ?? "black";
  const face = (
    <>
      <G clipPath={`url(#carved-${uid})`}>
        {shape.eyes.map((rect, i) => (
          <Rect key={i} {...rect} fill={ink} />
        ))}
      </G>
      {body.eyes.mouth ? (
        <G>
          <Path
            d={shape.smile.d}
            transform={shape.smile.transform}
            opacity={shape.smile.opacity}
            fill="none"
            stroke={ink}
            strokeWidth={body.eyes.w * 0.36}
            strokeLinecap="round"
          />
          <Ellipse {...shape.open} fill={ink} />
        </G>
      ) : null}
    </>
  );
  return (
    <Svg viewBox="-14 -14 268 268" width={size} height={size}>
      <Defs>
        <ClipPath id={`carved-${uid}`}>
          <Path d={body.clip} />
        </ClipPath>
        {cutFace ? (
          <Mask id={`carved-face-${uid}`} maskUnits="userSpaceOnUse" x="-300" y="-300" width="900" height="900">
            <Rect x="-300" y="-300" width="900" height="900" fill="white" />
            {face}
          </Mask>
        ) : null}
      </Defs>
      <G transform={shape.body}>
        <G mask={cutFace ? `url(#carved-face-${uid})` : undefined}>
          {body.parts.map((part, i) => (
            <Path key={i} d={part.d} fill={paint(part.fill)} />
          ))}
        </G>
        {cutFace ? null : face}
      </G>
    </Svg>
  );
}

function PictureAvatar({ picture, size, onFail }: { picture: DesktopPicture; size: number; onFail: () => void }) {
  const tokens = useMobileTokens();
  const [uri, setUri] = useState<string | null>(null);
  const [natural, setNatural] = useState<{ width: number; height: number } | null>(null);
  const fail = useRef(onFail);
  fail.current = onFail;
  useEffect(() => {
    let live = true;
    setUri(null);
    avatarPictures()
      .pairedAvatarPicture(picture.url)
      .then(
      (next) => {
        if (live) setUri(next);
      },
      () => {
        if (live) fail.current();
      },
    );
    return () => {
      live = false;
    };
  }, [picture.url]);
  const cover = natural ? Math.max(size / natural.width, size / natural.height) : 1;
  const width = natural ? natural.width * cover : size;
  const height = natural ? natural.height * cover : size;
  return (
    <View
      style={{
        width: size,
        height: size,
        borderRadius: size * picture.radius,
        overflow: "hidden",
        backgroundColor: tokens.secondary,
      }}
    >
      {uri ? (
        <View
          style={{
            width: size,
            height: size,
            transform: [{ scale: picture.zoom }],
            transformOrigin: `${picture.focusX * 100}% ${picture.focusY * 100}%`,
          }}
        >
          <Image
            source={{ uri }}
            onLoad={(event) => {
              const { width: w, height: h } = event.nativeEvent.source;
              if (w > 0 && h > 0) setNatural({ width: w, height: h });
            }}
            onError={() => {
              avatarPictures().dropAvatarPicture(picture.url);
              fail.current();
            }}
            style={{
              position: "absolute",
              width,
              height,
              left: (size - width) * picture.focusX,
              top: (size - height) * picture.focusY,
            }}
          />
        </View>
      ) : null}
    </View>
  );
}
