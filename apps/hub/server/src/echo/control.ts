import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { readFile, rename, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { Denied } from "../actions/denied.js";
import { config } from "../config.js";
import type { EchoControl } from "../wire.js";
import { designText, isLook, type Look, MOMENTS, type MomentId, parseLookName } from "./patterns.js";

// Changing the Echo Dot from its page. Like the NAS sync's switch, the two sides
// share one directory (hosts/debian/echo-control): this leaves a request, the
// service on the box carries it out and answers with a file. So the hub holds no
// key to the Dot and opens no port on the box.

const dir = () => config.echoControlDir;
const STALE_MS = 3 * 60_000;
/** Installing lights takes the Dot a few seconds, a minute at the worst. */
const ANSWER_MS = 75_000;

export const echoControlConfigured = () => existsSync(join(dir(), "state.json"));

type BoxState = {
  at: number;
  reachable: boolean;
  approved: boolean;
  pairing: string | null;
  ring: Record<string, string>;
  dot: Record<string, number>;
  designs: Record<string, string>;
  waits: Record<string, number>;
  night: string[];
};

async function json<T>(name: string): Promise<T | null> {
  try {
    return JSON.parse(await readFile(join(dir(), name), "utf8")) as T;
  } catch {
    return null;
  }
}

export async function echoControl(): Promise<EchoControl | null> {
  const s = await json<BoxState>("state.json");
  if (!s) return null;
  const looks: EchoControl["looks"] = {};
  for (const m of MOMENTS) {
    const name = m.slots.map((slot) => s.ring[slot]).find((found) => found !== undefined);
    if (name !== undefined) looks[m.id] = name === "" ? null : (parseLookName(name) ?? { name });
  }
  return {
    stale: Date.now() - s.at * 1000 > STALE_MS,
    reachable: s.reachable,
    approved: s.approved,
    pairing: s.pairing,
    looks,
    designs: s.designs,
    dot: s.dot,
    waits: s.waits,
    night: [s.night[0] ?? "", s.night[1] ?? ""],
  };
}

async function ask(request: unknown): Promise<string> {
  const id = randomUUID();
  const answer = `result-${id}.json`;
  const part = join(dir(), `.hub-${id}`);
  await writeFile(part, JSON.stringify(request));
  await rename(part, join(dir(), `request-${id}.json`));
  const end = Date.now() + ANSWER_MS;
  while (Date.now() < end) {
    const result = await json<{ ok: boolean; message: string }>(answer);
    if (result) {
      await unlink(join(dir(), answer)).catch(() => undefined);
      if (!result.ok) throw new Error(result.message);
      return result.message;
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  // Taken back, so it is not carried out later behind everyone's back.
  await unlink(join(dir(), `request-${id}.json`)).catch(() => undefined);
  throw new Error("the box did not answer: is echo-control running?");
}

export const pairEcho = () => ask({ pair: true });

const isObject = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);

/** `target` is the page's EchoChange as JSON. The looks are drawn here; names and
 *  limits of the rest are the service's to check, once. */
export async function changeEcho(target: string): Promise<string> {
  let change: unknown;
  try {
    change = JSON.parse(target);
  } catch {
    throw new Denied("not a change");
  }
  if (!isObject(change) || target.length > 4000) throw new Denied("not a change");
  const { looks, dot, waits, night } = change;
  const request: Record<string, unknown> = {};
  if (isObject(dot) && Object.keys(dot).length > 0) request.dot = dot;
  if (isObject(waits) && Object.keys(waits).length > 0) request.waits = waits;
  if (Array.isArray(night)) request.night = night;
  if (isObject(looks) && Object.keys(looks).length > 0) {
    request.ring = Object.entries(looks).map(([id, look]) => {
      const moment = MOMENTS.find((m) => m.id === (id as MomentId));
      if (!moment) throw new Denied("no such moment");
      const slots = [...moment.slots];
      if (look === null) return { slots, design: null };
      if (isLook(look)) return { slots, design: designText(look as Look) };
      if (isObject(look) && typeof look.name === "string") return { slots, design: { name: look.name } };
      throw new Denied("no such pattern");
    });
  }
  if (Object.keys(request).length === 0) throw new Denied("nothing to change");
  return ask(request);
}
