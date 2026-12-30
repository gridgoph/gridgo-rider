import type { LocationAudience } from "@/lib/tripNav";
import { useDesignPreview } from "@/hooks/useDesignPreview";
import { MapPinned, TriangleAlert } from "lucide-react-native";
import { Text, View } from "react-native";

import { useThemeColors } from "@/hooks/useTheme";
import { positionLabel, type LocationFreshness } from "@/lib/locationFreshness";

type Props = {
  /** When true, location is being posted for the active trip. */
  sharing: boolean;
  /** How old the position on the map is. Null when there is nothing to say. */
  freshness?: LocationFreshness | null;
  /**
   * The shop on the pickup leg, then GRIDGO or the client.
   */
  audience?: LocationAudience | null;
};

/** The line that tells the rider who is watching, while it is true. */
export function audienceLine(audience: LocationAudience): string {
  if (audience === "gridgo") return "Only GRIDGO sees your location on the way to the office. Sharing continues in Maps or with your phone locked until drop-off.";
  return audience === "shop"
    ? "The shop sees you on the way to collect this job and stops seeing you once you pick it up. Sharing carries on if you switch to Maps or lock your phone; positions are not saved on this phone."
    : "Sharing carries on if you switch to Maps or lock your phone, until delivery. Closing GRIDGO stops it. Positions are not saved on this phone.";
}

/**
 * What the shop or the client can see of the rider, and how much to trust it.
 *
 * Two facts belong together and are shown in one card rather than two stacked
 * banners: that a position is leaving the phone, and how old that position is.
 * Sharing a fix without its age tells the rider their client is watching them
 * move when the dot may not have moved in five minutes.
 *
 * Location is shared from acceptance until the job leaves the rider's hands,
 * and is never persisted. On the way to the shop the card says plainly that
 * the shop is the one watching, because that is new to riders used to sharing
 * only once a package is with them.
 */
export function LocationSharingBanner({ sharing, freshness = null, audience = "client" }: Props) {
  const preview = useDesignPreview();
  const watcher = audience ?? "client";
  const colors = useThemeColors();
  const degraded = freshness?.level === "stale" || freshness?.level === "off";

  // Nothing to report: not sharing, and the fix is healthy.
  if (!sharing && !degraded) return null;

  const Icon = degraded ? TriangleAlert : MapPinned;
  const tint = degraded ? colors.warning : colors.info;
  const border = degraded ? "border-warning" : "border-info";
  /*
    The headline is whichever fact the rider has to act on. A degraded fix wins
    even while sharing is on: "Location sharing on / Location is off" stacked
    two lines apart was the app contradicting itself, and the half that needs
    doing something about is the broken fix.
  */
  const title = degraded
    ? (freshness?.label ?? "Location sharing paused")
    : sharing
      ? watcher === "shop"
        ? "Sharing your location with the shop"
        : "Location sharing on"
      : "Location sharing paused";

  const disclosure = sharing && !degraded ? audienceLine(watcher) : null;
  return (
    <View
      className={`flex-row items-start gap-3 rounded-card border bg-surface p-4 ${border}`}
      accessibilityRole="text"
      accessibilityLiveRegion="polite"
      accessibilityLabel={[title, freshness?.label, freshness?.detail, watcher === "gridgo" ? disclosure : null]
        .filter(Boolean)
        .join(". ")}
    >
      {/*
        A bare icon, the same as every other notice in the app. This used to sit
        inside a 44dp ring in the same tone as the card's border, which drew a
        second coloured stroke around nothing and gave a non-interactive glyph
        the size and shape of a button. In Dark the warning tone is a shade off
        actionYellow, so on the trip screen that ring read as a second yellow
        element an inch from the one that is actually the step.
      */}
      <View className="pt-0.5">
        <Icon size={18} color={tint} strokeWidth={2} />
      </View>
      <View className="min-w-0 flex-1 gap-1">
        <Text className="text-body font-bold text-text-primary">{title}</Text>
        {freshness && sharing && !degraded ? (
          <Text className="text-body text-text-secondary">{positionLabel(freshness, preview)}</Text>
        ) : null}
        {freshness?.detail ? (
          <Text className="text-body text-text-secondary">{freshness.detail}</Text>
        ) : null}
        {disclosure ? (
          <Text className="text-caption text-text-muted">{disclosure}</Text>
        ) : null}
      </View>
    </View>
  );
}
