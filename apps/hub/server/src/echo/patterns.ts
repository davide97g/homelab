// The light ring's patterns. Pure code with no imports, because both halves run
// it: the browser to preview a look on the drawn Dot, the server to write the
// design the real one installs. One generator, so the preview cannot lie.
//
// A look is stored nowhere but in its design's name on the Dot ("hub spin
// ff2fb4 7a3cff 2"), and read back from it.

export const STYLES = [
  { id: "rainbow", label: "Rainbow", colours: 0 },
  { id: "solid", label: "Solid", colours: 1 },
  { id: "breathe", label: "Breathe", colours: 1 },
  { id: "spin", label: "Comet", colours: 1 },
  { id: "wave", label: "Two colours", colours: 2 },
  { id: "sparkle", label: "Sparkle", colours: 2 },
] as const;

export type StyleId = (typeof STYLES)[number]["id"];
export type Speed = 1 | 2 | 3;
export type Look = { style: StyleId; colours: string[]; speed: Speed };

/** When the ring lights, and which of the Dot's own patterns each one is. */
export const MOMENTS = [
  { id: "call", label: "On a call", slots: ["call_live"] },
  { id: "ringing", label: "Calling", slots: ["call_out", "call_in"] },
  { id: "listen", label: "Listening", slots: ["listen"] },
  { id: "think", label: "Thinking", slots: ["think"] },
  { id: "talk", label: "Speaking", slots: ["talk"] },
  { id: "timer", label: "Timer", slots: ["timer"] },
] as const;

export type MomentId = (typeof MOMENTS)[number]["id"];

export type Frame = { ms: number; px: string[] };

const LEDS = 12;
const PERIOD_MS: Record<Speed, number> = { 1: 4000, 2: 2200, 3: 1100 };

const HEX = /^[0-9a-f]{6}$/;
const rgb = (hex: string) => [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16));
const hex = (c: number[]) =>
  c.map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, "0")).join("");
const dim = (c: number[], by: number) => c.map((v) => v * by);
const mix = (a: number[], b: number[], t: number) => a.map((v, i) => v + ((b[i] ?? 0) - v) * t);

function hue(h: number): number[] {
  const at = (n: number) => {
    const k = (n + h * 6) % 6;
    return 255 * (1 - Math.max(0, Math.min(1, Math.min(k, 4 - k))));
  };
  return [at(5), at(3), at(1)];
}

/** True when a look is one this file can draw; everything from outside goes
 *  through it. */
export function isLook(x: unknown): x is Look {
  if (typeof x !== "object" || x === null) return false;
  const { style, colours, speed } = x as Record<string, unknown>;
  const def = STYLES.find((s) => s.id === style);
  return (
    def !== undefined &&
    Array.isArray(colours) &&
    colours.length === def.colours &&
    colours.every((c) => typeof c === "string" && HEX.test(c)) &&
    (speed === 1 || speed === 2 || speed === 3)
  );
}

export const lookName = (l: Look) => ["hub", l.style, ...l.colours, l.speed].join(" ");

export function parseLookName(name: string): Look | null {
  const [hub, style, ...rest] = name.split(" ");
  const look = { style, colours: rest.slice(0, -1), speed: Number(rest.at(-1)) };
  return hub === "hub" && isLook(look) ? look : null;
}

export function frames(l: Look): Frame[] {
  const a = rgb(l.colours[0] ?? "ffffff");
  const b = rgb(l.colours[1] ?? "000000");
  if (l.style === "solid") return [{ ms: 1000, px: Array.from({ length: LEDS }, () => hex(a)) }];

  const n = l.style === "sparkle" ? 16 : 36;
  const ms = Math.round(PERIOD_MS[l.speed] / n);
  // A fixed sequence: the preview, the Dot and the next save all agree.
  let seed = 7;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const stars = Array.from({ length: LEDS }, () => ({ at: random(), second: random() > 0.5 }));

  return Array.from({ length: n }, (_, f) => {
    const t = f / n;
    const px = Array.from({ length: LEDS }, (_, i) => {
      const p = i / LEDS;
      switch (l.style) {
        case "rainbow":
          return hex(hue((p - t + 1) % 1));
        case "breathe":
          return hex(dim(a, 0.12 + 0.88 * (0.5 - 0.5 * Math.cos(2 * Math.PI * t))));
        case "spin": {
          const behind = (t - p + 1) % 1; // how long ago the head passed here
          return hex(dim(a, Math.max(0.04, 1 - behind * 1.6)));
        }
        case "wave":
          return hex(mix(a, b, 0.5 - 0.5 * Math.cos(2 * Math.PI * (p - t))));
        default: {
          const star = stars[i]!;
          const phase = (t + star.at) % 1;
          return hex(dim(star.second ? b : a, 0.08 + 0.92 * Math.max(0, 1 - Math.abs(phase - 0.5) * 5)));
        }
      }
    });
    return { ms, px };
  });
}

/** The Dot's own format (echo-dot-assist, ringdesign.h). */
export function designText(l: Look): string {
  const lines = frames(l).map((f) => `${f.ms}:${f.px.join(",").toUpperCase()}`);
  return `name ${lookName(l)}\nleds ${LEDS}\nloop 0\n${lines.join("\n")}\n`;
}

/** One of Davide's own designs, for the preview. */
export function parseDesign(text: string): Frame[] {
  return text.split("\n").flatMap((line) => {
    const m = /^(\d+):([0-9A-Fa-f,]+)$/.exec(line);
    return m ? [{ ms: Number(m[1]), px: m[2]!.toLowerCase().split(",") }] : [];
  });
}
