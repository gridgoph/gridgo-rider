import { formatDistanceMetres, fromLonLat, haversineMetres, isRoadLine, isValidLatLng, type LatLng, type LonLat } from "@/lib/geo";

type RoadStep = {
  distance?: number;
  name?: string;
  maneuver?: { type?: string; modifier?: string; exit?: number; location?: LonLat };
};

export type RoadLeg = { steps?: RoadStep[] };
export type Turn = { atMetres: number; instruction: string };

/** Keep OSRM road names as plain text, never markup for the WebView. */
function instruction(step: RoadStep) {
  const { type, modifier, exit } = step.maneuver ?? {};
  if (type === "arrive") return "Reach your stop";
  const road = typeof step.name === "string" && step.name.trim() ? ` onto ${step.name.trim()}` : "";
  if (type === "roundabout" || type === "rotary") {
    return (Number.isInteger(exit) ? `Take exit ${exit} at the roundabout` : "Enter the roundabout") + road;
  }
  if (modifier === "uturn") return "Make a U-turn" + road;
  const side = modifier?.endsWith("left") ? "left" : modifier?.endsWith("right") ? "right" : null;
  if (type === "merge") return (side ? `Merge ${side}` : "Merge") + road;
  if (type === "off ramp" || type === "on ramp") return "Take the ramp" + (side ? ` on the ${side}` : "") + road;
  if (side && (type === "fork" || modifier?.startsWith("slight"))) return `Keep ${side}` + road;
  if (side) return `Turn ${modifier === "sharp " + side ? "sharp " : ""}${side}` + road;
  return "Continue" + road;
}

/** Each maneuver starts its step. The preceding road length is the approach. */
export function roadTurns(leg?: RoadLeg): Turn[] {
  if (!Array.isArray(leg?.steps)) return [];
  let atMetres = 0;
  const turns: Turn[] = [];
  for (const step of leg.steps) {
    if (!step?.maneuver?.type || typeof step.maneuver.type !== "string" ||
      (step.maneuver.modifier != null && typeof step.maneuver.modifier !== "string") ||
      typeof step.distance !== "number" || !Number.isFinite(step.distance) || step.distance < 0) return [];
    if (step.maneuver.type !== "depart") turns.push({ atMetres, instruction: instruction(step) });
    atMetres += step.distance;
  }
  return turns;
}

/**
 * Between snapped routing requests the rider can pass a turn. Project the live
 * fix onto the beginning of the road line. Hide guidance off-route and never
 * skip ahead to the return side of a long loop.
 */
export function roadProgress(coordinates: LonLat[], fix: LatLng | null): number | null {
  if (!isValidLatLng(fix) || !isRoadLine(coordinates)) return null;
  let distance = Infinity;
  let along = 0;
  let travelled = 0;
  const scale = Math.cos(fix.lat * Math.PI / 180);
  for (let i = 1; i < coordinates.length && travelled <= 150; i++) {
    const start = fromLonLat(coordinates[i - 1]!);
    const end = fromLonLat(coordinates[i]!);
    const x = (end.lng - start.lng) * scale;
    const y = end.lat - start.lat;
    const length = haversineMetres(start, end);
    const fraction = length
      ? ((fix.lng - start.lng) * scale * x + (fix.lat - start.lat) * y) / (x * x + y * y)
      : 0;
    const t = Math.min(1, Math.max(0, fraction));
    const gap = haversineMetres(fix, { lat: start.lat + y * t, lng: start.lng + (end.lng - start.lng) * t });
    if (gap < distance) {
      distance = gap;
      along = travelled + length * t;
    }
    travelled += length;
  }
  return distance > 35 ? null : along;
}

export function upcomingTurns(turns: Turn[] | undefined, along: number | null): string[] {
  if (!turns?.length || along == null) return [];
  return turns.filter((turn) => turn.atMetres >= along)
    .map((turn) => `${formatDistanceMetres(turn.atMetres - along)} · ${turn.instruction}`);
}
