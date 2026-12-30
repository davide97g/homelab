import type { Frame } from "@patterns";
import { useEffect, useRef } from "react";

const LEDS = 12;

/** One LED's stretch of the ring, the first at the top, clockwise. */
function arc(i: number, r: number): string {
  const at = (step: number) => {
    const angle = ((step - 0.5) / LEDS) * 2 * Math.PI - Math.PI / 2;
    return `${(100 + r * Math.cos(angle)).toFixed(2)} ${(100 + r * Math.sin(angle)).toFixed(2)}`;
  };
  return `M${at(i)}A${r} ${r} 0 0 1 ${at(i + 1)}`;
}

/** The lit ring, in a 200 by 200 drawing. Frames are painted straight on the
 *  elements: seven of these run at once on the page, and none needs React for it. */
export function RingLight({ frames, width = 5, glow = true }: { frames: Frame[]; width?: number; glow?: boolean }) {
  const group = useRef<SVGGElement>(null);

  useEffect(() => {
    const g = group.current;
    if (!g || frames.length === 0) return;
    const paint = (frame: Frame) => {
      for (const path of g.querySelectorAll<SVGPathElement>("path"))
        path.style.stroke = `#${frame.px[Number(path.dataset.led)] ?? "000000"}`;
    };
    const total = frames.reduce((sum, f) => sum + f.ms, 0);
    const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (still || frames.length === 1) {
      // Not the first frame: half way round, a breath is at its brightest.
      paint(frames[Math.floor(frames.length / 2)]!);
      return;
    }
    const began = performance.now();
    let request = 0;
    const tick = (now: number) => {
      let left = (now - began) % total;
      paint(frames.find((f) => (left -= f.ms) < 0) ?? frames[0]!);
      request = requestAnimationFrame(tick);
    };
    request = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(request);
  }, [frames]);

  const leds = Array.from({ length: LEDS }, (_, i) => i);
  return (
    <g ref={group} fill="none">
      {glow && (
        <g strokeWidth="18" opacity="0.2">
          {leds.map((i) => (
            <path key={i} data-led={i} d={arc(i, 86)} />
          ))}
        </g>
      )}
      <g strokeWidth={width}>
        {leds.map((i) => (
          <path key={i} data-led={i} d={arc(i, 78)} />
        ))}
      </g>
    </g>
  );
}

/** The Dot from above: fabric edge, light ring, the four buttons. `frames` is
 *  what the ring shows, `alarm` a plain red one, neither leaves it dark. */
export function Dot({ frames, alarm, className }: { frames?: Frame[] | null; alarm?: boolean; className?: string }) {
  return (
    <svg viewBox="0 0 200 200" className={className} aria-hidden>
      <defs>
        <radialGradient id="echo-top" cx="42%" cy="34%" r="75%">
          <stop offset="0" stopColor="oklch(0.36 0 0)" />
          <stop offset="1" stopColor="oklch(0.22 0 0)" />
        </radialGradient>
        <pattern id="echo-fabric" width="4" height="4" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
          <rect width="4" height="4" fill="oklch(0.3 0 0)" />
          <circle cx="2" cy="2" r="1" fill="oklch(0.42 0 0)" />
        </pattern>
      </defs>
      <circle cx="100" cy="100" r="92" fill="url(#echo-fabric)" />
      <circle cx="100" cy="100" r="81" fill="oklch(0.17 0 0)" />
      <circle cx="100" cy="100" r="78" fill="none" stroke={alarm ? "var(--tone-bad)" : "oklch(0.4 0 0)"} strokeWidth="5" />
      {!alarm && frames && <RingLight frames={frames} />}
      <circle cx="100" cy="100" r="73" fill="url(#echo-top)" />
      <g stroke="oklch(0.72 0 0)" strokeWidth="3" strokeLinecap="round" fill="none">
        <path d="M100 47v14M93 54h14" />
        <path d="M93 146h14" />
        <circle cx="146" cy="100" r="5" />
        <circle cx="54" cy="100" r="7.5" />
        <path d="M49 105l10-10" />
      </g>
      {[
        [80, 80],
        [120, 80],
        [80, 120],
        [120, 120],
      ].map(([x, y]) => (
        <circle key={`${x}-${y}`} cx={x} cy={y} r="1.6" fill="oklch(0.12 0 0)" />
      ))}
    </svg>
  );
}
