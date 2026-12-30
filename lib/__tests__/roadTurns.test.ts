import { fetchRoute } from "@/lib/osrm";
import { roadProgress, roadTurns, upcomingTurns } from "@/lib/roadTurns";
import type { LonLat } from "@/lib/geo";

const coordinates: LonLat[] = [[125, 7], [125.0004, 7], [125.0004, 7.001]];
const steps = [
  { distance: 44, maneuver: { type: "depart" } },
  { distance: 111, name: "North Road", maneuver: { type: "turn", modifier: "left" } },
  { distance: 0, maneuver: { type: "arrive" } },
];

it("opts into maneuvers on the same road request and follows a live fix past a turn", async () => {
  const fetchImpl = jest.fn().mockResolvedValue({ ok: true, json: async () => ({
    code: "Ok", routes: [{ distance: 155, duration: 50, geometry: { coordinates }, legs: [{ steps }] }],
  }) });
  const from = { lat: 7, lng: 125 };
  const route = await fetchRoute(from, { lat: 7.001, lng: 125.0004 }, { fetchImpl, steps: true });
  expect(fetchImpl).toHaveBeenCalledTimes(1);
  expect(fetchImpl.mock.calls[0][0]).toContain("&steps=true");
  expect(upcomingTurns(route.turns, roadProgress(coordinates, from))[0]).toBe("44 m · Turn left onto North Road");
  expect(upcomingTurns(route.turns, roadProgress(coordinates, { lat: 7.0001, lng: 125.0004 }))).toEqual(["100 m · Reach your stop"]);
  expect(upcomingTurns(route.turns, roadProgress(coordinates, null))).toEqual([]);
  expect(upcomingTurns(route.turns, roadProgress(coordinates, { lat: 7.1, lng: 125 }))).toEqual([]);
});

it("omits unusable instructions without inventing a maneuver", () => {
  expect(roadTurns({ steps: [...steps, {}] })).toEqual([]);
  expect(roadTurns({})).toEqual([]);
  expect(upcomingTurns(undefined, 0)).toEqual([]);
});

it("falls back before rendering an invalid OSRM line, even when steps are valid", async () => {
  for (const bad of [null, [], [125, 94], ["125", 7], {}]) {
    const broken = [coordinates[0], bad, ...coordinates.slice(1)] as LonLat[];
    const fetchImpl = jest.fn().mockResolvedValue({ ok: true, json: async () => ({
      code: "Ok", routes: [{ distance: 155, duration: 50, geometry: { coordinates: broken }, legs: [{ steps }] }],
    }) });
    const from = { lat: 7, lng: 125 };
    const route = await fetchRoute(from, { lat: 7.001, lng: 125.0004 }, { fetchImpl, steps: true });
    expect(route.routed).toBe(false);
    expect(route.turns).toBeUndefined();
    expect(upcomingTurns(roadTurns({ steps }), roadProgress(broken, from))).toEqual([]);
  }
});
