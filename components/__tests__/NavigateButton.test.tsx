import { act, fireEvent, render, screen } from "@testing-library/react-native";
import { Linking } from "react-native";

import { NavigateButton } from "@/components/NavigateButton";
import { NextStopCard } from "@/components/NextStopCard";
import { TripStepHeader } from "@/components/TripStepHeader";
import type { Order } from "@/lib/api";
import { copyAddress } from "@/lib/copyAddress";
import { GRIDGO_OFFICE } from "@/lib/gridgoOffice";
import { googleMapsDirectionsUrl, navigationHandoff, openNavigation } from "@/lib/mapsNavigation";
import { nextStop } from "@/lib/tripNav";
import { redelivery } from "@/test/redelivery";
import { useSession } from "@/store/session";

jest.mock("@/lib/copyAddress", () => ({ copyAddress: jest.fn() }));

const order = {
  id: "ord_1", title: "Flyers", riderId: "rider_1", state: "rider_assigned",
  pickup: { lat: 7.064123, lng: 125.608567, label: "Shop & print" },
  dropoff: { lat: 7.047123, lng: 125.586789, label: "Client door" },
  fulfillmentMode: "delivery",
} as Order;

beforeEach(() => {
  jest.restoreAllMocks();
  jest.mocked(copyAddress).mockReset().mockResolvedValue(undefined);
  jest.spyOn(Linking, "openURL").mockReset().mockResolvedValue(undefined);
  useSession.setState({ user: { id: "rider_1", role: "rider" } as never });
});

it.each(["pickup", "dropoff"] as const)("opens the exact %s pin from the proof header", async (stopKind) => {
  const stop = order[stopKind]!;
  await render(<TripStepHeader order={order} stopKind={stopKind} stopLabel={stop.label} navigate />);
  const button = screen.getByRole("button", { name: "Navigate in your maps app" });
  expect(button.props.accessibilityHint).toContain(stop.label);
  await fireEvent.press(button);
  expect(Linking.openURL).toHaveBeenCalledWith(navigationHandoff(stop)!.primary);
  expect(screen.queryByText("Copy address")).toBeNull();
});

it.each(["pickup_checks", "delivery_proof"] as const)("navigates to the active card's %s stop", async (phase) => {
  const stop = nextStop(order, phase)!;
  await render(
    <NextStopCard kind={stop.cardKind} heading={stop.heading} address={stop.label} routeSummary="Waiting for GPS">
      <NavigateButton order={order} stopKind={stop.cardKind} />
    </NextStopCard>,
  );
  await fireEvent.press(screen.getByRole("button", { name: "Navigate in your maps app" }));
  const point = stop.cardKind === "pickup" ? order.pickup! : order.dropoff!;
  expect(Linking.openURL).toHaveBeenCalledWith(navigationHandoff(point)!.primary);
});

it.each([
  [{ ...order, fulfillmentMode: "pickup" }, "pickup", "AT THE SHOP"],
  [{ ...order, fulfillmentMode: "pickup" }, "dropoff", "AT GRIDGO OFFICE"],
  [{ ...order, ...redelivery }, "pickup", "AT GRIDGO OFFICE"],
  [{ ...order, ...redelivery }, "dropoff", "AT THE DOOR"],
  [{ ...order, dropoff: GRIDGO_OFFICE }, "dropoff", "AT THE DOOR"],
] as const)("names the proof stop on %j at %s", async (job, stopKind, heading) => {
  await render(<TripStepHeader order={job} stopKind={stopKind} stopLabel="Stop" />);
  expect(screen.getByText(heading)).toBeTruthy();
});

it("uses the map's GRIDGO Office pin for a collection job", async () => {
  await render(<NavigateButton order={{ ...order, fulfillmentMode: "pickup", dropoff: null }} stopKind="dropoff" />);
  await fireEvent.press(screen.getByRole("button", { name: "Navigate in your maps app" }));
  expect(Linking.openURL).toHaveBeenCalledWith(navigationHandoff(GRIDGO_OFFICE)!.primary);
});

describe("the hand-off to the rider's maps app", () => {
  const pin = { lat: 7.064123, lng: 125.608567 };

  it("lets Android pick the app with a geo intent on the exact pin", () => {
    expect(navigationHandoff(pin, "android")?.primary).toBe("geo:7.064123,125.608567?q=7.064123%2C125.608567");
  });

  it("hands iOS directions to the system maps handler", () => {
    expect(navigationHandoff(pin, "ios")?.primary).toBe("maps:?daddr=7.064123%2C125.608567&dirflg=d");
  });

  it("keeps Google Maps web as the fallback only, and the only target in a browser", () => {
    const web = googleMapsDirectionsUrl(pin);
    expect(navigationHandoff(pin, "android")?.fallback).toBe(web);
    expect(navigationHandoff(pin, "web")).toEqual({ primary: web, fallback: web });
    expect(navigationHandoff(null, "android")).toBeNull();
  });

  it("opens the fallback only when no app answers the hand-off", async () => {
    const handoff = navigationHandoff(pin, "android")!;
    jest.mocked(Linking.openURL).mockRejectedValueOnce(new Error("No activity"));
    await openNavigation(handoff);
    expect(jest.mocked(Linking.openURL).mock.calls).toEqual([[handoff.primary], [handoff.fallback]]);

    jest.mocked(Linking.openURL).mockClear();
    await openNavigation(handoff);
    expect(jest.mocked(Linking.openURL).mock.calls).toEqual([[handoff.primary]]);
  });

  it("fails honestly when neither opens", async () => {
    jest.mocked(Linking.openURL).mockRejectedValue(new Error("Nothing"));
    await expect(openNavigation(navigationHandoff(pin, "android")!)).rejects.toThrow("Nothing");
  });
});

it("recovers from a rejected open with a copy action and supports retry", async () => {
  jest.mocked(Linking.openURL).mockRejectedValueOnce(new Error("No handler")).mockRejectedValueOnce(new Error("No browser"));
  await render(<NavigateButton order={order} stopKind="pickup" />);
  await fireEvent.press(screen.getByRole("button", { name: "Navigate in your maps app" }));
  expect(screen.getByText("Maps did not open")).toBeTruthy();
  await fireEvent.press(screen.getByRole("button", { name: "Copy address" }));
  expect(copyAddress).toHaveBeenCalledWith("Shop & print");
  expect(screen.getByRole("button", { name: "Address copied" })).toBeTruthy();
  // The address is already on screen; a successful copy does not print it twice.
  expect(screen.queryByText("Shop & print")).toBeNull();
  await fireEvent.press(screen.getByRole("button", { name: "Navigate in your maps app" }));
  expect(screen.queryByText("Copy address")).toBeNull();
});

it("keeps the address selectable if copying fails", async () => {
  jest.mocked(Linking.openURL).mockRejectedValueOnce(new Error("No handler")).mockRejectedValueOnce(new Error("No browser"));
  jest.mocked(copyAddress).mockRejectedValueOnce(new Error("Unavailable"));
  await render(<NavigateButton order={order} stopKind="dropoff" />);
  await fireEvent.press(screen.getByRole("button", { name: "Navigate in your maps app" }));
  await fireEvent.press(screen.getByRole("button", { name: "Copy address" }));
  expect(screen.getByText(/Could not copy/)).toBeTruthy();
  expect(screen.getByText("Client door").props.selectable).toBe(true);
});

it.each([null, "another_rider"])("hides all navigation for assignment %s", async (riderId) => {
  await render(<NavigateButton order={{ ...order, riderId }} stopKind="dropoff" />);
  expect(screen.queryByRole("button")).toBeNull();
});

it.each(["delivered", "cancelled", "awaiting_collection"])("hides navigation after %s", async (state) => {
  await render(<NavigateButton order={{ ...order, state }} stopKind="dropoff" />);
  expect(screen.queryByRole("button")).toBeNull();
});

it("removes failure recovery on reassignment or sign-out", async () => {
  jest.mocked(Linking.openURL).mockRejectedValueOnce(new Error("No handler")).mockRejectedValueOnce(new Error("No browser"));
  const view = await render(<NavigateButton order={order} stopKind="pickup" />);
  await fireEvent.press(screen.getByRole("button", { name: "Navigate in your maps app" }));
  await view.rerender(<NavigateButton order={{ ...order, riderId: "another_rider" }} stopKind="pickup" />);
  expect(screen.queryByRole("button")).toBeNull();
  await view.rerender(<NavigateButton order={order} stopKind="pickup" />);
  await act(() => useSession.setState({ user: null }));
  expect(screen.queryByRole("button")).toBeNull();
});

it("never turns a missing pin into a label-based Maps destination", async () => {
  await render(<NavigateButton order={{ ...order, dropoff: null, address: "Client street" }} stopKind="dropoff" />);
  expect(screen.queryByText("Navigate")).toBeNull();
  expect(screen.getByText("No exact pin for this stop")).toBeTruthy();
  await fireEvent.press(screen.getByRole("button", { name: "Copy address" }));
  expect(copyAddress).toHaveBeenCalledWith("Client street");
  expect(Linking.openURL).not.toHaveBeenCalled();
});

it("rejects malformed pins without rounding valid coordinates", () => {
  expect(googleMapsDirectionsUrl(null)).toBeNull();
  expect(googleMapsDirectionsUrl({ lat: NaN, lng: 125 })).toBeNull();
  expect(googleMapsDirectionsUrl({ lat: 7, lng: 181 })).toBeNull();
  expect(googleMapsDirectionsUrl({ lat: 0, lng: 0 })).toContain("destination=0%2C0");
});

it.each(["pickup", "dropoff"] as const)("leaves Navigate off a %s header that does not ask for it", async (stopKind) => {
  await render(<TripStepHeader order={order} stopKind={stopKind} stopLabel="Counter" />);
  expect(screen.queryByRole("button")).toBeNull();
});

it("opens Maps once while a launch is in flight", async () => {
  let finish: (value: unknown) => void = () => {};
  jest.mocked(Linking.openURL).mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));
  await render(<NavigateButton order={order} stopKind="pickup" />);
  // Not awaited: the press is still waiting on Maps while we look at it.
  void fireEvent.press(screen.getByRole("button", { name: "Navigate in your maps app" }));
  expect(await screen.findByText("Opening Maps…")).toBeTruthy();
  const busy = screen.getByRole("button", { name: "Navigate in your maps app" });
  expect(busy.props.accessibilityState).toMatchObject({ busy: true, disabled: true });
  void fireEvent.press(busy);
  expect(Linking.openURL).toHaveBeenCalledTimes(1);
  await act(async () => finish(true));
  await screen.findByText("Navigate");
  expect(screen.getByRole("button", { name: "Navigate in your maps app" }).props.accessibilityState)
    .toMatchObject({ busy: false, disabled: false });
});
