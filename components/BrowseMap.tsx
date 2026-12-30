import { useDesignPreview } from "@/hooks/useDesignPreview";
import { useEffect, useMemo, useRef } from "react";
import { Platform, useWindowDimensions, View } from "react-native";

import { MapFrame, type MapFrameHandle } from "@/components/MapFrame";
import { useReducedMotion } from "@/hooks/useReducedMotion";
import { useThemeColors, useThemeName } from "@/hooks/useTheme";
import { groupablePlaces, parseBrowseMapMessage, stopSizes } from "@/lib/browseMap";
import { isValidLatLng, type LatLng, type LonLat } from "@/lib/geo";
import { buildMapHtml, type MapModel, type MapPlace, type MapView } from "@/lib/mapHtml";
import { pinGroupsFor } from "@/lib/pinGroups";

type Props = {
  offerRoad?: LonLat[];
  places: readonly MapPlace[];
  selectedPlaceId?: string | null;
  rider?: LatLng | null;
  /** Course in degrees, or null while stopped — a dot is drawn then. */
  riderHeading?: number | null;
  /** The fix is no longer live: draw the dot as last known. */
  riderStale?: boolean;
  view?: MapView | null;
  onSelectPlace?: (id: string) => void;
  /**
   * False while another tab is showing. The Leaflet iframe is a compositor
   * surface and keeps eating clicks on Active after you leave Map.
   */
  interactive?: boolean;
  /**
   * The offer in front of the rider: its shop and drop-off, pinned over the
   * city so the two stops are read before Accept. No route is drawn — a
   * straight line would look like one.
   */
  stops?: {
    pickup: LatLng | null;
    dropoff: LatLng | null;
    pickupLabel: string;
    pickupKind?: "office" | "shop";
    dropoffLabel: string;
    dropoffKind?: "office" | "client";
    /** The shop the pickup marker stands for: drawn under it as always, never counted in a group. */
    pickupId?: string | null;
  } | null;
  /** Depth of what the host draws over the top and bottom; the camera centres between them. */
  safeTop?: number;
  safeBottom?: number;
  /** Depth of everything over the map's foot (panel, card, locate button): a fan opens only above it. */
  fanInsetBottom?: number;
  /** A same-building group whose fan would not fit: these shops, to list. */
  onGroup?: (ids: string[]) => void;
};

/**
 * Full-bleed city map: OpenStreetMap tiles, shop plates, the rider, no route.
 *
 * Same Leaflet document as `TripMap`. This one always draws — an empty
 * directory is still a map of Davao, not a missing-job placeholder.
 */
export function BrowseMap({
  places,
  offerRoad,
  selectedPlaceId = null,
  rider = null,
  riderHeading = null,
  riderStale = false,
  view = null,
  onSelectPlace,
  interactive = true,
  stops = null,
  safeTop = 0,
  safeBottom = 0,
  fanInsetBottom,
  onGroup,
}: Props) {
  const preview = useDesignPreview();
  const theme = useThemeName();
  const colors = useThemeColors();
  const frameRef = useRef<MapFrameHandle>(null);
  const readyRef = useRef(false);
  const reduceMotion = useReducedMotion();
  // Android's WebView sets its text at the phone's font size; iOS's does not.
  const { fontScale } = useWindowDimensions();
  const textScale = Platform.OS === "android" ? fontScale : 1;
  // Shop pins that would overlap become one numbered pin, worked out for every
  // zoom once per set of pins, so panning never regroups. A live refresh that
  // hands over the same shops again keeps the last answer (pinGroupsFor).
  // Left out of grouping only while its pickup marker is actually drawn; an
  // offer with no pickup point to draw leaves its shop an ordinary pin.
  const pickupId = stops && isValidLatLng(stops.pickup) ? (stops.pickupId ?? null) : null;
  const placeGroups = useMemo(
    () => pinGroupsFor(groupablePlaces(places, selectedPlaceId, pickupId), { textScale }),
    [places, selectedPlaceId, pickupId, textScale],
  );

  const model: MapModel = useMemo(
    () => ({
      preview,
      theme: theme === "dark" ? "dark" : "light",
      pickup: stops && isValidLatLng(stops.pickup) ? stops.pickup : null,
      dropoff: stops && isValidLatLng(stops.dropoff) ? stops.dropoff : null,
      pickupLabel: stops?.pickupLabel ?? "",
      dropoffLabel: stops?.dropoffLabel ?? "",
      pickupKind: stops?.pickupKind ?? "shop",
      dropoffKind: stops?.dropoffKind ?? "client",
      stopSizes: stops ? stopSizes(stops.pickupLabel, stops.dropoffLabel, textScale) : null,
      routeCoordinates: offerRoad ?? [],
      routeColor: colors.actionYellow,
      rider: isValidLatLng(rider) ? rider : null,
      riderHeading,
      riderStale,
      routeUnavailable: false,
      places,
      selectedPlaceId,
      placeGroups,
      fanInsetBottom: fanInsetBottom ?? safeBottom,
      reduceMotion,
      view,
      safeTop,
      safeBottom,
    }),
    [preview, offerRoad, theme, colors.actionYellow, rider, riderHeading, riderStale, places, selectedPlaceId, placeGroups, fanInsetBottom, reduceMotion, view, stops, textScale, safeTop, safeBottom],
  );

  const html = useMemo(() => buildMapHtml(model), [model.theme, model.preview]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!readyRef.current) return;
    frameRef.current?.post(JSON.stringify(model));
  }, [model]);

  return (
    <View className="flex-1" accessibilityLabel="City map">
      <MapFrame
        ref={frameRef}
        html={html}
        interactive={interactive}
        accessibilityLabel="Map of Davao pickup shops and GRIDGO Office"
        onReady={() => {
          readyRef.current = true;
          frameRef.current?.post(JSON.stringify(model));
        }}
        onMessage={(raw) => {
          const tap = parseBrowseMapMessage(raw);
          if (tap?.type === "place") onSelectPlace?.(tap.id);
          else if (tap?.type === "group") onGroup?.(tap.ids);
        }}
      />
    </View>
  );
}
