import { Sticker } from "@/components/Sticker";
import { useDesignPreview } from "@/hooks/useDesignPreview";
import { memo } from "react";
import { Text, View } from "react-native";

import { ForcedByGridgo } from "@/components/ForcedByGridgo";
import { DeliveryPart } from "@/components/DeliveryPart";
import { HomePickupNote } from "@/components/HomePickupNote";
import { OrderReference } from "@/components/OrderReference";
import { NavigateButton } from "@/components/NavigateButton";
import { isOfficeDestination, isOfficePickup } from "@/lib/tripNav";
import type { Order } from "@/lib/api";
import { homeExactPickup, isHomePrinter } from "@/lib/homePrinter";

type Props = {
  order: Order;
  /** Where the rider is standing while they do this step. */
  stopLabel: string;
  stopKind: "pickup" | "dropoff";
  /**
   * Offer the rider's maps app (lib/mapsNavigation) to this stop. Only the first screen of each stop takes
   * it — the rider may still be riding there. Once the supplier is signing or
   * the package is held at the counter, a way out of the app is noise.
   */
  navigate?: boolean;
};

/**
 * Which job, and where. The one thing a proof screen must state before it asks
 * for anything.
 *
 * Deliberately quiet: on these screens the action is the loud element, and a
 * heavy header competes with it. Overline, title, order reference, stop — no
 * status chip. The screen title in the navigation bar already says which step
 * this is. The one exception is "Forced by GRIDGO", which changes what the
 * rider is checking for and so has to be read before the step starts.
 *
 * Memoised: typing on a proof step re-renders the screen around it, and this has nothing new to draw.
 */
export const TripStepHeader = memo(function TripStepHeader({ order, stopLabel, stopKind, navigate = false }: Props) {
  const preview = useDesignPreview();
  const office = stopKind === "pickup" ? isOfficePickup(order) : isOfficeDestination(order);
  return (
    <View className="gap-1">
      <Text className={preview ? "text-overline text-text-secondary" : "text-overline text-text-muted"}>
        {office ? "AT GRIDGO OFFICE" : stopKind === "pickup" ? (isHomePrinter(order) ? "AT THE HOME PRINTER" : "AT THE SHOP") : "AT THE DOOR"}
      </Text>
      {preview ? (
        <View className="flex-row items-center gap-3">
          <Sticker name={stopKind === "pickup" && !office ? "store" : "pin"} size={40} />
          <Text className="min-w-0 flex-1 text-h2 text-text-primary">{order.title}</Text>
        </View>
      ) : <Text className="text-h2 text-text-primary">{order.title}</Text>}
      {isOfficePickup(order) ? (
        <Text className="text-body text-text-secondary">Prepaid redelivery · No cash to collect</Text>
      ) : null}
      <OrderReference id={order.id} />
      <DeliveryPart order={order} />
      <Text className="text-body-lg text-text-secondary">{stopLabel}</Text>
      {stopKind === "pickup" && homeExactPickup(order) ? (
        <View className="mt-2">
          <HomePickupNote order={order} />
        </View>
      ) : null}
      {order.forcedByGridgo ? (
        <View className="mt-2">
          <ForcedByGridgo order={order} />
        </View>
      ) : null}
      {navigate ? (
        <View className="mt-3">
          <NavigateButton order={order} stopKind={stopKind} />
        </View>
      ) : null}
    </View>
  );
});
