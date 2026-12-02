import { useEffect, useState } from "react";
import { View, type LayoutChangeEvent } from "react-native";
import Animated, {
  cancelAnimation,
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withTiming,
} from "react-native-reanimated";

import { useReducedMotion } from "@/hooks/useReducedMotion";
import type { UploadStage } from "@/lib/photoUpload";

/** One pass of the checking band: the same pace as the skeleton sweep. */
const CHECK_SWEEP_MS = 1100;

/**
 * The upload bar, the same one gridgo-client draws. Monochrome on purpose —
 * yellow is reserved for the action the rider can take, and a bar is not one.
 *
 * Sending fills with the bytes sent. Once every byte is out (and while a big
 * photo is made smaller first) the bar becomes a travelling band: there is no
 * percentage to show, and a bar parked full reads as stuck. Reduced motion
 * keeps a still, half-strength bar; the line beside it says what is happening
 * either way, so nothing is said by motion alone.
 */
export function UploadBar({ stage, progress }: { stage: UploadStage; progress: number | null | undefined }) {
  const indeterminate = stage !== "sending";
  const percent = progress == null ? null : Math.round(Math.min(0.99, Math.max(0, progress)) * 100);
  return (
    <View
      className="h-1.5 w-full overflow-hidden rounded-pill bg-surface-variant"
      accessibilityRole="progressbar"
      accessibilityLabel={stage === "checking" ? "Checking photo" : stage === "preparing" ? "Preparing photo" : "Sending photo"}
      accessibilityValue={indeterminate || percent == null ? { text: stage === "checking" ? "Checking" : "Sending" } : { now: percent, min: 0, max: 100 }}
    >
      {indeterminate ? (
        <TravellingBand />
      ) : (
        // Width is a runtime value, so it cannot be a class.
        <View className="h-full rounded-pill bg-accent" style={{ width: `${percent ?? 5}%` }} />
      )}
    </View>
  );
}

function TravellingBand() {
  const reducedMotion = useReducedMotion();
  const [width, setWidth] = useState(0);
  const travel = useSharedValue(0);

  useEffect(() => {
    if (reducedMotion) {
      cancelAnimation(travel);
      return;
    }
    travel.value = withRepeat(withTiming(1, { duration: CHECK_SWEEP_MS, easing: Easing.inOut(Easing.ease) }), -1);
    return () => cancelAnimation(travel);
  }, [travel, reducedMotion]);

  const band = useAnimatedStyle(() => ({
    transform: [{ translateX: -width * 0.35 + travel.value * width * 1.35 }],
  }));

  if (reducedMotion) return <View className="h-full w-full rounded-pill bg-accent opacity-40" />;
  return (
    <View
      className="absolute inset-0"
      pointerEvents="none"
      onLayout={(event: LayoutChangeEvent) => setWidth(event.nativeEvent.layout.width)}
    >
      <Animated.View
        className="h-full rounded-pill bg-accent"
        style={[{ position: "absolute", top: 0, bottom: 0, width: width * 0.35 }, band]}
      />
    </View>
  );
}
