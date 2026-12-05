import {
  forwardRef,
  memo,
  useEffect,
  useId,
  useImperativeHandle,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from "react";
import type { MausMotion, MausState } from "@/lib/mascot";
import { avatarMarks, type AvatarKind } from "@/lib/avatar-marks";
import { PLANET_BODIES, type PlanetBodyId } from "../../shared/planet-bodies";
import { mascotFaceInk, type MascotFaceColor } from "../../shared/bot-avatar";
import type { CursorAvatarHandle } from "./CursorAvatar";
import { mascotClock, put, usePrefersReducedMotion, type MascotTicket } from "./mascot-clock";
import { ACTIVE_STATES, HOVER_BLINK_MS, frameFloorMs, nextFrameAt } from "./mascot-motion";
import {
  INK,
  THINKING_POSES,
  VIEW,
  easePose,
  featureFills,
  outlineWidth,
  planetMood,
  planetParts,
  planetStill,
  planetTint,
  restingPose,
  type PartAttributes,
  type PlanetFrame,
} from "./planet-face";

const TURN_SPEED = 3;
const THINK_FACE_MS = 1350;
const BLINK_SHUT_MS = 130;
const SPIN_BEATS: ReadonlySet<MausMotion> = new Set(["arrive", "switch", "celebrate", "launch"]);
const BLINK_BEATS: ReadonlySet<MausMotion> = new Set(["blink", "customize", "success", "surprise", "alert"]);

export type PlanetAvatarProps = {
  body: PlanetBodyId;
  /** A bot's custom `#rrggbb` body colour: the surface is turned to its hue. */
  tint?: string;
  faceColor?: MascotFaceColor | null;
  size?: number;
  state?: MausState;
  motion?: MausMotion;
  motionKey?: number;
  gaze?: { x?: number; y?: number };
  trackPointer?: boolean;
  animated?: boolean;
  label?: string;
  kind?: AvatarKind;
};

function PlanetAvatarComponent(
  { body: bodyId, tint, faceColor, size = 44, state = "idle", motion = "none", motionKey = 0, gaze, trackPointer = true, animated, label, kind }: PlanetAvatarProps,
  ref: React.Ref<CursorAvatarHandle>,
) {
  const body = PLANET_BODIES[bodyId];
  const ink = mascotFaceInk(faceColor) ?? INK;
  const uid = useId().replace(/:/g, "");
  const reduced = usePrefersReducedMotion();
  const live = !reduced && (animated ?? ACTIVE_STATES.has(state));
  const svg = useRef<SVGSVGElement>(null);
  const frame = useRef<PlanetFrame>({ pose: { ...restingPose(body, "idle") }, spin: 0, look: { x: 0, y: 0 }, blinking: false, time: 0, bob: 0 });
  const cue = useRef({ blinkUntil: 0, spinUntil: 0, pointer: null as null | { x: number; y: number }, hovered: false });
  const props = useRef({ state, gaze, live, busy: animated === true });
  props.current = { state, gaze, live, busy: animated === true };
  const ticket = useRef<MascotTicket | null>(null);
  const [initial] = useState(() => planetParts(body, frame.current));

  useImperativeHandle(ref, () => ({
    blink: () => {
      cue.current.blinkUntil = performance.now() + BLINK_SHUT_MS;
      ticket.current?.wake();
    },
    spin: (durationMs = 900) => {
      cue.current.spinUntil = performance.now() + durationMs;
      ticket.current?.wake();
    },
    setExpression: () => {},
  }));

  const paint = () => {
    const root = svg.current;
    if (!root) return;
    const parts = planetParts(body, frame.current);
    for (const el of root.querySelectorAll<SVGElement>("[data-part]")) {
      const attrs = parts[el.dataset.part!];
      if (attrs) for (const [name, value] of Object.entries(attrs)) put(el, name, value);
    }
  };

  useEffect(() => {
    if (reduced || animated === false || motion === "none") return;
    const now = performance.now();
    if (SPIN_BEATS.has(motion)) cue.current.spinUntil = now + 900;
    if (BLINK_BEATS.has(motion)) cue.current.blinkUntil = now + BLINK_SHUT_MS;
    ticket.current?.wake();
  }, [motion, motionKey, animated, reduced]);

  useEffect(() => {
    if (!reduced) return;
    Object.assign(frame.current, { pose: { ...restingPose(body, state) }, blinking: false, bob: 0, look: { x: 0, y: 0 } });
    paint();
  }, [state, reduced, body]);

  useEffect(() => {
    if (reduced) return;
    let last = performance.now();
    let speed = 0;
    let thinkIndex = 0;
    let thinkAt = last + THINK_FACE_MS;
    let blinkAt = last + HOVER_BLINK_MS[0];
    let wasThinking = false;
    const step = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      const f = frame.current;
      const c = cue.current;
      const mood = planetMood(body, props.current.state);
      const thinking = mood.kind === "thinking" && props.current.live;
      if (thinking && !wasThinking) {
        thinkIndex = 0;
        thinkAt = now + THINK_FACE_MS;
      }
      wasThinking = thinking;
      if (thinking && now > thinkAt) {
        thinkIndex = (thinkIndex + 1) % THINKING_POSES.length;
        thinkAt = now + THINK_FACE_MS + Math.random() * 450;
      }
      const target = mood.kind === "thinking" ? THINKING_POSES[thinking ? thinkIndex : 0]! : mood.pose;
      const turning = props.current.live && (mood.kind === "thinking" || mood.turns || props.current.busy);
      const engaged = props.current.live || c.hovered;
      if (!engaged) blinkAt = now + 300 + Math.random() * 400;
      else if (now > blinkAt && !thinking) {
        c.blinkUntil = now + BLINK_SHUT_MS;
        blinkAt = now + HOVER_BLINK_MS[0] + Math.random() * (HOVER_BLINK_MS[1] - HOVER_BLINK_MS[0]);
      }
      const k = (rate: number) => 1 - Math.exp(-dt * rate);
      const want = turning || now < c.spinUntil ? TURN_SPEED : 0;
      speed += (want - speed) * k(3);
      if (want === 0 && speed < 0.01) speed = 0;
      f.spin = (f.spin + speed * dt) % (Math.PI * 2);
      f.time = now / 1000;
      f.bob += ((turning ? Math.sin(f.time * 4.5) * 0.028 : 0) - f.bob) * k(12);
      const outside = props.current.gaze;
      const lookX = c.pointer?.x ?? outside?.x ?? (thinking ? Math.sin(f.time * 2.2) * 0.25 : 0);
      const lookY = c.pointer?.y ?? outside?.y ?? (thinking ? Math.cos(f.time * 1.8) * 0.15 : 0);
      f.look.x += (Math.max(-1, Math.min(1, lookX)) - f.look.x) * k(9);
      f.look.y += (Math.max(-1, Math.min(1, lookY)) - f.look.y) * k(9);
      f.blinking = now < c.blinkUntil;
      const gap = easePose(f.pose, target, k(10));
      paint();
      const settled = speed === 0 && !f.blinking && gap < 0.002 && Math.abs(f.bob) < 0.001 && Math.abs(f.look.x - lookX) < 0.003 && Math.abs(f.look.y - lookY) < 0.003;
      if (!engaged && settled) return Math.max(c.blinkUntil, c.spinUntil) > now ? Math.max(c.blinkUntil, c.spinUntil) : Infinity;
      return nextFrameAt(now, frameFloorMs(size, c.hovered));
    };
    const added = mascotClock().add(step, svg.current);
    ticket.current = added;
    return () => {
      added.remove();
      ticket.current = null;
    };
  }, [body, reduced, size]);

  useEffect(() => {
    ticket.current?.wake();
  }, [state, live, gaze?.x, gaze?.y]);

  const onPointerMove = (event: ReactPointerEvent<HTMLSpanElement>) => {
    if (!cue.current.hovered) return;
    ticket.current?.wake();
    const rect = event.currentTarget.getBoundingClientRect();
    cue.current.pointer = {
      x: Math.max(-1, Math.min(1, ((event.clientX - rect.left) / rect.width) * 2 - 1)),
      y: Math.max(-1, Math.min(1, ((event.clientY - rect.top) / rect.height) * 2 - 1)),
    };
  };
  const onPointerEnter = (event: ReactPointerEvent<HTMLSpanElement>) => {
    if (event.pointerType === "touch") return;
    cue.current.hovered = true;
    ticket.current?.wake();
  };
  const onPointerLeave = () => {
    cue.current.pointer = null;
    cue.current.hovered = false;
    ticket.current?.wake();
  };

  const still = planetStill(body);
  const stroke = outlineWidth(body);
  const at = (name: string): PartAttributes & { "data-part": string } => ({ ...initial[name], "data-part": name });
  const ring = (half: NonNullable<typeof still.ringBack>) => (
    <g transform={still.ringTransform}>
      <path d={half.band} fill="#E8D09B" />
      <path d={half.middle} fill="none" stroke="rgba(166, 130, 68, 0.55)" strokeWidth={still.R * 0.07} />
      <path d={half.outer} fill="none" stroke={INK} strokeWidth={stroke * 0.85} strokeLinecap="round" />
      <path d={half.inner} fill="none" stroke={INK} strokeWidth={stroke * 0.85} strokeLinecap="round" />
    </g>
  );
  const eyeStroke = stroke * 0.85;
  const shift = tint ? planetTint(body, tint) : null;
  return (
    <span
      {...avatarMarks(kind, "mascot")}
      className="inline-flex shrink-0"
      onPointerEnter={trackPointer && !reduced ? onPointerEnter : undefined}
      onPointerMove={trackPointer && !reduced ? onPointerMove : undefined}
      onPointerLeave={trackPointer && !reduced ? onPointerLeave : undefined}
    >
      <svg
        ref={svg}
        viewBox={`0 0 ${VIEW} ${VIEW}`}
        width={`${size}px`}
        height={`${size}px`}
        role={label ? "img" : undefined}
        aria-label={label ?? undefined}
        aria-hidden={label ? undefined : true}
        data-planet-body={body.id}
        style={{ overflow: "visible" }}
      >
        <defs>
          <clipPath id={`planet-${uid}`}><path d={still.sphere} /></clipPath>
          {shift && (
            <filter id={`planet-tint-${uid}`} colorInterpolationFilters="sRGB">
              <feColorMatrix type="hueRotate" values={String(shift.hue)} />
              <feColorMatrix type="saturate" values={String(shift.saturate)} />
              <feComponentTransfer>
                <feFuncR type="linear" slope={shift.brightness} />
                <feFuncG type="linear" slope={shift.brightness} />
                <feFuncB type="linear" slope={shift.brightness} />
              </feComponentTransfer>
            </filter>
          )}
        </defs>
        <g {...at("bob")}>
          <g filter={shift ? `url(#planet-tint-${uid})` : undefined}>
          {still.ringBack && ring(still.ringBack)}
          <g clipPath={`url(#planet-${uid})`}>
            <path d={still.sphere} fill={body.base} />
            {still.bands.map((band, i) => <rect key={i} {...band} />)}
            {featureFills(body).map((fill, i) => <ellipse key={i} {...at(`f${i}`)} fill={fill} />)}
            <path d={still.shadow} fill={body.shadow} fillRule="evenodd" />
            <ellipse {...still.highlight} fill={body.highlight} />
          </g>
          <path d={still.sphere} fill="none" stroke={INK} strokeWidth={stroke} />
          {still.ringFront && ring(still.ringFront)}
          </g>
          <g fill="none" stroke={ink} strokeWidth={eyeStroke} strokeLinecap="round" strokeLinejoin="round">
            {[0, 1].map((i) => (
              <g key={i} {...at(`eye${i}`)}>
                <clipPath id={`planet-eye-${uid}-${i}`}><path {...at(`eyeClip${i}`)} /></clipPath>
                <path {...at(`eyeFill${i}`)} fill="#ffffff" stroke="none" />
                {body.pupils && (
                  <g clipPath={`url(#planet-eye-${uid}-${i})`} stroke="none">
                    <circle {...at(`pupil${i}`)} fill={ink} />
                    <circle {...at(`glint${i}`)} fill="#ffffff" />
                  </g>
                )}
                <path {...at(`eyeLine${i}`)} />
              </g>
            ))}
            {[0, 1].map((i) => <path key={`lid${i}`} {...at(`lid${i}`)} strokeWidth={eyeStroke * 1.1} />)}
            {[0, 1].map((i) => <path key={`brow${i}`} {...at(`brow${i}`)} strokeWidth={eyeStroke * 0.98} />)}
            <path {...at("furrow")} strokeWidth={eyeStroke * 0.82} />
            {[0, 1, 2].map((i) => <path key={`drop${i}`} {...at(`drop${i}`)} fill="#63C5FF" strokeWidth={eyeStroke * 0.65} />)}
            <path {...at("idea")} fill="#FFE45E" strokeWidth={eyeStroke * 0.55} />
          </g>
        </g>
      </svg>
    </span>
  );
}

export const PlanetAvatar = memo(forwardRef(PlanetAvatarComponent));
