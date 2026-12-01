import { resetStartupTrace, startupMarks, traceStartup, TRACE_WINDOW_MS } from "@/lib/startupTrace";

/**
 * Startup timings ship in release builds, so what they may say is part of the
 * contract: a launch id, a monotonic offset, a fixed phase name and a few
 * counts. Never a token, an id, an address or an amount.
 */

let lines: string[] = [];
beforeEach(() => {
  lines = [];
  resetStartupTrace((line) => lines.push(line));
});

it("writes one line per phase with a launch id and a monotonic offset", () => {
  traceStartup("push_captured", { via: "offer" });
  traceStartup("offer_read_end", { ok: true, ms: 612.4, offers: 1 });
  expect(lines).toHaveLength(2);
  expect(lines[0]).toMatch(/^\[gridgo-startup\] launch=[a-z0-9]{8} t=\d+ push_captured via=offer$/);
  expect(lines[1]).toMatch(/ offer_read_end ok=1 ms=612 offers=1$/);
});

it("records a one-shot phase once, and repeatable reads every time", () => {
  traceStartup("token_ready");
  traceStartup("token_ready");
  traceStartup("offer_read_start", { via: "fresh" });
  traceStartup("offer_read_start", { via: "joined" });
  expect(startupMarks().map((mark) => mark.phase)).toEqual(["token_ready", "offer_read_start", "offer_read_start"]);
});

it("stops once the offer card is on screen", () => {
  traceStartup("offer_visible");
  traceStartup("offer_adopt", { offers: 1 });
  expect(lines).toHaveLength(1);
});

it("stops after the startup window, so a shift writes nothing", () => {
  const now = jest.spyOn(performance, "now");
  now.mockReturnValue(0);
  resetStartupTrace((line) => lines.push(line));
  now.mockReturnValue(TRACE_WINDOW_MS + 1);
  traceStartup("auth_me_start");
  expect(lines).toHaveLength(0);
  now.mockRestore();
});

it("never lets a broken log sink cost the launch", () => {
  resetStartupTrace(() => {
    throw new Error("no log");
  });
  expect(() => traceStartup("intro_finished")).not.toThrow();
});
