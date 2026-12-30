import { act, render } from "@testing-library/react-native";

import { BrowseMap } from "@/components/BrowseMap";
import type { MapModel } from "@/lib/mapHtml";
import { MAP_FIXTURE } from "@/test/pinGroupFixtures";

// The Map tab hands its shops to the page with their groups worked out once
// per set of pins: a live refresh with the same shops regroups nothing.

const mockPosted: MapModel[] = [];
const posted = mockPosted;
const mockFrame: { onMessage?: (raw: string) => void } = {};
jest.mock("@/components/MapFrame", () => {
  const { forwardRef, useEffect, useImperativeHandle } = jest.requireActual<typeof import("react")>("react");
  return { MapFrame: forwardRef(function MockMapFrame(
    { onReady, onMessage }: { onReady: () => void; onMessage?: (raw: string) => void },
    ref,
  ) {
    useImperativeHandle(ref, () => ({ post: (json: string) => mockPosted.push(JSON.parse(json) as MapModel) }));
    mockFrame.onMessage = onMessage;
    useEffect(() => onReady(), []); // eslint-disable-line react-hooks/exhaustive-deps
    return null;
  }) };
});

beforeEach(() => {
  posted.length = 0;
});

it("sends the shops' groups and does not regroup a fresh list of the same shops", async () => {
  const pinGroups = jest.requireActual<typeof import("@/lib/pinGroups")>("@/lib/pinGroups");
  const spy = jest.spyOn(pinGroups, "pinGroupsFor");
  const view = await render(<BrowseMap places={MAP_FIXTURE.map((row) => ({ ...row }))} />);
  const first = posted.at(-1)!.placeGroups!;
  expect(first.zooms[14].map((group) => group.members.length).sort()).toEqual([2, 2, 3]);
  await view.rerender(<BrowseMap places={MAP_FIXTURE.map((row) => ({ ...row }))} riderStale />);
  expect(JSON.stringify(posted.at(-1)!.placeGroups)).toBe(JSON.stringify(first));
  expect(spy.mock.calls.length).toBeGreaterThan(1);
  const results = spy.mock.results.map((result) => result.value);
  expect(results.at(-1)).toBe(results[0]);
  spy.mockRestore();
});

it("updates both marker types when an office drop-off changes to an office pickup", async () => {
  const stops = {
    pickup: { lat: 7.07, lng: 125.61 }, pickupLabel: "Shop",
    dropoff: { lat: 7.08, lng: 125.62 }, dropoffLabel: "Office",
  };
  const view = await render(<BrowseMap places={[]} stops={{ ...stops, dropoffKind: "office" }} />);
  expect(posted.at(-1)).toMatchObject({ pickupKind: "shop", dropoffKind: "office" });
  await view.rerender(<BrowseMap places={[]} stops={{
    pickup: stops.dropoff, pickupLabel: "Office", pickupKind: "office",
    dropoff: stops.pickup, dropoffLabel: "Door", dropoffKind: "client",
  }} />);
  expect(posted.at(-1)).toMatchObject({ pickupKind: "office", dropoffKind: "client" });
});

it("leaves the offer's pickup shop out of every group and sends both stops' footprints", async () => {
  const stops = { pickup: { lat: 7.07131, lng: 125.61284 }, dropoff: null, pickupLabel: "Test bolton_a", dropoffLabel: "", pickupId: "bolton_a" };
  await render(<BrowseMap places={MAP_FIXTURE} stops={stops} />);
  const model = posted.at(-1)!;
  const bolton = MAP_FIXTURE.findIndex((row) => row.id === "bolton_a");
  for (const groups of Object.values(model.placeGroups!.zooms)) expect(groups.some((group) => group.members.includes(bolton))).toBe(false);
  expect(model.stopSizes!.pickup[1]).toBeGreaterThan(48);
});

it("groups an offer's shop like any other when the offer has no pickup point to draw: nothing is hidden", async () => {
  const stops = { pickup: null, dropoff: null, pickupLabel: "Test bolton_a", dropoffLabel: "", pickupId: "bolton_a" };
  await render(<BrowseMap places={MAP_FIXTURE} stops={stops} />);
  const model = posted.at(-1)!;
  expect(model.pickup).toBeNull();
  const bolton = MAP_FIXTURE.findIndex((row) => row.id === "bolton_a");
  const neighbour = MAP_FIXTURE.findIndex((row) => row.id === "bolton_b");
  const building = model.placeGroups!.zooms[14].find((group) => group.members.includes(bolton));
  expect(building?.members).toEqual(expect.arrayContaining([bolton, neighbour]));
});

it("hands a building's list to the screen and a pin tap to the shop", async () => {
  const onGroup = jest.fn();
  const onSelectPlace = jest.fn();
  await render(<BrowseMap places={MAP_FIXTURE} onGroup={onGroup} onSelectPlace={onSelectPlace} fanInsetBottom={300} />);
  expect(posted.at(-1)!.fanInsetBottom).toBe(300);
  await act(async () => mockFrame.onMessage?.(JSON.stringify({ type: "group", ids: ["matina_a", "matina_b"] })));
  expect(onGroup).toHaveBeenCalledWith(["matina_a", "matina_b"]);
  await act(async () => mockFrame.onMessage?.(JSON.stringify({ type: "place", id: "matina_a" })));
  expect(onSelectPlace).toHaveBeenCalledWith("matina_a");
  expect(onGroup).toHaveBeenCalledTimes(1);
});
