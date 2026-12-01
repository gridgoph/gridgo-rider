/**
 * Startup phase timings, safe to ship in a release build.
 *
 * A rider tapping a job-offer alert with the app closed has a 30-second offer
 * running while the app starts. Android's own "Displayed" line says when the
 * first frame drew, not when the offer card did, so the phases between are
 * written here: one line per phase to the device log, tagged with a random
 * per-launch id and a monotonic offset from this module's first evaluation.
 *
 *   [gridgo-startup] launch=k3j9x2qa t=1840 offer_read_end ok=1 ms=612 offers=1
 *
 * **Nothing identifying or sensitive ever goes in a line**: no token, no user,
 * order or notification id, no address, no customer or money figure. The
 * phase is a fixed name and the detail is a few counts and flags, which the
 * types below enforce. Logging stops after the first offer card is on screen
 * or after `TRACE_WINDOW_MS`, whichever comes first, so a long shift writes
 * nothing.
 */

export type StartupPhase =
  | "launch"
  | "token_ready"
  | "auth_me_start"
  | "auth_me_end"
  | "push_captured"
  | "push_spent"
  | "offer_read_start"
  | "offer_read_end"
  | "offer_adopt"
  | "intro_skipped"
  | "intro_finished"
  | "offer_visible";

/** Counts and flags only. Never an id, a name, an address or an amount. */
export type StartupDetail = {
  ok?: boolean;
  status?: number;
  ms?: number;
  offers?: number;
  /** Which path a step took, from a fixed list. */
  via?: "offer" | "inbox" | "order" | "joined" | "fresh" | "gone" | "launch" | "tap";
};

export type StartupMark = { phase: StartupPhase; t: number; detail?: StartupDetail };

/** The whole window a launch is traced for. */
export const TRACE_WINDOW_MS = 60_000;
const MAX_MARKS = 60;
/** Phases that can legitimately happen more than once during startup. */
const REPEATABLE = new Set<StartupPhase>(["offer_read_start", "offer_read_end", "offer_adopt", "push_spent"]);

function monotonicNow(): number {
  const clock = (globalThis as { performance?: { now?: () => number } }).performance;
  return typeof clock?.now === "function" ? clock.now() : Date.now();
}

function newLaunchId(): string {
  return Math.random().toString(36).slice(2, 10).padEnd(8, "0");
}

let origin = monotonicNow();
let launchId = newLaunchId();
let marks: StartupMark[] = [];
let closed = false;
/** Jest runs hundreds of launches; their lines would be noise, not evidence. */
const defaultSink = (line: string) => {
  if (typeof process !== "undefined" && process.env?.JEST_WORKER_ID) return;
  console.log(line);
};
let write: (line: string) => void = defaultSink;

/** Milliseconds since this launch's trace began, monotonic. */
export function startupElapsed(): number {
  return Math.round(monotonicNow() - origin);
}

function format(mark: StartupMark): string {
  const parts = [`[gridgo-startup] launch=${launchId} t=${mark.t} ${mark.phase}`];
  const detail = mark.detail ?? {};
  if (detail.ok !== undefined) parts.push(`ok=${detail.ok ? 1 : 0}`);
  if (detail.status !== undefined) parts.push(`status=${Math.trunc(detail.status)}`);
  if (detail.ms !== undefined) parts.push(`ms=${Math.round(detail.ms)}`);
  if (detail.offers !== undefined) parts.push(`offers=${Math.trunc(detail.offers)}`);
  if (detail.via !== undefined) parts.push(`via=${detail.via}`);
  return parts.join(" ");
}

/** Record a phase. One-shot phases record only their first occurrence. */
export function traceStartup(phase: StartupPhase, detail?: StartupDetail): void {
  if (closed) return;
  const t = startupElapsed();
  if (t > TRACE_WINDOW_MS || marks.length >= MAX_MARKS) {
    closed = true;
    return;
  }
  if (!REPEATABLE.has(phase) && marks.some((mark) => mark.phase === phase)) return;
  const mark: StartupMark = detail ? { phase, t, detail } : { phase, t };
  marks.push(mark);
  try {
    write(format(mark));
  } catch {
    // A log line must never cost the launch.
  }
  // The question this trace answers is settled once the card is up.
  if (phase === "offer_visible") closed = true;
}

/** What has been recorded so far, for tests and a debug view. */
export function startupMarks(): readonly StartupMark[] {
  return marks;
}

/** Tests only: a fresh launch with its own clock and sink. */
export function resetStartupTrace(sink?: (line: string) => void): void {
  origin = monotonicNow();
  launchId = newLaunchId();
  marks = [];
  closed = false;
  write = sink ?? defaultSink;
}

traceStartup("launch");
